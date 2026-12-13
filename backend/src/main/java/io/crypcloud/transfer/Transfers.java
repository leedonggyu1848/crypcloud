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
    @jakarta.persistence.PersistenceContext private jakarta.persistence.EntityManager entities;
    private final Vaults vaults;
    private final Library library;
    private final Originals originals;
    private final Parts parts;
    private final Staging staging;
    private final TransactionTemplate tx;
    private final ContentReader reader;

    Transfers(
            Vaults vaults,
            Library library,
            Originals originals,
            Parts parts,
            Staging staging,
            TransactionTemplate tx,
            ContentReader reader) {
        this.reader = reader;
        this.vaults = vaults;
        this.library = library;
        this.originals = originals;
        this.parts = parts;
        this.staging = staging;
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

    private List<Original> copies(UUID source, Original.State state) {
        return originals.findBySourceIdAndOwnerIdAndState(source, vaults.owner(), state);
    }

    @Transactional(readOnly = true)
    public List<Rendition> renditions(UUID sourceId) {
        require(reader.active(sourceId).sourceId == null);
        return copies(sourceId, ACTIVE).stream()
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
        return copies(sourceId, ACTIVE).stream()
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

    private Original locked(UUID id) {
        return originals.findLockedByIdAndOwnerId(id, vaults.owner()).orElseThrow(Library::missing);
    }

    private boolean attach(Original o, int index, int length, String sha, UUID object) {
        var old = parts.findByOriginalIdAndOrdinal(o.id, index);
        if (old.isPresent()) {
            require(old.get().digest.equals(sha));
            return false;
        }
        if (index == -1) {
            library.capacity(length);
            o.thumbnailBytes = length;
        } else if (o.sourceId != null) {
            library.capacity(length);
            o.sizeBytes += length;
        }
        staging.claim(object);
        var p = new Part();
        p.id = object;
        p.originalId = o.id;
        p.ordinal = index;
        p.digest = sha;
        entities.persist(p);
        return true;
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void upload(UUID id, int index, byte[] data, String sha) {
        var source = reader.owned(id);
        require(source.openAt(Instant.now()));
        require(index >= 0 && index < source.count());
        if (source.sourceId != null) {
            require(data.length > 0 && data.length <= 32 * 1024 * 1024);
        } else {
            long size = Math.min(Original.CHUNK, source.sizeBytes - (long) index * Original.CHUNK);
            require(data.length == size + (source.mode == Mode.ENCRYPTED ? 16 : 0));
        }
        require(Part.digest(data).equals(sha));
        staging.write(
                data,
                object ->
                        Boolean.TRUE.equals(
                                tx.execute(
                                        status -> {
                                            if (source.sourceId != null) vaults.lock();
                                            var o = locked(id);
                                            require(o.openAt(Instant.now()));
                                            if (o.sourceId != null) reader.active(o.sourceId);
                                            o.renew(Instant.now());
                                            return attach(o, index, data.length, sha, object);
                                        })));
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
        var o = locked(id);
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
        if (result.previous() != null) retireCurrent(result.previous());
        return true;
    }

    private void retireCurrent(UUID prior) {
        reader.owned(prior).retire();
        copies(prior, ACTIVE).forEach(Original::retire);
        copies(prior, Original.State.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
    }

    record Version(UUID id, long size, Mode mode, Instant replaced, Instant expires) {}

    @Transactional(readOnly = true)
    public java.util.List<Version> versions(UUID entry) {
        library.current(entry);
        return originals.history(entry, vaults.owner(), Instant.now()).stream()
                .map(
                        o ->
                                new Version(
                                        o.id(),
                                        o.sizeBytes(),
                                        o.mode(),
                                        Original.replaced(o.expires()),
                                        o.expires()))
                .toList();
    }

    public void restoreVersion(UUID entry, long revision, UUID version) {
        vaults.lock();
        var current = reader.active(library.current(entry));
        var selected = locked(version);
        require(entry.equals(selected.entryId) && selected.restorable(Instant.now()));
        library.restoreVersion(
                entry, revision, version, current.mode == selected.mode ? null : selected.name);
        retireCurrent(current.id);
        // Unfinished playback uploads from the prior activation must never resume.
        copies(version, Original.State.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
        selected.activate(selected.manifest);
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
        var version = locked(id);
        var now = Instant.now();
        // Replacement may already have expired this unfinished copy.
        if (version.sourceId != null && version.manifest == null && !version.openAt(now)) return;
        require(version.openAt(now));
        version.cancel(now);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void thumbnail(UUID id, byte[] data, String sha) {
        var o = reader.active(id);
        require(o.allowsThumbnail() && data.length > 12 && data.length <= 524288);
        var header = java.nio.ByteBuffer.wrap(data);
        require(header.getInt(0) == 0x52494646 && header.getInt(8) == 0x57454250); // RIFF ... WEBP
        require(Part.digest(data).equals(sha));
        staging.write(
                data,
                object ->
                        Boolean.TRUE.equals(
                                tx.execute(
                                        status -> {
                                            vaults.lock();
                                            return attach(
                                                    reader.active(id),
                                                    -1,
                                                    data.length,
                                                    sha,
                                                    object);
                                        })));
    }
}
