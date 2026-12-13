package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;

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
@Transactional
@PreAuthorize("hasRole('USER')")
class PartWriter {
    @jakarta.persistence.PersistenceContext private jakarta.persistence.EntityManager entities;
    private final Library library;
    private final Vaults vaults;
    private final Staging staging;
    private final Parts parts;
    private final ContentReader reader;
    private final TransactionTemplate tx;

    PartWriter(
            Library library,
            Vaults vaults,
            Staging staging,
            Parts parts,
            ContentReader reader,
            TransactionTemplate tx) {
        this.library = library;
        this.vaults = vaults;
        this.staging = staging;
        this.parts = parts;
        this.reader = reader;
        this.tx = tx;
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
                                            var o = reader.locked(id);
                                            require(o.openAt(Instant.now()));
                                            if (o.sourceId != null) reader.active(o.sourceId);
                                            o.renew(Instant.now());
                                            return attach(o, index, data.length, sha, object);
                                        })));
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
