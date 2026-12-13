package io.crypcloud.transfer;

import io.crypcloud.library.Library.Revision;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class TransferController {
    record Commit(
            @NotBlank @Size(max = 524288) String manifest,
            @Size(max = 2048) String encryptedName) {}

    private final Transfers transfers;
    private final ContentReader reader;
    private final Cleanup cleanup;

    private final VersionHistory historyService;

    private final PartWriter writer;

    TransferController(
            PartWriter writer,
            VersionHistory historyService,
            Transfers transfers,
            ContentReader reader,
            Cleanup cleanup) {
        this.historyService = historyService;
        this.writer = writer;
        this.cleanup = cleanup;
        this.transfers = transfers;
        this.reader = reader;
    }

    record Purge(
            @NotNull List<@NotNull Revision> files, @NotNull List<@NotNull Revision> folders) {}

    @PostMapping("/trash/purge")
    void purge(@Valid @RequestBody Purge request) {
        cleanup.purge(request.files(), request.folders());
    }

    @GetMapping("/files/{id}/versions")
    List<VersionHistory.Version> versions(@PathVariable UUID id) {
        return historyService.versions(id);
    }

    @PostMapping("/files/{id}/versions/{version}/restore")
    void restoreVersion(
            @PathVariable UUID id, @PathVariable UUID version, @RequestParam long revision) {
        historyService.restoreVersion(id, revision, version);
    }

    @PostMapping("/uploads")
    Transfers.Ticket begin(@Valid @RequestBody Begin body) {
        return transfers.begin(body);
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

    @PostMapping("/versions/{id}/playback")
    Transfers.Ticket beginPlayback(
            @PathVariable UUID id,
            @RequestParam int count,
            @RequestParam(required = false) Integer height) {
        return transfers.beginPlayback(id, count, height);
    }

    @GetMapping("/versions/{id}/playback")
    List<Transfers.Rendition> renditions(@PathVariable UUID id) {
        return transfers.renditions(id);
    }

    @DeleteMapping("/versions/{id}/playback")
    void removePlayback(@PathVariable UUID id) {
        transfers.removePlayback(id);
    }

    @PutMapping(value = "/uploads/{id}/parts/{index}", consumes = "application/octet-stream")
    void upload(
            @PathVariable UUID id,
            @PathVariable int index,
            @RequestHeader("X-SHA256") String sha,
            HttpServletRequest request)
            throws IOException {
        writer.upload(id, index, bounded(request, 32 * 1024 * 1024), sha);
    }

    @PostMapping("/uploads/{id}/commit")
    void commit(@PathVariable UUID id, @Valid @RequestBody Commit body) {
        transfers.commit(id, body.manifest(), body.encryptedName());
    }

    @GetMapping("/uploads/{id}")
    Transfers.Progress uploadProgress(@PathVariable UUID id) {
        return transfers.progress(id);
    }

    @DeleteMapping("/uploads/{id}")
    void cancel(@PathVariable UUID id) {
        transfers.cancel(id);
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

    @PutMapping(value = "/versions/{id}/thumbnail", consumes = "image/webp")
    void thumbnail(
            @PathVariable UUID id,
            @RequestHeader("X-SHA256") String sha,
            HttpServletRequest request)
            throws IOException {
        writer.thumbnail(id, bounded(request, 524288), sha);
    }

    @GetMapping("/versions/{id}/thumbnail")
    ResponseEntity<byte[]> image(@PathVariable UUID id) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(MediaType.parseMediaType("image/webp"))
                .body(reader.read(id, -1));
    }
}
