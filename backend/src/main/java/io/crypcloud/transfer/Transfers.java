package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;
import static io.crypcloud.transfer.Original.State.ACTIVE;

import io.crypcloud.library.Library;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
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
    private final Originals originals;
    private final Parts parts;
    private final ObjectStore store;
    private final ContentReader reader;

    Transfers(
            Vaults vaults,
            Library library,
            Originals originals,
            Parts parts,
            ObjectStore store,
            ContentReader reader) {
        this.reader = reader;
        this.vaults = vaults;
        this.library = library;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    record Ticket(UUID id, UUID entryId, int count) {}

    public Ticket begin(Begin request) {
        var v = vaults.lock();
        require(request.mode() == Mode.PLAIN || v.keyCheck() != null);
        var target =
                library.reserve(
                        request.replace(), request.revision(), request.folderId(), request.name());
        var o = Original.start(v.ownerId(), target.id(), request.mode(), Instant.now());
        o.expected = target.revision();
        o.name = request.name();
        o.mime = o.mode == Mode.ENCRYPTED ? "application/octet-stream" : request.mime();
        o.sizeBytes = request.size();
        library.capacity(o.reserved());
        originals.save(o);
        return new Ticket(o.id, o.entryId, o.count());
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        vaults.lock();
        var source = reader.active(sourceId);
        require(source.sourceId == null && count > 1 && count <= 20000);
        var o = Original.start(source.ownerId, source.entryId, source.mode, Instant.now());
        o.sourceId = sourceId;
        o.segmentCount = count;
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
        var o = reader.owned(id);
        require(o.openAt(Instant.now()));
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
        o.renew(Instant.now());
    }

    public void commit(UUID id, String manifest) {
        vaults.lock();
        var o = reader.owned(id);
        if (o.active()) {
            require(o.manifest.equals(manifest));
            return;
        }
        require(o.openAt(Instant.now()));

        require(parts.countByOriginalIdAndOrdinalGreaterThanEqual(id, 0) == o.count());
        if (o.sourceId != null) {
            reader.active(o.sourceId);
            require(originals.findBySourceIdAndState(o.sourceId, ACTIVE).isEmpty());
        } else {
            publishOriginal(o);
        }
        o.activate(manifest);
    }

    private void publishOriginal(Original o) {
        var prior = library.publish(o.entryId, o.expected, o.id, o.name);
        if (prior == null) return;
        reader.owned(prior).retire();
        originals.findBySourceIdAndState(prior, ACTIVE).forEach(Original::retire);
    }

    record Progress(int completed, boolean published) {}

    public Progress progress(UUID id) {
        vaults.lock();
        var version = reader.owned(id);
        require(version.sourceId == null);
        if (version.active()) {
            reader.requireActive(version);
            return new Progress(version.count(), true);
        }
        require(version.openAt(Instant.now()));
        int next = 0;
        for (var part : parts.findByOriginalIdOrderByOrdinal(id)) {
            require(part.ordinal == next);
            next++;
        }
        return new Progress(next, false);
    }

    public void cancel(UUID id) {
        vaults.lock();
        var version = reader.owned(id);
        var now = Instant.now();
        require(version.openAt(now));
        version.cancel(now);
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
