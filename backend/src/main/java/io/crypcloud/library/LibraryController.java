package io.crypcloud.library;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
class LibraryController {
    record Check(@NotBlank @Size(max = 1024) String value) {}

    record DirectoryChange(UUID parentId, @NotBlank @Size(max = 255) String name, long revision) {}

    record FileChange(
            UUID folderId,
            @NotBlank @Size(max = 2048) String name,
            long revision,
            UUID metadataId,
            @NotNull Long metadataRevision) {}

    private final Library library;

    private final FolderTrash trash;

    LibraryController(Library library, FolderTrash trash) {
        this.trash = trash;
        this.library = library;
    }

    @GetMapping("/library")
    Library.Snapshot browse(
            @RequestParam(required = false) UUID folder,
            @RequestParam(required = false) Boolean trash,
            @RequestParam(required = false) java.time.OffsetDateTime before,
            @RequestParam(required = false) UUID after) {
        return library.browse(folder, trash, before, after);
    }

    @GetMapping("/directories")
    java.util.List<Library.Directory> directories() {
        return library.directories();
    }

    @PostMapping("/key-check")
    void register(@Valid @RequestBody Check body) {
        library.registerKey(body.value());
    }

    @PostMapping("/folders")
    Library.Directory createFolder(@Valid @RequestBody DirectoryChange change) {
        return library.saveFolder(null, change.parentId(), change.name(), 0);
    }

    @PutMapping("/folders/{id}")
    Library.Directory updateFolder(
            @PathVariable UUID id, @Valid @RequestBody DirectoryChange change) {
        return library.saveFolder(id, change.parentId(), change.name(), change.revision());
    }

    @DeleteMapping("/folders/{id}")
    void deleteFolder(@PathVariable UUID id, @RequestParam long revision) {
        trash.trash(id, revision);
    }

    @PostMapping("/folders/{id}/restore")
    void restoreFolder(@PathVariable UUID id, @RequestParam long revision) {
        trash.restore(id, revision);
    }

    @PutMapping("/files/{id}")
    void changeFile(@PathVariable UUID id, @Valid @RequestBody FileChange body) {
        library.change(
                id,
                body.revision(),
                body.folderId(),
                body.name(),
                body.metadataId(),
                body.metadataRevision());
    }

    @PutMapping("/files/{id}/favorite")
    void favorite(
            @PathVariable UUID id, @RequestParam long revision, @RequestParam boolean enabled) {
        library.favorite(id, revision, enabled);
    }

    @PostMapping("/files/move")
    java.util.List<UUID> moveFiles(
            @RequestParam(required = false) UUID folderId,
            @RequestBody @Size(min = 1, max = 500) java.util.List<Library.Revision> files) {
        return library.moveFiles(folderId, files);
    }

    @PostMapping("/files/trash-batch")
    void trashBatch(
            @RequestParam boolean restore,
            @RequestBody @Size(min = 1, max = 500) java.util.List<Library.Revision> files) {
        library.trashBatch(files, restore);
    }

    @DeleteMapping("/files/{id}")
    void trash(@PathVariable UUID id, @RequestParam long revision) {
        library.trash(id, revision, false);
    }

    @PostMapping("/files/{id}/restore")
    void restore(@PathVariable UUID id, @RequestParam long revision) {
        library.trash(id, revision, true);
    }
}
