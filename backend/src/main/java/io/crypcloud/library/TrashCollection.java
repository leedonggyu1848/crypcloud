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
        return detach(files, folders.findByOwnerIdAndTrashedBefore(owner, cutoff));
    }

    public List<UUID> detachSelected(
            String owner, List<Library.Revision> selected, List<Library.Revision> roots) {
        Library.require(!selected.isEmpty() || !roots.isEmpty());
        Library.require(
                selected.stream().map(Library.Revision::id).distinct().count() == selected.size());
        Library.require(
                roots.stream().map(Library.Revision::id).distinct().count() == roots.size());
        var files = new java.util.ArrayList<Entry>();
        var tree = new java.util.ArrayList<Folder>();
        for (var ref : roots) {
            var root = folders.findByIdAndOwnerId(ref.id(), owner).orElseThrow(Library::missing);
            Library.require(
                    root.id.equals(root.trashRoot)
                            && root.trashed != null
                            && root.revision == ref.revision());
            tree.addAll(folders.findByOwnerIdAndTrashRoot(owner, root.id));
        }
        if (!tree.isEmpty())
            files.addAll(
                    entries.findByOwnerIdAndFolderIdIn(
                            owner, tree.stream().map(f -> f.id).toList()));
        for (var ref : selected) {
            var file = entries.findByIdAndOwnerId(ref.id(), owner).orElseThrow(Library::missing);
            Library.require(file.currentId != null && file.revision == ref.revision());
            if (file.folderId != null)
                Library.require(
                        folders.findByIdAndOwnerId(file.folderId, owner)
                                        .orElseThrow(Library::missing)
                                        .trashRoot
                                == null);
            files.add(file);
        }
        return detach(files, tree);
    }

    private List<UUID> detach(List<Entry> files, List<Folder> expired) {
        for (var item : files) {
            Library.require(item.trashed != null);
            item.folderId = null;
            item.currentId = null;
            item.trashed = null;
        }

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
