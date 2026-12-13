package io.crypcloud.transfer;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.StorageBytes;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
class Transfers {
    private final Vaults vaults;
    private final Library library;
    private final Originals originals;
    private final Parts parts;
    private final ContentReader reader;

    Transfers(
            Vaults vaults,
            Library library,
            Originals originals,
            Parts parts,
            ContentReader reader) {
        this.vaults = vaults;
        this.library = library;
        this.originals = originals;
        this.parts = parts;
        this.reader = reader;
    }

    public Ticket begin(Begin request) {
        var v = vaults.lock();
        if (request.mode() == Mode.PLAIN)
            require(request.name() != null && !request.name().isBlank());
        else require(v.keyCheck() != null && request.name() == null);
        // Encrypted uploads get their file and version scope from the ticket.
        String name = request.name() == null ? "" : request.name();
        var target =
                library.reserve(request.replace(), request.revision(), request.folderId(), name);
        var o = Original.start(v.ownerId(), target.id(), request.mode(), Instant.now());
        o.expected = target.revision();
        o.name = name;
        o.mime = o.mode == Mode.ENCRYPTED ? "application/octet-stream" : request.mime();
        o.sizeBytes = request.size();
        vaults.reserve(new StorageBytes(o.reserved()));
        originals.save(o);
        return new Ticket(o.id, o.entryId, o.count());
    }

    record Progress(int completed, boolean published, UUID entryId) {}

    public Progress progress(UUID id) {
        var version = reader.owned(id);
        require(version.sourceId == null);
        if (version.active()) {
            reader.requireActive(version);
            return new Progress(version.count(), true, version.entryId);
        }
        require(version.openAt(Instant.now()));
        int next = Math.toIntExact(parts.prefix(id));
        require(next >= 0);
        return new Progress(next, false, version.entryId);
    }

    public void cancel(UUID id) {
        vaults.lock();
        var version = reader.locked(id);
        var now = Instant.now();
        // Replacement may already have expired this unfinished copy.
        if (version.sourceId != null && version.manifest == null && !version.openAt(now)) return;
        require(version.openAt(now));
        version.cancel(now);
    }
}
