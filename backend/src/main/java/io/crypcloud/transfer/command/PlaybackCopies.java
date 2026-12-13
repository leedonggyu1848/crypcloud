package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
class PlaybackCopies {
    private final Vaults vaults;
    private final OriginalAccess reader;
    private final Originals originals;

    PlaybackCopies(Vaults vaults, OriginalAccess reader, Originals originals) {
        this.vaults = vaults;
        this.reader = reader;
        this.originals = originals;
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        return beginPlayback(sourceId, count, null);
    }

    public Ticket beginPlayback(UUID sourceId, int count, Integer height) {
        require(height == null || List.of(360, 720, 1080).contains(height));
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId() == null && count > 1 && count <= 20000);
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
    }
}
