package io.crypcloud.transfer;

import io.crypcloud.library.TrashCollection;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Vaults;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class Cleanup {
    private final Vaults vaults;
    private final TrashCollection trash;
    private final Originals originals;
    private final Parts parts;
    private final ObjectStore store;

    Cleanup(
            Vaults vaults,
            TrashCollection trash,
            Originals originals,
            Parts parts,
            ObjectStore store) {
        this.vaults = vaults;
        this.trash = trash;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    @Transactional
    public void sweepOwner(String owner) {
        vaults.lock(owner);
        // Align the cutoff with the database timestamp precision.
        var now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        for (var id : trash.detachExpired(owner, now.minus(Duration.ofDays(30)))) {
            for (var o : originals.findByEntryId(id)) {
                o.retireAt(now);
            }
        }
        for (var o : originals.findByOwnerIdAndExpiresLessThanEqual(owner, now)) {

            var objects = parts.findByOriginalIdOrderByOrdinal(o.id);
            for (var p : objects) store.delete(p.id);
            parts.deleteAll(objects);
            vaults.release(owner,o.reserved());
            originals.delete(o);
            originals.flush();
            if (originals.findByEntryId(o.entryId).isEmpty()) trash.removeDraft(owner, o.entryId);
        }
    }
}
