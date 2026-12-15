package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.transfer.domain.PlaybackHeights;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
class PlaybackCopies {
    private final LibraryEvents events;
    private final Vaults vaults;
    private final OriginalAccess reader;
    private final Originals originals;

    PlaybackCopies(
            LibraryEvents events, Vaults vaults, OriginalAccess reader, Originals originals) {
        this.events = events;
        this.vaults = vaults;
        this.reader = reader;
        this.originals = originals;
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        return beginPlayback(sourceId, count, null);
    }

    public Ticket beginPlayback(UUID sourceId, int count, Integer height) {
        require(PlaybackHeights.isStored(height));
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId() == null);
        require(count > PlaybackLimits.INIT_PARTS && count <= PlaybackLimits.MAX_PARTS);
        require(!reader.hasCopy(sourceId, height));
        var o = source.playback(count, height, Instant.now());
        originals.save(o);
        return new Ticket(o.id(), o.entryId(), count);
    }

    public void removePlayback(UUID id) {
        vaults.lock();
        var o = reader.active(id);
        require(o.sourceId() != null);
        o.retire();
        events.collect(
                LibraryEvent.file(o.ownerId(), LibraryEvent.Kind.PLAYBACK_REMOVED, o.entryId()));
    }
}
