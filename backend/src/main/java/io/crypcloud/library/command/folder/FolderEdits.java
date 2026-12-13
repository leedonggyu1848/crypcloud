package io.crypcloud.library.command.folder;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.command.CommandPipeline;
import io.crypcloud.library.command.CommandPipeline.Result;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.domain.DirectoryChange;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.FolderPath;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class FolderEdits {
    private final CommandPipeline pipeline;
    private final Folders folders;

    private final FolderPath paths;

    FolderEdits(CommandPipeline pipeline, Folders folders, FolderPath paths) {
        this.paths = paths;
        this.pipeline = pipeline;
        this.folders = folders;
    }

    public Directory saveFolder(UUID id, UUID parent, String raw, long revision) {
        return saveFolder(id, new DirectoryChange(parent, raw, revision, null, null));
    }

    public Directory saveFolder(UUID id, DirectoryChange change) {
        return pipeline.vault(new Save(id, change), this::handle);
    }

    private record Save(UUID id, DirectoryChange change) {}

    private Result<Directory> handle(Save command, Vaults.Locked vault) {
        var id = command.id();
        var owner = vault.ownerId();
        var change = command.change();
        var parent = change.parentId();
        paths.validate(owner, id, parent);
        var folder = id == null ? Folder.create(owner) : folders.active(owner, id);
        require(folder.revision() == change.revision());
        change.apply(folder, folders.siblings(owner, parent, id), vault.keyCheck() != null);
        folder.move(parent);
        var saved = folders.saveAndFlush(folder).directory();
        return new Result<>(
                saved,
                new LibraryEvent(
                        owner, LibraryEvent.Kind.FOLDER_SAVED, List.of(), List.of(saved.id())));
    }
}
