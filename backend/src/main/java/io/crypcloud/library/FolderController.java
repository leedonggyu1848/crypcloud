package io.crypcloud.library;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class FolderController {
    private final FolderEdits edits;
    private final FolderTrash trash;

    FolderController(FolderEdits edits, FolderTrash trash) {
        this.edits = edits;
        this.trash = trash;
    }

    @PostMapping("/folders")
    Library.Directory createFolder(@Valid @RequestBody DirectoryChange change) {
        return edits.saveFolder(null, change);
    }

    @PutMapping("/folders/{id}")
    Library.Directory updateFolder(
            @PathVariable UUID id, @Valid @RequestBody DirectoryChange change) {
        return edits.saveFolder(id, change);
    }

    @DeleteMapping("/folders/{id}")
    void deleteFolder(@PathVariable UUID id, @RequestParam long revision) {
        trash.trash(id, revision);
    }

    @PostMapping("/folders/{id}/restore")
    void restoreFolder(
            @PathVariable UUID id,
            @RequestParam long revision,
            @Valid @RequestBody(required = false) DirectoryChange change) {
        trash.restore(id, revision, change);
    }
}
