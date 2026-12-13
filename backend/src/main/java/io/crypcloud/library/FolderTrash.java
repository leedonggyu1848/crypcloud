package io.crypcloud.library;

import static io.crypcloud.library.Library.require;

import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
public class FolderTrash {
    private final Folders folders;
    private final org.springframework.jdbc.core.JdbcTemplate db;
    private final Vaults vaults;
    private final Library library;

    FolderTrash(
            Folders folders,
            org.springframework.jdbc.core.JdbcTemplate db,
            Vaults vaults,
            Library library) {
        this.folders = folders;
        this.db = db;
        this.vaults = vaults;
        this.library = library;
    }

    public void trash(UUID id, long revision) {
        var owner = vaults.lock().ownerId();
        var root = library.folder(id);
        require(root.revision == revision);
        var now = Instant.now();
        root.trashed = now;
        root.trashRoot = id;
        var level = List.of(root.id);
        while (!level.isEmpty()) {
            var children = folders.findByOwnerIdAndParentIdIn(owner, level);
            for (var child : children) if (child.trashRoot != null) child.parentId = null;
            level =
                    children.stream()
                            .filter(child -> child.trashRoot == null)
                            .map(child -> child.id)
                            .toList();
            if (!level.isEmpty()) folders.mark(owner, level, id, now);
        }
        folders.flush();
        String tree =
                " where owner_id=? and folder_id in (select id from folder where owner_id=? and trash_root=?)";
        require(
                Boolean.FALSE.equals(
                        db.queryForObject(
                                "select exists(select 1 from entry"
                                        + tree
                                        + " and current_id is null)",
                                Boolean.class,
                                owner,
                                owner,
                                id)));
        db.update(
                "update entry set folder_id=null,revision=revision+1"
                        + tree
                        + " and trashed is not null",
                owner,
                owner,
                id);
        db.update(
                "update entry set trashed=?,revision=revision+1" + tree,
                java.sql.Timestamp.from(now),
                owner,
                owner,
                id);
    }

    public void restore(UUID id, long revision) {
        restore(id, revision, null);
    }

    public void restore(UUID id, long revision, DirectoryChange change) {
        var owner = vaults.lock().ownerId();
        var root = folders.findByIdAndOwnerId(id, owner).orElseThrow(Library::missing);
        require(id.equals(root.trashRoot) && root.trashed != null && revision == root.revision);
        if (root.parentId != null) library.folder(root.parentId);
        var active = library.siblings(owner, root.parentId, id);
        if (change != null) {
            require(java.util.Objects.equals(root.parentId, change.parentId()));
            require((root.sealedName == null) == (change.sealedName() == null));
            change.apply(root, active, vaults.snapshot().keyCheck() != null);
        } else {
            require(
                    root.sealedName == null
                            && active.stream().noneMatch(f -> f.sealedName != null));
            restorePlain(root, active);
        }
        db.update(
                "update entry set trashed=null,revision=revision+1 where owner_id=? and folder_id in (select id from folder where owner_id=? and trash_root=?)",
                owner,
                owner,
                id);
        db.update(
                "update folder set trashed=null,trash_root=null,revision=revision+1 where owner_id=? and trash_root=? and id<>?",
                owner,
                id,
                id);
        root.trashRoot = null;
        root.trashed = null;
    }

    private static void restorePlain(Folder root, List<Folder> siblings) {
        var taken = new HashSet<String>();
        siblings.stream().filter(f -> f.trashRoot == null).forEach(f -> taken.add(f.name));
        if (taken.contains(root.name)) {
            String base = root.name.substring(0, Math.min(225, root.name.length()));
            int i = 1;
            do {
                root.name = base + " (복원 " + i++ + ")";
            } while (taken.contains(root.name));
        }
    }
}
