package io.crypcloud.library.command.trash;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.Revision;
import io.crypcloud.library.domain.Entry;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.Folders;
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
        return detach(files, folders.findByOwnerIdAndTrashedBefore(owner, cutoff));
    }

    public List<UUID> detachSelected(String owner, List<Revision> selected, List<Revision> roots) {
        Failure.require(!selected.isEmpty() || !roots.isEmpty());
        Failure.require(selected.stream().map(Revision::id).distinct().count() == selected.size());
        Failure.require(roots.stream().map(Revision::id).distinct().count() == roots.size());
        var files = new java.util.ArrayList<Entry>();
        var tree = new java.util.ArrayList<Folder>();
        for (var ref : roots) {
            var root = folders.findByIdAndOwnerId(ref.id(), owner).orElseThrow(Failure::missing);
            Failure.require(
                    root.id().equals(root.trashRoot())
                            && root.trashed() != null
                            && root.revision() == ref.revision());
            tree.addAll(folders.findByOwnerIdAndTrashRoot(owner, root.id()));
            files.addAll(entries.findInTrashTree(owner, root.id()));
        }
        for (var ref : selected) {
            var file = entries.findByIdAndOwnerId(ref.id(), owner).orElseThrow(Failure::missing);
            Failure.require(file.currentId() != null && file.revision() == ref.revision());
            if (file.folderId() != null)
                Failure.require(
                        folders.findByIdAndOwnerId(file.folderId(), owner)
                                        .orElseThrow(Failure::missing)
                                        .trashRoot()
                                == null);
            files.add(file);
        }
        return detach(files, tree);
    }

    private List<UUID> detach(List<Entry> files, List<Folder> expired) {
        files.forEach(Entry::detach);
        expired.forEach(folder -> folder.move(null));
        folders.flush();
        folders.deleteAll(expired);
        return files.stream().map(item -> item.id()).toList();
    }

    public void removeDraft(String owner, UUID id) {
        entries.findByIdAndOwnerId(id, owner)
                .filter(item -> item.currentId() == null)
                .ifPresent(entries::delete);
    }
}
