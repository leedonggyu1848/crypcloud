package io.crypcloud.transfer;

import io.crypcloud.library.Library.Revision;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class PurgeController {
    private final Cleanup cleanup;

    PurgeController(Cleanup cleanup) {
        this.cleanup = cleanup;
    }

    record Purge(
            @NotNull List<@NotNull Revision> files, @NotNull List<@NotNull Revision> folders) {}

    @PostMapping("/trash/purge")
    void purge(@Valid @RequestBody Purge request) {
        cleanup.purge(request.files(), request.folders());
    }
}
