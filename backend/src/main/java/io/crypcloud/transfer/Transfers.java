package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;
import static io.crypcloud.transfer.Original.State.ACTIVE;

import io.crypcloud.library.DisplayName;
import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
class Transfers {
    private final Vaults vaults;
    private final Library library;
    private final Originals originals;
    private final Parts parts;
    private final TransactionTemplate tx;
    private final ContentReader reader;

    private final VersionHistory history;

    Transfers(
            VersionHistory history,
            Vaults vaults,
            Library library,
            Originals originals,
            Parts parts,
            TransactionTemplate tx,
            ContentReader reader) {
        this.history = history;
        this.reader = reader;
        this.vaults = vaults;
        this.library = library;
        this.originals = originals;
        this.parts = parts;
        this.tx = tx;
    }

    record Ticket(UUID id, UUID entryId, int count) {}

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
        library.capacity(o.reserved());
        originals.save(o);
        return new Ticket(o.id, o.entryId, o.count());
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

    private boolean hasCopy(UUID sourceId, Integer height) {
        return reader.copies(sourceId, ACTIVE).stream()
                .anyMatch(copy -> Objects.equals(copy.playbackHeight, height));
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        return beginPlayback(sourceId, count, null);
    }

    public Ticket beginPlayback(UUID sourceId, int count, Integer height) {
        require(height == null || List.of(360, 720, 1080).contains(height));
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId == null && count > 1 && count <= 20000);
        require(!hasCopy(sourceId, height));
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

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void commit(UUID id, String manifest) {
        commit(id, manifest, null);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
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
            if (hasCopy(o.sourceId, o.playbackHeight)) {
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
