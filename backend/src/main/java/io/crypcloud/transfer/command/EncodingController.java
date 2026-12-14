package io.crypcloud.transfer.command;

import io.crypcloud.transfer.encoding.EncodingJobs;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/versions/{id}/encoding")
@Tag(name = "transfer-controller")
class EncodingController {
    private final EncodingJobs jobs;

    EncodingController(EncodingJobs jobs) {
        this.jobs = jobs;
    }

    @PostMapping
    EncodingJobs.Status encodeVideo(@PathVariable UUID id, @RequestBody List<Integer> heights) {
        return jobs.submit(id, heights);
    }

    @DeleteMapping("/{job}")
    void cancelEncoding(@PathVariable UUID id, @PathVariable UUID job) {
        jobs.cancel(id, job);
    }
}
