package io.crypcloud.transfer;

import io.crypcloud.library.Library.Revision;
import io.crypcloud.library.TrashCollection;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Vaults;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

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

    @PreAuthorize("hasRole('USER')")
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
                                                    .map(o -> o.id)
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
                ids.add(o.id);
            }
        }
        return ids;
    }

    private void execute(Plan plan) {
        RuntimeException failure = null;
        for (var id : plan.ids()) {
            try {
                remove(plan.owner(), id);
            } catch (java.io.UncheckedIOException | IllegalStateException error) {
                // A failed version stays charged and retryable. Finish independent versions.
                if (failure == null) failure = error;
            }
        }
        if (failure != null) throw failure;
    }

    private void remove(String owner, UUID id) {
        // Expired versions cannot be reopened. Keep metadata for retries on partial failure.
        var page = org.springframework.data.domain.PageRequest.of(0, 500);
        var batch = parts.batch(id, page);
        while (!batch.isEmpty()) {
            store.deleteBatch(batch);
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
                                        vaults.release(owner, o.reserved());
                                        originals.delete(o);
                                        originals.flush();
                                        if (originals.findByEntryId(o.entryId).isEmpty())
                                            trash.removeDraft(owner, o.entryId);
                                    });
                });
    }
}
