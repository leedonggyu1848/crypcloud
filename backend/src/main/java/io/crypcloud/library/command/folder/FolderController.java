package io.crypcloud.library.command.folder;

import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.domain.DirectoryChange;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class FolderController {
    private final FolderEdits edits;

    FolderController(FolderEdits edits) {
        this.edits = edits;
    }

    @PostMapping("/folders")
    Directory createFolder(@Valid @RequestBody DirectoryChange change) {
        return edits.saveFolder(null, change);
    }

    @PutMapping("/folders/{id}")
    Directory updateFolder(@PathVariable UUID id, @Valid @RequestBody DirectoryChange change) {
        return edits.saveFolder(id, change);
    }
}
