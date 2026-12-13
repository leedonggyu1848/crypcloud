package io.crypcloud.library.command.file;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.command.CommandPipeline;
import io.crypcloud.library.command.CommandPipeline.Result;
import io.crypcloud.library.domain.FileName;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.OriginalMode;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class ChangeFile {
    private final CommandPipeline pipeline;
    private final Entries entries;
    private final Folders folders;
    private final OriginalMode queries;

    ChangeFile(CommandPipeline pipeline, Entries entries, Folders folders, OriginalMode queries) {

        this.pipeline = pipeline;
        this.entries = entries;
        this.folders = folders;
        this.queries = queries;
    }

    public void execute(
            UUID id,
            long revision,
            UUID folderId,
            String name,
            UUID metadataId,
            long metadataRevision) {
        pipeline.vault(
                new Edit(id, revision, folderId, name, metadataId, metadataRevision), this::handle);
    }

    private record Edit(
            UUID id,
            long revision,
            UUID folderId,
            String name,
            UUID metadataId,
            long metadataRevision) {}

    private Result<Void> handle(Edit command, Vaults.Locked vault) {
        var owner = vault.ownerId();
        var item = entries.editable(owner, command.id(), command.revision());
        if (command.folderId() != null) folders.active(owner, command.folderId());
        item.verifyMetadata(command.metadataId(), command.metadataRevision());
        var replacement =
                item.name().equals(command.name())
                        ? null
                        : FileName.renamed(
                                command.name(), queries.mode(owner, item.id(), item.currentId()));
        item.edit(command.folderId(), replacement);
        return new Result<>(null, LibraryEvent.file(owner, LibraryEvent.Kind.EDITED, item.id()));
    }
}
