package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.DisplayName;
import io.crypcloud.library.command.publication.LibraryWrites;
import io.crypcloud.observability.Context;
import io.crypcloud.observability.Telemetry;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.persistence.Parts;
import io.crypcloud.vault.ManifestFormat;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@UserAccess
class UploadPublication {
    private final UploadEvents events;
    private final Vaults vaults;
    private final LibraryWrites library;
    private final Parts parts;
    private final OriginalAccess reader;
    private final VersionHistory history;
    private final TransactionTemplate tx;

    UploadPublication(
            UploadEvents events,
            Vaults vaults,
            LibraryWrites library,
            Parts parts,
            OriginalAccess reader,
            VersionHistory history,
            TransactionTemplate tx) {
        this.events = events;
        this.vaults = vaults;
        this.library = library;
        this.parts = parts;
        this.reader = reader;
        this.history = history;
        this.tx = tx;
    }

    public void commit(UUID id, String manifest) {
        commit(id, manifest, null);
    }

    public void commit(UUID id, String manifest, String encryptedName) {
        // Commit expiration of a losing replacement before returning the conflict.
        require(Boolean.TRUE.equals(tx.execute(status -> publish(id, manifest, encryptedName))));
    }

    private boolean publish(UUID id, String manifest, String encryptedName) {
        vaults.lock();
        var o = reader.locked(id);
        Context.operation(o.operationId());
        if (o.active()) {
            require(o.manifest().equals(manifest));
            require(encryptedName == null || encryptedName.equals(o.name()));
            return true;
        }
        require(o.openAt(Instant.now()));

        require(parts.countByOriginalIdAndOrdinalGreaterThanEqual(id, 0) == o.count());
        if (o.sourceId() != null) {
            reader.active(o.sourceId());
            // The vault lock serializes publication, including competing uploads of one height.
            if (reader.hasCopy(o.sourceId(), o.playbackHeight())) {
                o.cancel(Instant.now());
                return false;
            }
        } else if (!publishOriginal(o, manifest, encryptedName)) return false;
        o.activate(manifest);
        if (o.sourceId() != null) events.playback(o);
        return true;
    }

    private static void validateEncrypted(Original o, String manifest, String encryptedName) {
        if (ManifestFormat.hasHeader(manifest)) {
            long bytes = o.sizeBytes();
            long unit = bytes <= 1048576 ? 65536 : 1048576;
            require(bytes > 0 && bytes % unit == 0);
            require(ManifestFormat.valid(manifest));
            require(DisplayName.valid(encryptedName, "u2." + o.id() + "."));
        } else if (encryptedName != null) {
            require(DisplayName.valid(encryptedName, "u1." + o.id() + "."));
        }
    }

    private boolean publishOriginal(Original o, String manifest, String encryptedName) {
        if (o.mode() == Mode.ENCRYPTED) validateEncrypted(o, manifest, encryptedName);
        if (o.mode() != Mode.ENCRYPTED || encryptedName == null) {
            // V8 uploads may already have a sealed name from begin.
            require(encryptedName == null && !o.name().isBlank());
        }
        var name = encryptedName == null ? o.name() : encryptedName;
        var result = library.publish(o.entryId(), o.expected(), o.id(), o.mode(), name);
        if (!result.applied()) {
            events.finish(o, Telemetry.Terminal.CONFLICT, false);
            o.cancel(Instant.now());
            return false;
        }
        o.publishedName(name);
        events.finish(o, Telemetry.Terminal.PUBLISHED, result.previous() != null);
        if (result.previous() != null) history.retireCurrent(result.previous());
        return true;
    }
}
