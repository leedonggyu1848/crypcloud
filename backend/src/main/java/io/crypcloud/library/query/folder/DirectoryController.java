package io.crypcloud.library.query.folder;

import io.crypcloud.library.domain.Directory;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class DirectoryController {
    private final Directories directories;

    DirectoryController(Directories directories) {
        this.directories = directories;
    }

    @GetMapping("/directories")
    java.util.List<Directory> directories() {
        return directories.list();
    }
}
