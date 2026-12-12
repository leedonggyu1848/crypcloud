package io.crypcloud.library;

import io.crypcloud.storage.ObjectStore;
import java.security.*;
import java.time.*;
import java.util.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.*;
import static io.crypcloud.library.Library.*;
import static io.crypcloud.library.Original.State.*;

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

    Transfers(Vaults vaults, Library library, Entries entries, Originals originals, Parts parts, ObjectStore store) {
        this.vaults = vaults;
        this.library = library;
        this.entries = entries;
        this.originals = originals;
        this.parts = parts;
        this.store = store;
    }

    record Ticket(UUID id, UUID entryId, int count) {}
    record Description(String manifest, List<String> digests) {}

    public Ticket begin(TransferController.Begin request) {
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
        return new Ticket(o.id,e.id,o.count());
    }

    public Ticket beginPlayback(UUID sourceId, int count) {
        vaults.lock();
        var source = active(sourceId);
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
        return new Ticket(o.id,o.entryId,count);
    }

    public void removePlayback(UUID id) {
        vaults.lock();
        var o = active(id);
        require(o.sourceId != null);
        retire(o);
    }

    private void retire(Original o) {
        o.state = RETIRED;
        o.expires = Instant.now().plus(Duration.ofDays(1));
    }

    private Original owned(UUID id) {
        return originals.findByIdAndOwnerId(id,vaults.owner()).orElseThrow(Library::missing);
    }

    private Original active(UUID id) {
        var o = owned(id);
        var e = library.entry(o.entryId);
        if (o.state != ACTIVE || e.trashed != null || !Objects.equals(o.sourceId == null ? id : o.sourceId,e.currentId)) throw missing();
        return o;
    }

    private Original open(UUID id) {
        var o = owned(id);
        require(o.state == OPEN && Instant.now().isBefore(o.expires));
        return o;
    }

    static String digest(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private void save(Original o, int index, byte[] data, String sha) {
        require(digest(data).equals(sha));
        var old = parts.findByOriginalIdAndOrdinal(o.id,index);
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
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) store.delete(p.id);
            }
        });
        store.put(p.id,data);
    }

    public void upload(UUID id, int index, byte[] data, String sha) {
        vaults.lock();
        var o = open(id);
        require(index >= 0 && index < o.count());
        if (o.sourceId != null) {
            active(o.sourceId);
            require(data.length > 0 && data.length <= 32 * 1024 * 1024);
            if (parts.findByOriginalIdAndOrdinal(id,index).isEmpty()) {
                library.capacity(data.length);
                o.sizeBytes += data.length;
            }
        } else {
        long size = Math.min(Original.CHUNK,o.sizeBytes - (long) index * Original.CHUNK);
        require(data.length == size + (o.mode == Mode.ENCRYPTED ? 16 : 0));
        }
        save(o,index,data,sha);
        o.expires = Instant.now().plus(Duration.ofDays(1));
    }

    public void commit(UUID id, String manifest) {
        vaults.lock();
        var o = owned(id);
        if (o.state == ACTIVE) {
            require(o.manifest.equals(manifest));
            return;
        }
        open(id);
        var e = library.entry(o.entryId);

        require(parts.countByOriginalIdAndOrdinalGreaterThanEqual(id,0) == o.count());
        if (o.sourceId != null) {
            active(o.sourceId);
            require(originals.findBySourceIdAndState(o.sourceId,ACTIVE).isEmpty());
            o.manifest = manifest;
            o.state = ACTIVE;
            o.expires = null;
            return;
        }
        require(e.trashed == null && e.revision == o.expected);
        if (e.currentId != null) {
            var previous = owned(e.currentId);
            retire(previous);
            originals.findBySourceIdAndState(previous.id,ACTIVE).forEach(this::retire);
        }
        o.manifest = manifest;
        o.state = ACTIVE;
        o.expires = null;
        e.currentId = id;
        e.name = o.name;
        e.modified = Instant.now();
    }

    public void cancel(UUID id) {
        vaults.lock();
        open(id).expires = Instant.now();
    }

    public Description describe(UUID id) {
        var o = active(id);
        return new Description(o.manifest, parts.findByOriginalIdOrderByOrdinal(id).stream()
                .filter(p -> p.ordinal >= 0).map(p -> p.digest).toList());
    }

    private boolean eligible(Original o) {
        return o.sourceId == null && o.mode == Mode.PLAIN && (o.mime.startsWith("image/") || o.mime.startsWith("video/"));
    }

    public void thumbnail(UUID id, byte[] data, String sha) {
        vaults.lock();
        var o = active(id);
        require(eligible(o) && data.length > 12 && data.length <= 524288);
        require(data[0]=='R' && data[1]=='I' && data[2]=='F' && data[3]=='F'
                && data[8]=='W' && data[9]=='E' && data[10]=='B' && data[11]=='P');
        if (o.thumbnailBytes == 0) library.capacity(data.length);
        save(o,-1,data,sha);
        o.thumbnailBytes = data.length;
    }

    public byte[] read(UUID id, int index) {
        var o = active(id);
        if (index < 0 && (index != -1 || !eligible(o))) throw missing();
        var p = parts.findByOriginalIdAndOrdinal(id,index).orElseThrow(Library::missing);
        var bytes = store.get(p.id);
        require(digest(bytes).equals(p.digest));
        return bytes;
    }
}
