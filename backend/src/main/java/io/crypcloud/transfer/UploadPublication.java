package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;

import io.crypcloud.library.DisplayName;
import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@PreAuthorize("hasRole('USER')")
class UploadPublication {
    private final Vaults vaults;
    private final Library library;
    private final Parts parts;
    private final ContentReader reader;
    private final VersionHistory history;
    private final TransactionTemplate tx;

    UploadPublication(
            Vaults vaults,
            Library library,
            Parts parts,
            ContentReader reader,
            VersionHistory history,
            TransactionTemplate tx) {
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
        if (o.active()) {
            require(o.manifest.equals(manifest));
            require(encryptedName == null || encryptedName.equals(o.name));
            return true;
        }
        require(o.openAt(Instant.now()));

        require(parts.countByOriginalIdAndOrdinalGreaterThanEqual(id, 0) == o.count());
        if (o.sourceId != null) {
            reader.active(o.sourceId);
            // The vault lock serializes publication, including competing uploads of one height.
            if (reader.hasCopy(o.sourceId, o.playbackHeight)) {
                o.cancel(Instant.now());
                return false;
            }
        } else if (!publishOriginal(o, encryptedName)) return false;
        o.activate(manifest);
        return true;
    }

    private boolean publishOriginal(Original o, String encryptedName) {
        if (o.mode == Mode.ENCRYPTED && encryptedName != null) {
            require(DisplayName.valid(encryptedName, "u1." + o.id + "."));
        } else {
            // V8 uploads may already have a sealed name from begin.
            require(encryptedName == null && !o.name.isBlank());
        }
        var name = encryptedName == null ? o.name : encryptedName;
        var result = library.publish(o.entryId, o.expected, o.id, o.mode, name);
        if (!result.applied()) {
            o.cancel(Instant.now());
            return false;
        }
        o.name = name;
        if (result.previous() != null) history.retireCurrent(result.previous());
        return true;
    }
}
