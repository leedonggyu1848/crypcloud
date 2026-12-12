package io.crypcloud.library;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(propagation = Propagation.MANDATORY)
public class TrashCollection {
    private final Entries entries;
    private final Folders folders;

    TrashCollection(Entries entries, Folders folders) {
        this.entries = entries;
        this.folders = folders;
    }

    public List<UUID> detachExpired(String owner, Instant cutoff) {
        var files = entries.findByOwnerIdAndTrashedBefore(owner, cutoff);
        for (var item : files) {
            item.folderId = null;
            item.currentId = null;
            item.trashed = null;
        }
        var expired = folders.findByOwnerIdAndTrashedBefore(owner, cutoff);
        for (var folder : expired) folder.parentId = null;
        folders.flush();
        folders.deleteAll(expired);
        return files.stream().map(item -> item.id).toList();
    }

    public void removeDraft(String owner, UUID id) {
        entries.findByIdAndOwnerId(id, owner)
                .filter(item -> item.currentId == null)
                .ifPresent(entries::delete);
    }
}
