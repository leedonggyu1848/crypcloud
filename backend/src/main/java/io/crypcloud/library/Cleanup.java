package io.crypcloud.library;

import io.crypcloud.storage.ObjectStore;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.*;

@Component
class Cleanup {
    private final Vaults vaults;
    private final VaultRepository owners;
    private final TransactionTemplate tx;
    private final Folders folders;
    private final Entries entries;
    private final Originals originals;
    private final Parts parts;
    private final ObjectStore store;

    Cleanup(
            VaultRepository owners,
            TransactionTemplate tx,
            Vaults vaults,
            Entries entries,
            Folders folders,
            Originals originals,
            Parts parts,
            ObjectStore store) {
        this.owners = owners;
        this.tx = tx;
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    @Scheduled(fixedDelayString = "PT15M", initialDelayString = "PT1M")
    public void sweep() {
        for (var owner : owners.findAll()) {
            tx.executeWithoutResult(status -> sweepOwner(owner.ownerId));
        }
    }

    private void sweepOwner(String owner) {
        vaults.lock(owner);
        var now = Instant.now();
        // Transition expired trash to a non-readable state before physical collection.
        for (var item :
                entries.findByOwnerIdAndTrashedBefore(owner, now.minus(Duration.ofDays(30)))) {

            for (var o : originals.findByEntryId(item.id)) {
                o.state = Original.State.RETIRED;
                o.expires = now;
            }
            item.folderId = null;
            item.currentId = null;
            item.trashed = null;
        }
        var expired = folders.findByOwnerIdAndTrashedBefore(owner, now.minus(Duration.ofDays(30)));
        for (var folder : expired) folder.parentId = null;
        folders.flush();
        folders.deleteAll(expired);
        for (var o : originals.findByOwnerIdAndExpiresBefore(owner, now)) {

            var objects = parts.findByOriginalIdOrderByOrdinal(o.id);
            for (var p : objects) store.delete(p.id);
            parts.deleteAll(objects);
            originals.delete(o);
            originals.flush();
            var e = entries.findById(o.entryId).orElseThrow();
            if (e.currentId == null && originals.findByEntryId(e.id).isEmpty()) entries.delete(e);
        }
    }
}
