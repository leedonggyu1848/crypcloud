package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.command.publication.LibraryWrites;
import io.crypcloud.observability.Context;
import io.crypcloud.observability.Telemetry;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.StorageBytes;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
class Transfers {
    private final Vaults vaults;
    private final LibraryWrites library;
    private final Originals originals;
    private final OriginalAccess reader;
    private final UploadEvents events;

    Transfers(
            Vaults vaults,
            LibraryWrites library,
            Originals originals,
            OriginalAccess reader,
            UploadEvents events) {
        this.events = events;
        this.vaults = vaults;
        this.library = library;
        this.originals = originals;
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
        o.prepare(target.revision(), name, request.mime(), request.size());
        vaults.reserve(new StorageBytes(o.reserved()));
        originals.save(o);
        Context.operation(o.operationId());
        return new Ticket(o.id(), o.entryId(), o.count());
    }

    public void cancel(UUID id) {
        vaults.lock();
        var version = reader.locked(id);
        Context.operation(version.operationId());
        var now = Instant.now();
        // Replacement may already have expired this unfinished copy.
        if (version.sourceId() != null && version.manifest() == null && !version.openAt(now))
            return;
        require(version.openAt(now));
        events.finish(version, Telemetry.Terminal.USER, false);
        version.cancel(now);
    }
}
