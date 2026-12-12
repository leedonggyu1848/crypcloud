package io.crypcloud.library;

import static io.crypcloud.library.Library.require;
import static io.crypcloud.library.Original.State.ACTIVE;
import static io.crypcloud.library.Original.State.OPEN;
import static io.crypcloud.library.Original.State.RETIRED;

import io.crypcloud.storage.ObjectStore;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
class Transfers {
    private final Vaults vaults;
    private final Library library;
    private final Entries entries;
    private final Originals originals;
    private final Parts parts;
    private final ObjectStore store;
    private final ContentReader reader;

    Transfers(
            Vaults vaults,
            Library library,
            Entries entries,
            Originals originals,
            Parts parts,
            ObjectStore store,
            ContentReader reader) {
        this.reader = reader;
        this.vaults = vaults;
        this.library = library;
        this.entries = entries;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    record Ticket(UUID id, UUID entryId, int count) {}

    public Ticket begin(Begin request) {
        var v = vaults.lock();
        require(request.mode() == Mode.PLAIN || v.keyCheck != null);
        Entry e;
        if (request.replace() == null) {
            if (request.folderId() != null) library.folder(request.folderId());
            e = new Entry();
            e.id = UUID.randomUUID();
            e.ownerId = v.ownerId;
            e.name = request.name();
            e.folderId = request.folderId();
            e.modified = Instant.now();
            entries.save(e);
        } else {
            e = library.entry(request.replace());
            require(e.trashed == null && e.currentId != null && e.revision == request.revision());
        }
        var o = new Original();
        o.id = UUID.randomUUID();
        o.ownerId = v.ownerId;
        o.entryId = e.id;
        o.expected = e.revision;
        o.mode = request.mode();
        o.name = request.name();
        o.mime = o.mode == Mode.ENCRYPTED ? "application/octet-stream" : request.mime();
        o.sizeBytes = request.size();
        o.state = OPEN;
        o.expires = Instant.now().plus(Duration.ofDays(1));
        library.capacity(o.reserved());
        originals.save(o);
        return new Ticket(o.id, e.id, o.count());
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId == null && count > 1 && count <= 20000);
        var o = new Original();
        o.id = UUID.randomUUID();
        o.ownerId = source.ownerId;
        o.entryId = source.entryId;
        o.sourceId = sourceId;
        o.segmentCount = count;
        o.mode = source.mode;
        o.name = "playback";
        o.mime = "video/mp4";
        o.state = OPEN;
        o.expires = Instant.now().plus(Duration.ofDays(1));
        originals.save(o);
        return new Ticket(o.id, o.entryId, count);
    }

    public void removePlayback(UUID id) {
        vaults.lock();
        var o = reader.active(id);
        require(o.sourceId != null);
        retire(o);
    }

    private void retire(Original o) {
        o.state = RETIRED;
        o.expires = Instant.now().plus(Duration.ofDays(1));
    }

    private Original open(UUID id) {
        var o = reader.owned(id);
        require(o.state == OPEN && Instant.now().isBefore(o.expires));
        return o;
    }

    private void save(Original o, int index, byte[] data, String sha) {
        require(Part.digest(data).equals(sha));
        var old = parts.findByOriginalIdAndOrdinal(o.id, index);
        if (old.isPresent()) {
            require(old.get().digest.equals(sha));
            return;
        }
        var p = new Part();
        p.id = UUID.randomUUID();
        p.originalId = o.id;
        p.ordinal = index;
        p.digest = sha;
        parts.saveAndFlush(p);
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        if (status == STATUS_ROLLED_BACK) store.delete(p.id);
                    }
                });
        store.put(p.id, data);
    }

    public void upload(UUID id, int index, byte[] data, String sha) {
        vaults.lock();
        var o = open(id);
        require(index >= 0 && index < o.count());
        if (o.sourceId != null) {
            reader.active(o.sourceId);
            require(data.length > 0 && data.length <= 32 * 1024 * 1024);
            if (parts.findByOriginalIdAndOrdinal(id, index).isEmpty()) {
                library.capacity(data.length);
                o.sizeBytes += data.length;
            }
        } else {
            long size = Math.min(Original.CHUNK, o.sizeBytes - (long) index * Original.CHUNK);
            require(data.length == size + (o.mode == Mode.ENCRYPTED ? 16 : 0));
        }
        save(o, index, data, sha);
        o.expires = Instant.now().plus(Duration.ofDays(1));
    }

    public void commit(UUID id, String manifest) {
        vaults.lock();
        var o = reader.owned(id);
        if (o.state == ACTIVE) {
            require(o.manifest.equals(manifest));
            return;
        }
        open(id);
        var e = library.entry(o.entryId);

        require(parts.countByOriginalIdAndOrdinalGreaterThanEqual(id, 0) == o.count());
        if (o.sourceId != null) {
            reader.active(o.sourceId);
            require(originals.findBySourceIdAndState(o.sourceId, ACTIVE).isEmpty());
            o.manifest = manifest;
            o.state = ACTIVE;
            o.expires = null;
            return;
        }
        require(e.trashed == null && e.revision == o.expected);
        if (e.currentId != null) {
            var previous = reader.owned(e.currentId);
            retire(previous);
            originals.findBySourceIdAndState(previous.id, ACTIVE).forEach(this::retire);
        }
        o.manifest = manifest;
        o.state = ACTIVE;
        o.expires = null;
        e.currentId = id;
        e.name = o.name;
        e.modified = Instant.now();
    }

    record Progress(int completed, boolean published) {}

    public Progress progress(UUID id) {
        vaults.lock();
        var version = reader.owned(id);
        require(version.sourceId == null);
        if (version.state == ACTIVE) {
            reader.active(id);
            return new Progress(version.count(), true);
        }
        open(id);
        int next = 0;
        for (var part : parts.findByOriginalIdOrderByOrdinal(id)) {
            require(part.ordinal == next);
            next++;
        }
        return new Progress(next, false);
    }

    public void cancel(UUID id) {
        vaults.lock();
        open(id).expires = Instant.now();
    }

    public void thumbnail(UUID id, byte[] data, String sha) {
        vaults.lock();
        var o = reader.active(id);
        require(o.allowsThumbnail() && data.length > 12 && data.length <= 524288);
        var header = java.nio.ByteBuffer.wrap(data);
        require(header.getInt(0) == 0x52494646 && header.getInt(8) == 0x57454250); // RIFF ... WEBP
        if (o.thumbnailBytes == 0) library.capacity(data.length);
        save(o, -1, data, sha);
        o.thumbnailBytes = data.length;
    }
}
