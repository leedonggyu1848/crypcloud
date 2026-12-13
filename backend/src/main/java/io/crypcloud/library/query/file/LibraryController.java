package io.crypcloud.library.query.file;

import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class LibraryController {
    private final Library library;

    LibraryController(Library library) {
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
}
