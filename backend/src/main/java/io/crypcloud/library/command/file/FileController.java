package io.crypcloud.library.command.file;

import io.crypcloud.library.Revision;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;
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
class FileController {
    private final ChangeFile change;
    private final MoveFiles move;
    private final SetFavorite favorite;

    FileController(ChangeFile change, MoveFiles move, SetFavorite favorite) {
        this.change = change;
        this.move = move;
        this.favorite = favorite;
    }

    record FileChange(
            UUID folderId,
            @NotBlank @Size(max = 2048) String name,
            long revision,
            UUID metadataId,
            @NotNull Long metadataRevision) {}

    @PutMapping("/files/{id}")
    void changeFile(@PathVariable UUID id, @Valid @RequestBody FileChange body) {
        change.execute(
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
        favorite.execute(id, revision, enabled);
    }

    @PostMapping("/files/move")
    java.util.List<UUID> moveFiles(
            @RequestParam(required = false) UUID folderId,
            @RequestBody @Size(min = 1, max = 500) java.util.List<Revision> files) {
        return move.execute(folderId, files);
    }
}
