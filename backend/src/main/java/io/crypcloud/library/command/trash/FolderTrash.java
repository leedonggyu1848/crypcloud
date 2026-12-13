package io.crypcloud.library.command.trash;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.domain.DirectoryChange;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.TrashTree;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class FolderTrash {
    private final Folders folders;
    private final TrashTree tree;
    private final Vaults vaults;

    FolderTrash(Folders folders, TrashTree tree, Vaults vaults) {
        this.folders = folders;
        this.tree = tree;
        this.vaults = vaults;
    }

    public void trash(UUID id, long revision) {
        var owner = vaults.lock().ownerId();
        var root = folders.active(owner, id);
        require(root.revision() == revision);
        var now = Instant.now();
        root.trash(now);
        var level = List.of(root.id());
        while (!level.isEmpty()) {
            var children = folders.findByOwnerIdAndParentIdIn(owner, level);
            for (var child : children) if (child.trashRoot() != null) child.move(null);
            level =
                    children.stream()
                            .filter(child -> child.trashRoot() == null)
                            .map(child -> child.id())
                            .toList();
            if (!level.isEmpty()) folders.mark(owner, level, id, now);
        }
        folders.flush();
        require(!tree.hasDraft(owner, id));
        tree.trash(owner, id, now);
    }

    public void restore(UUID id, long revision) {
        restore(id, revision, null);
    }

    public void restore(UUID id, long revision, DirectoryChange change) {
        var vault = vaults.lock();
        var owner = vault.ownerId();
        var root = folders.findByIdAndOwnerId(id, owner).orElseThrow(Failure::missing);
        require(
                id.equals(root.trashRoot())
                        && root.trashed() != null
                        && revision == root.revision());
        if (root.parentId() != null) folders.active(owner, root.parentId());
        var active = folders.siblings(owner, root.parentId(), id);
        if (change != null) {
            require(java.util.Objects.equals(root.parentId(), change.parentId()));
            require((root.sealedName() == null) == (change.sealedName() == null));
            change.apply(root, active, vault.keyCheck() != null);
        } else {
            require(
                    root.sealedName() == null
                            && active.stream().noneMatch(f -> f.sealedName() != null));
            restorePlain(root, active);
        }
        tree.restore(owner, id);
        root.restore();
    }

    private static void restorePlain(Folder root, List<Folder> siblings) {
        var taken = new HashSet<String>();
        siblings.stream().filter(f -> f.trashRoot() == null).forEach(f -> taken.add(f.name()));
        if (taken.contains(root.name())) {
            String base = root.name().substring(0, Math.min(225, root.name().length()));
            int i = 1;
            do {
                root.restoreName(base + " (복원 " + i++ + ")");
            } while (taken.contains(root.name()));
        }
    }
}
