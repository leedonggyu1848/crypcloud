package io.crypcloud.library.command.trash;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.CommandPipeline;
import io.crypcloud.library.command.CommandPipeline.Result;
import io.crypcloud.library.domain.DirectoryChange;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.TrashTree;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class FolderTrash {
    private final Folders folders;
    private final TrashTree tree;
    private final CommandPipeline pipeline;

    FolderTrash(Folders folders, TrashTree tree, CommandPipeline pipeline) {
        this.folders = folders;
        this.tree = tree;
        this.pipeline = pipeline;
    }

    public void trash(UUID id, long revision) {
        pipeline.vault(new Revision(id, revision), this::trashTree);
    }

    private Result<Void> trashTree(Revision command, Vaults.Locked vault) {
        var id = command.id();
        var owner = vault.ownerId();
        var touched = new ArrayList<UUID>();
        touched.add(id);
        var root = folders.active(owner, id);
        require(root.revision() == command.revision());
        var now = Instant.now();
        root.trash(now);
        var level = List.of(root.id());
        while (!level.isEmpty()) {
            var children = folders.findByOwnerIdAndParentIdIn(owner, level);
            for (var child : children) {
                touched.add(child.id());
                if (child.trashRoot() != null) child.move(null);
            }
            level =
                    children.stream()
                            .filter(child -> child.trashRoot() == null)
                            .map(child -> child.id())
                            .toList();
            if (!level.isEmpty()) folders.mark(owner, level, id, now);
        }
        folders.flush();
        require(!tree.hasDraft(owner, id));
        var files = tree.trash(owner, id, now);
        return new Result<>(
                null, new LibraryEvent(owner, LibraryEvent.Kind.TRASHED, files, touched));
    }

    public void restore(UUID id, long revision) {
        restore(id, revision, null);
    }

    public void restore(UUID id, long revision, DirectoryChange change) {
        pipeline.vault(new Restore(id, revision, change), this::restoreTree);
    }

    private record Restore(UUID id, long revision, DirectoryChange change) {}

    private Result<Void> restoreTree(Restore command, Vaults.Locked vault) {
        var id = command.id();
        var change = command.change();
        var owner = vault.ownerId();
        var root = folders.findByIdAndOwnerId(id, owner).orElseThrow(Failure::missing);
        require(
                id.equals(root.trashRoot())
                        && root.trashed() != null
                        && command.revision() == root.revision());
        if (root.parentId() != null) folders.active(owner, root.parentId());
        var active = folders.siblings(owner, root.parentId(), id);
        if (change != null) {
            require(Objects.equals(root.parentId(), change.parentId()));
            require((root.sealedName() == null) == (change.sealedName() == null));
            change.apply(root, active, vault.keyCheck() != null);
        } else {
            require(
                    root.sealedName() == null
                            && active.stream().noneMatch(f -> f.sealedName() != null));
            restorePlain(root, active);
        }
        var restored = tree.restore(owner, id);
        root.restore();
        return new Result<>(
                null,
                new LibraryEvent(
                        owner, LibraryEvent.Kind.RESTORED, restored.files(), restored.folders()));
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
