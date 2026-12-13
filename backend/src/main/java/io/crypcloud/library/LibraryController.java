package io.crypcloud.library;

import io.crypcloud.vault.Vaults;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class LibraryController {
    private final Library library;
    private final Vaults vaults;

    LibraryController(Library library, Vaults vaults) {
        this.library = library;
        this.vaults = vaults;
    }

    record Check(@NotBlank @Size(max = 1024) String value) {}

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
        vaults.registerKey(body.value());
    }
}
