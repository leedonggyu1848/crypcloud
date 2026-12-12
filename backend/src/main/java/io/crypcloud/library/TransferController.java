package io.crypcloud.library;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class TransferController {
    record Begin(UUID folderId, UUID replace, long revision, @NotNull Mode mode,
                 @NotBlank @Size(max=2048) String name, @NotBlank @Size(max=150) String mime,
                 @NotNull @Min(0) @Max(1099511627776L) Long size) {}
    record Commit(@NotBlank @Size(max=524288) String manifest) {}

    private final Transfers transfers;
    TransferController(Transfers transfers) { this.transfers = transfers; }

    @PostMapping("/uploads")
    Transfers.Ticket begin(@Valid @RequestBody Begin body) { return transfers.begin(body); }

    private byte[] bounded(HttpServletRequest request, int max) throws IOException {
        byte[] bytes = request.getInputStream().readNBytes(max+1);
        if (bytes.length > max) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        return bytes;
    }

    @PostMapping("/versions/{id}/playback")
    Transfers.Ticket beginPlayback(@PathVariable UUID id, @RequestParam int count) {
        return transfers.beginPlayback(id,count);
    }

    @DeleteMapping("/versions/{id}/playback")
    void removePlayback(@PathVariable UUID id) { transfers.removePlayback(id); }

    @PutMapping(value="/uploads/{id}/parts/{index}", consumes="application/octet-stream")
    void upload(@PathVariable UUID id, @PathVariable int index, @RequestHeader("X-SHA256") String sha,
                HttpServletRequest request) throws IOException {
        transfers.upload(id,index,bounded(request,32 * 1024 * 1024),sha);
    }

    @PostMapping("/uploads/{id}/commit")
    void commit(@PathVariable UUID id, @Valid @RequestBody Commit body) { transfers.commit(id,body.manifest()); }

    @DeleteMapping("/uploads/{id}")
    void cancel(@PathVariable UUID id) { transfers.cancel(id); }

    @GetMapping("/versions/{id}")
    Transfers.Description describe(@PathVariable UUID id) { return transfers.describe(id); }

    @GetMapping("/versions/{id}/parts/{index:[0-9]+}")
    ResponseEntity<byte[]> part(@PathVariable UUID id, @PathVariable int index) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION,"attachment").body(transfers.read(id,index));
    }

    @PutMapping(value="/versions/{id}/thumbnail", consumes="image/webp")
    void thumbnail(@PathVariable UUID id, @RequestHeader("X-SHA256") String sha, HttpServletRequest request)
            throws IOException {
        transfers.thumbnail(id,bounded(request,524288),sha);
    }

    @GetMapping("/versions/{id}/thumbnail")
    ResponseEntity<byte[]> image(@PathVariable UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .contentType(MediaType.parseMediaType("image/webp")).body(transfers.read(id,-1));
    }
}
