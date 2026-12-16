package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.observability.Context;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.domain.Part;
import io.crypcloud.transfer.persistence.Parts;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.StorageBytes;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
@Transactional
@UserAccess
class PartWriter {

    private final LibraryEvents events;
    private final Vaults vaults;
    private final Staging staging;
    private final Parts parts;
    private final OriginalAccess reader;
    private final TransactionTemplate tx;

    PartWriter(
            LibraryEvents events,
            Vaults vaults,
            Staging staging,
            Parts parts,
            OriginalAccess reader,
            TransactionTemplate tx) {

        this.events = events;
        this.vaults = vaults;
        this.staging = staging;
        this.parts = parts;
        this.reader = reader;
        this.tx = tx;
    }

    private boolean attach(Original o, int index, int length, String sha, UUID object) {
        var old = parts.findByOriginalIdAndOrdinal(o.id(), index);
        if (old.isPresent()) {
            require(old.get().digest().equals(sha));
            return false;
        }
        if (index == -1) {
            vaults.reserve(new StorageBytes(length));
            o.attachThumbnail(length);
            events.collect(
                    LibraryEvent.file(
                            o.ownerId(), LibraryEvent.Kind.THUMBNAIL_ATTACHED, o.entryId()));
        } else if (o.sourceId() != null) {
            vaults.reserve(new StorageBytes(length));
            o.addSegment(length);
        }
        staging.claim(object);
        parts.insert(new Part(object, o.id(), index, sha));
        return true;
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void upload(UUID id, int index, byte[] data, String sha) {
        var source = reader.owned(id);
        Context.operation(source.operationId());
        require(source.openAt(Instant.now()));
        require(index >= 0 && index < source.count());
        if (source.sourceId() != null) {
            require(data.length > 0 && data.length <= PlaybackLimits.MAX_PART_BYTES);
        } else {
            long size =
                    Math.min(
                            ContentRules.CHUNK,
                            source.sizeBytes() - (long) index * ContentRules.CHUNK);
            require(data.length == size + (source.mode() == Mode.ENCRYPTED ? 16 : 0));
        }
        require(ContentRules.digest(data).equals(sha));
        staging.write(
                data,
                object ->
                        Boolean.TRUE.equals(
                                tx.execute(
                                        status -> {
                                            if (source.sourceId() != null) vaults.lock();
                                            var o = reader.locked(id);
                                            require(o.openAt(Instant.now()));
                                            if (o.sourceId() != null) reader.active(o.sourceId());
                                            o.renew(Instant.now());
                                            return attach(o, index, data.length, sha, object);
                                        })));
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public void thumbnail(UUID id, byte[] data, String sha) {
        var o = reader.active(id);
        require(
                o.allowsThumbnail()
                        && data.length > 12
                        && data.length <= ContentRules.MAX_THUMBNAIL_BYTES);
        var header = java.nio.ByteBuffer.wrap(data);
        require(header.getInt(0) == 0x52494646 && header.getInt(8) == 0x57454250); // RIFF ... WEBP
        require(ContentRules.digest(data).equals(sha));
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
