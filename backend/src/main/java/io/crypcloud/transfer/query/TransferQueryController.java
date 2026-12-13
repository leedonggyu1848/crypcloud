package io.crypcloud.transfer.query;

import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class TransferQueryController {
    private final TransferQueries queries;

    TransferQueryController(TransferQueries queries) {
        this.queries = queries;
    }

    @GetMapping("/uploads/{id}")
    TransferQueries.Progress uploadProgress(@PathVariable UUID id) {
        return queries.progress(id);
    }

    @GetMapping("/versions/{id}/playback")
    List<TransferQueries.Rendition> renditions(@PathVariable UUID id) {
        return queries.renditions(id);
    }

    @GetMapping("/files/{id}/versions")
    List<TransferQueries.Version> versions(@PathVariable UUID id) {
        return queries.versions(id);
    }
}
