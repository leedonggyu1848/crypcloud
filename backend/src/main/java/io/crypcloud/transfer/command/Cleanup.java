package io.crypcloud.transfer.command;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.trash.TrashCollection;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.transfer.persistence.Parts;
import io.crypcloud.vault.StorageBytes;
import io.crypcloud.vault.command.Vaults;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.core.exception.SdkException;

@Component
class Cleanup {
    private final Vaults vaults;
    private final TrashCollection trash;
    private final Originals originals;
    private final TransactionTemplate tx;
    private final Parts parts;
    private final ObjectStore store;

    Cleanup(
            Vaults vaults,
            TrashCollection trash,
            Originals originals,
            Parts parts,
            ObjectStore store,
            TransactionTemplate tx) {
        this.tx = tx;
        this.vaults = vaults;
        this.trash = trash;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    private record Plan(String owner, List<UUID> ids) {}

    @UserAccess
    public void purge(List<Revision> files, List<Revision> folders) {
        execute(
                Objects.requireNonNull(
                        tx.execute(
                                status -> {
                                    var owner = vaults.lock().ownerId();
                                    var entries = trash.detachSelected(owner, files, folders);
                                    return new Plan(owner, retire(owner, entries, now()));
                                })));
    }

    public void sweepOwner(String owner) {
        execute(
                Objects.requireNonNull(
                        tx.execute(
                                status -> {
                                    vaults.lock(owner);
                                    var cutoff = now();
                                    retire(
                                            owner,
                                            trash.detachExpired(
                                                    owner, cutoff.minus(Duration.ofDays(30))),
                                            cutoff);
                                    return new Plan(
                                            owner,
                                            originals
                                                    .findByOwnerIdAndExpiresLessThanEqual(
                                                            owner, cutoff)
                                                    .stream()
                                                    .map(o -> o.id())
                                                    .toList());
                                })));
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MICROS);
    }

    private List<UUID> retire(String owner, List<UUID> entries, Instant deadline) {
        var ids = new java.util.ArrayList<UUID>();
        for (var id : entries) {
            for (var o : originals.findLockedByEntryIdAndOwnerId(id, owner)) {
                o.retireAt(deadline);
                ids.add(o.id());
            }
        }
        return ids;
    }

    private void execute(Plan plan) {
        for (var id : plan.ids()) remove(plan.owner(), id);
    }

    private void remove(String owner, UUID id) {
        // Expired versions cannot be reopened. Keep metadata for retries on partial failure.
        var page = org.springframework.data.domain.PageRequest.of(0, 500);
        var batch = parts.batch(id, page);
        while (!batch.isEmpty()) {
            try {
                store.deleteBatch(batch);
            } catch (UncheckedIOException | IllegalStateException | SdkException failure) {
                // Detachment committed. Keep this version charged and retry the batch on sweep.
                org.slf4j.LoggerFactory.getLogger(Cleanup.class)
                        .warn("Object cleanup deferred ({})", failure.getClass().getSimpleName());
                return;
            }
            parts.deleteAllByIdInBatch(batch);
            batch = parts.batch(id, page);
        }
        tx.executeWithoutResult(
                status -> {
                    vaults.lock(owner);
                    originals
                            .findByIdAndOwnerId(id, owner)
                            .ifPresent(
                                    o -> {
                                        vaults.release(owner, new StorageBytes(o.reserved()));
                                        originals.delete(o);
                                        originals.flush();
                                        if (originals.findByEntryId(o.entryId()).isEmpty())
                                            trash.removeDraft(owner, o.entryId());
                                    });
                });
    }
}
