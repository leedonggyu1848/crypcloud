package io.crypcloud.transfer;

import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class VersionHistoryController {
    private final VersionHistory history;

    VersionHistoryController(VersionHistory history) {
        this.history = history;
    }

    @GetMapping("/files/{id}/versions")
    List<VersionHistory.Version> versions(@PathVariable UUID id) {
        return history.versions(id);
    }

    @PostMapping("/files/{id}/versions/{version}/restore")
    void restoreVersion(
            @PathVariable UUID id, @PathVariable UUID version, @RequestParam long revision) {
        history.restoreVersion(id, revision, version);
    }
}
