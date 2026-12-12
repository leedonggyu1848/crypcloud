package io.crypcloud.library;

import static io.crypcloud.library.Library.require;

import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
public class FolderTrash {
    private final Folders folders;
    private final Entries entries;
    private final Vaults vaults;
    private final Library library;

    FolderTrash(Folders folders, Entries entries, Vaults vaults, Library library) {
        this.folders = folders;
        this.entries = entries;
        this.vaults = vaults;
        this.library = library;
    }

    public void trash(UUID id, long revision) {
        var owner = vaults.lock().ownerId();
        var root = library.folder(id);
        require(root.revision == revision);
        var now = Instant.now();
        var queue = new ArrayDeque<Folder>();
        queue.add(root);
        while (!queue.isEmpty()) {
            var f = queue.remove();
            for (var child : folders.findByOwnerIdAndParentId(owner, f.id)) {
                if (child.trashRoot == null) queue.add(child);
                else child.parentId = null;
            }
            for (var e : entries.findByFolderId(f.id)) {
                require(e.currentId != null);
                if (e.trashed == null) e.trashed = now;
                else e.folderId = null;
            }
            f.trashRoot = id;
            f.trashed = now;
        }
    }

    public void restore(UUID id, long revision) {
        var owner = vaults.lock().ownerId();
        var root = folders.findByIdAndOwnerId(id, owner).orElseThrow(Library::missing);
        require(id.equals(root.trashRoot) && revision == root.revision);
        var siblings = folders.findByOwnerIdAndParentId(owner, root.parentId);
        var taken = new HashSet<String>();
        siblings.stream().filter(f -> f.trashRoot == null).forEach(f -> taken.add(f.name));
        if (taken.contains(root.name)) {
            String base = root.name.substring(0, Math.min(225, root.name.length()));
            int i = 1;
            do {
                root.name = base + " (복원 " + i++ + ")";
            } while (taken.contains(root.name));
        }
        for (var f : folders.findByOwnerIdAndTrashRoot(owner, id)) {
            for (var e : entries.findByFolderId(f.id)) e.trashed = null;
            f.trashRoot = null;
            f.trashed = null;
        }
    }
}
