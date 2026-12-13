package io.crypcloud.transfer;

import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "transfer-controller")
class PlaybackController {
    private final PlaybackCopies copies;

    PlaybackController(PlaybackCopies copies) {
        this.copies = copies;
    }

    @PostMapping("/versions/{id}/playback")
    Ticket beginPlayback(
            @PathVariable UUID id,
            @RequestParam int count,
            @RequestParam(required = false) Integer height) {
        return copies.beginPlayback(id, count, height);
    }

    @GetMapping("/versions/{id}/playback")
    List<PlaybackCopies.Rendition> renditions(@PathVariable UUID id) {
        return copies.renditions(id);
    }

    @DeleteMapping("/versions/{id}/playback")
    void removePlayback(@PathVariable UUID id) {
        copies.removePlayback(id);
    }
}
