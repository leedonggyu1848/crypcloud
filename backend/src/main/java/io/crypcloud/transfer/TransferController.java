package io.crypcloud.transfer;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
class TransferController {
    private final Transfers transfers;
    private final UploadPublication publication;

    TransferController(Transfers transfers, UploadPublication publication) {
        this.transfers = transfers;
        this.publication = publication;
    }

    record Commit(
            @NotBlank @Size(max = 524288) String manifest,
            @Size(max = 2048) String encryptedName) {}

    @PostMapping("/uploads")
    Ticket begin(@Valid @RequestBody Begin body) {
        return transfers.begin(body);
    }

    @PostMapping("/uploads/{id}/commit")
    void commit(@PathVariable UUID id, @Valid @RequestBody Commit body) {
        publication.commit(id, body.manifest(), body.encryptedName());
    }

    @GetMapping("/uploads/{id}")
    Transfers.Progress uploadProgress(@PathVariable UUID id) {
        return transfers.progress(id);
    }

    @DeleteMapping("/uploads/{id}")
    void cancel(@PathVariable UUID id) {
        transfers.cancel(id);
    }
}
