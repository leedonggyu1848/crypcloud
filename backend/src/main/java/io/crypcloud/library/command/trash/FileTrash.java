package io.crypcloud.library.command.trash;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.CommandPipeline;
import io.crypcloud.library.command.CommandPipeline.Result;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.EntryBatch;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class FileTrash {
    private final CommandPipeline pipeline;
    private final Entries entries;
    private final Folders folders;
    private final EntryBatch batch;

    FileTrash(CommandPipeline pipeline, Entries entries, Folders folders, EntryBatch batch) {
        this.pipeline = pipeline;
        this.entries = entries;
        this.folders = folders;
        this.batch = batch;
    }

    public void trashBatch(List<Revision> files, boolean restore) {
        pipeline.vault(new Batch(files, restore), this::handleBatch);
    }

    private record Batch(List<Revision> files, boolean restore) {}

    private Result<Void> handleBatch(Batch command, Vaults.Locked vault) {
        var owner = vault.ownerId();
        var ids = command.files().stream().map(Revision::id).distinct().toList();
        if (entries.countByOwnerIdAndIdIn(owner, ids) != ids.size()) throw Failure.missing();
        require(batch.trashBatch(owner, command.files(), command.restore()));
        return changed(owner, ids, command.restore());
    }

    public void trash(UUID id, long revision, boolean restore) {
        pipeline.vault(new Single(id, revision, restore), this::handleSingle);
    }

    private record Single(UUID id, long revision, boolean restore) {}

    private Result<Void> handleSingle(Single command, Vaults.Locked vault) {
        var owner = vault.ownerId();
        var item = entries.owned(owner, command.id());
        item.changeTrash(command.revision(), command.restore());
        if (command.restore() && item.folderId() != null) folders.active(owner, item.folderId());
        return changed(owner, List.of(item.id()), command.restore());
    }

    private static Result<Void> changed(String owner, List<UUID> ids, boolean restore) {
        var kind = restore ? LibraryEvent.Kind.RESTORED : LibraryEvent.Kind.TRASHED;
        return new Result<>(null, new LibraryEvent(owner, kind, ids, List.of()));
    }
}
