package io.crypcloud.library.command.trash;

import io.crypcloud.library.Revision;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class FileTrashController {
    private final FileTrash fileTrash;

    FileTrashController(FileTrash fileTrash) {
        this.fileTrash = fileTrash;
    }

    @PostMapping("/files/trash-batch")
    void trashBatch(
            @RequestParam boolean restore,
            @RequestBody @Size(min = 1, max = 500) java.util.List<Revision> files) {
        fileTrash.trashBatch(files, restore);
    }

    @DeleteMapping("/files/{id}")
    void trash(@PathVariable UUID id, @RequestParam long revision) {
        fileTrash.trash(id, revision, false);
    }

    @PostMapping("/files/{id}/restore")
    void restore(@PathVariable UUID id, @RequestParam long revision) {
        fileTrash.trash(id, revision, true);
    }
}
