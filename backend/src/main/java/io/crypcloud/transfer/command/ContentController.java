package io.crypcloud.transfer.command;

import io.crypcloud.transfer.domain.ContentRules;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class ContentController {
    private final PartWriter writer;

    ContentController(PartWriter writer) {
        this.writer = writer;
    }

    private byte[] bounded(HttpServletRequest request, int max) throws IOException {
        int length = request.getContentLength();
        if (length > max) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        if (length >= 0) {
            byte[] exact = new byte[length];
            if (request.getInputStream().readNBytes(exact, 0, length) != length)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            return exact;
        }
        byte[] bytes = request.getInputStream().readNBytes(max + 1);
        if (bytes.length > max) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        return bytes;
    }

    @PutMapping(value = "/uploads/{id}/parts/{index}", consumes = "application/octet-stream")
    void upload(
            @PathVariable UUID id,
            @PathVariable int index,
            @RequestHeader("X-SHA256") String sha,
            HttpServletRequest request)
            throws IOException {
        writer.upload(id, index, bounded(request, PlaybackLimits.MAX_PART_BYTES), sha);
    }

    @PutMapping(value = "/versions/{id}/thumbnail", consumes = "image/webp")
    void thumbnail(
            @PathVariable UUID id,
            @RequestHeader("X-SHA256") String sha,
            HttpServletRequest request)
            throws IOException {
        writer.thumbnail(id, bounded(request, ContentRules.MAX_THUMBNAIL_BYTES), sha);
    }
}
