package io.crypcloud.library.command.file;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.CommandPipeline;
import io.crypcloud.library.command.CommandPipeline.Result;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.EntryBatch;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class MoveFiles {
    private final CommandPipeline pipeline;
    private final Entries entries;
    private final Folders folders;
    private final EntryBatch batch;

    MoveFiles(CommandPipeline pipeline, Entries entries, Folders folders, EntryBatch batch) {
        this.pipeline = pipeline;
        this.entries = entries;
        this.folders = folders;
        this.batch = batch;
    }

    private record Move(UUID folder, List<Revision> files) {}

    public List<UUID> execute(UUID folderId, List<Revision> files) {
        return pipeline.vault(new Move(folderId, files), this::handle);
    }

    private Result<List<UUID>> handle(Move command, Vaults.Locked vault) {
        var files = command.files();
        var folderId = command.folder();
        var owner = vault.ownerId();
        require(files.stream().allMatch(f -> f != null && f.id() != null));
        var ids = files.stream().map(Revision::id).distinct().toList();
        require(ids.size() == files.size());
        if (folderId != null) folders.active(owner, folderId);

        // The common path moves every row. Only reconcile missing RETURNING rows.
        var moved = files.isEmpty() ? Set.<UUID>of() : batch.move(owner, folderId, files);
        var event = new LibraryEvent(owner, LibraryEvent.Kind.MOVED, List.copyOf(moved), List.of());
        if (moved.size() == files.size()) return new Result<>(List.of(), event);
        var skipped = new HashSet<>(ids);
        skipped.removeAll(moved);

        var unchanged =
                Set.copyOf(
                        entries
                                .findByOwnerIdAndFolderIdAndIdInAndCurrentIdIsNotNullAndTrashedIsNull(
                                        owner, folderId, List.copyOf(skipped)));
        var failed =
                files.stream()
                        .filter(file -> skipped.contains(file.id()) && !unchanged.contains(file))
                        .map(Revision::id)
                        .toList();
        return new Result<>(failed, event);
    }
}
