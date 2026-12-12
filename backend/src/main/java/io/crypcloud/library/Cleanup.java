package io.crypcloud.library;

import io.crypcloud.storage.ObjectStore;
import java.time.Duration;
import java.time.Instant;
import org.springframework.stereotype.Component;

@Component
class Cleanup {
    private final Vaults vaults;
    private final Folders folders;
    private final Entries entries;
    private final Originals originals;
    private final Parts parts;
    private final ObjectStore store;

    Cleanup(
            Vaults vaults,
            Entries entries,
            Folders folders,
            Originals originals,
            Parts parts,
            ObjectStore store) {
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    @org.springframework.transaction.annotation.Transactional
    public void sweepOwner(String owner) {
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
