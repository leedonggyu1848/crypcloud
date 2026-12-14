package io.crypcloud.transfer.command;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Batches;
import io.crypcloud.library.OriginalState;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.trash.TrashCollection;
import io.crypcloud.observability.Telemetry;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.transfer.domain.Original;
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
    private final Telemetry telemetry;

    Cleanup(
            Vaults vaults,
            TrashCollection trash,
            Originals originals,
            Parts parts,
            ObjectStore store,
            TransactionTemplate tx,
            Telemetry telemetry) {
        this.telemetry = telemetry;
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
                                                    .map(this::expire)
                                                    .toList());
                                })));
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MICROS);
    }

    private List<UUID> retire(String owner, List<UUID> entries, Instant deadline) {
        var ids = new java.util.ArrayList<UUID>();
        Batches.of(entries)
                .forEach(
                        group -> {
                            var versions =
                                    originals.findLockedByOwnerIdAndEntryIdInOrderById(
                                            owner, group);
                            versions.forEach(version -> ids.add(version.id()));
                            originals.retire(owner, group, OriginalState.RETIRED, deadline);
                        });
        return ids;
    }

    private UUID expire(Original o) {
        if (o.operationId() != null) {
            telemetry.upload(o.operationId(), Telemetry.Terminal.EXPIRED, false, false);
            o.cancel(now());
        }
        return o.id();
    }

    private void execute(Plan plan) {
        if (plan.ids().isEmpty()) return;
        int[] counts = {0, 0};
        Batches.of(plan.ids()).forEach(group -> remove(plan.owner(), group, counts));
        telemetry.cleanup(counts[0], counts[1]);
    }

    private void remove(String owner, List<UUID> ids, int[] counts) {
        var page = org.springframework.data.domain.PageRequest.of(0, 500);
        while (true) {
            var batch = parts.batchFor(ids, page);
            if (batch.isEmpty()) break;
            try {
                store.deleteBatch(batch);
            } catch (UncheckedIOException | IllegalStateException | SdkException failure) {
                counts[1] += batch.size();
                return;
            }
            parts.deleteAllByIdInBatch(batch);
            counts[0] += batch.size();
        }
        tx.executeWithoutResult(status -> settle(owner, ids));
    }

    private void settle(String owner, List<UUID> ids) {
        vaults.lock(owner);
        // Another sweep may already have reclaimed some versions.
        var remaining = originals.findByOwnerIdAndIdIn(owner, ids);
        if (remaining.isEmpty()) return;
        var released = remaining.stream().mapToLong(Original::reserved).reduce(0L, Math::addExact);
        vaults.release(owner, new StorageBytes(released));
        originals.deleteAllByIdInBatch(remaining.stream().map(Original::id).toList());
        trash.removeDrafts(owner, remaining.stream().map(Original::entryId).distinct().toList());
    }
}
