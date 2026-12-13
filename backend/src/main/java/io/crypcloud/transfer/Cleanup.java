package io.crypcloud.transfer;

import io.crypcloud.library.TrashCollection;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Vaults;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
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

    public void sweepOwner(String owner) {
        var now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        var expired =
                tx.execute(
                        status -> {
                            vaults.lock(owner);
                            for (var id :
                                    trash.detachExpired(owner, now.minus(Duration.ofDays(30)))) {
                                for (var o : originals.findByEntryId(id)) o.retireAt(now);
                            }
                            return originals
                                    .findByOwnerIdAndExpiresLessThanEqual(owner, now)
                                    .stream()
                                    .map(o -> o.id)
                                    .toList();
                        });
        for (var id : java.util.Objects.requireNonNull(expired)) remove(owner, id);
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
