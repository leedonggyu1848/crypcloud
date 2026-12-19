package io.crypcloud.transfer.query;

import io.crypcloud.transfer.domain.ContentRules;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class ContentQueryController {
    private final ContentReader reader;

    ContentQueryController(ContentReader reader) {
        this.reader = reader;
    }

    @GetMapping("/versions/{id}")
    ContentReader.Description describe(@PathVariable UUID id) {
        return reader.describe(id);
    }

    @GetMapping("/versions/{id}/parts/{index:[0-9]+}")
    ResponseEntity<byte[]> part(@PathVariable UUID id, @PathVariable int index) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment")
                .body(reader.read(id, index));
    }

    @GetMapping("/versions/{id}/thumbnail")
    ResponseEntity<byte[]> image(@PathVariable UUID id) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(MediaType.parseMediaType("image/webp"))
                .body(reader.read(id, ContentRules.THUMBNAIL_INDEX));
    }
}
