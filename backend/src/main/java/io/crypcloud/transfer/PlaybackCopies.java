package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;
import static io.crypcloud.transfer.Original.State.ACTIVE;

import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
class PlaybackCopies {
    private final Vaults vaults;
    private final ContentReader reader;
    private final Originals originals;

    PlaybackCopies(Vaults vaults, ContentReader reader, Originals originals) {
        this.vaults = vaults;
        this.reader = reader;
        this.originals = originals;
    }

    record Rendition(UUID id, int height, long size) {}

    @Transactional(readOnly = true)
    public List<Rendition> renditions(UUID sourceId) {
        require(reader.active(sourceId).sourceId == null);
        return reader.copies(sourceId, ACTIVE).stream()
                .map(
                        o ->
                                new Rendition(
                                        o.id,
                                        o.playbackHeight == null ? 0 : o.playbackHeight,
                                        o.sizeBytes))
                .sorted(Comparator.comparingInt(Rendition::height))
                .toList();
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        return beginPlayback(sourceId, count, null);
    }

    public Ticket beginPlayback(UUID sourceId, int count, Integer height) {
        require(height == null || List.of(360, 720, 1080).contains(height));
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId == null && count > 1 && count <= 20000);
        require(!reader.hasCopy(sourceId, height));
        var o = Original.start(source.ownerId, source.entryId, source.mode, Instant.now());
        o.sourceId = sourceId;
        o.segmentCount = count;
        o.playbackHeight = height;
        o.name = "playback";
        o.mime = "video/mp4";
        originals.save(o);
        return new Ticket(o.id, o.entryId, count);
    }

    public void removePlayback(UUID id) {
        vaults.lock();
        var o = reader.active(id);
        require(o.sourceId != null);
        o.retire();
    }
}
