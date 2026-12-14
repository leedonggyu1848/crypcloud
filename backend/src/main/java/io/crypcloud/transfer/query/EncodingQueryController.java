package io.crypcloud.transfer.query;

import io.crypcloud.transfer.encoding.EncodingJobs;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/versions/{id}/encoding")
@Tag(name = "transfer-controller")
class EncodingQueryController {
    private final EncodingJobs jobs;

    EncodingQueryController(EncodingJobs jobs) {
        this.jobs = jobs;
    }

    @GetMapping("/{job}")
    EncodingJobs.Status encodingStatus(@PathVariable UUID id, @PathVariable UUID job) {
        return jobs.status(id, job);
    }
}
