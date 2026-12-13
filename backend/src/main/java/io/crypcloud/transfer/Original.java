package io.crypcloud.transfer;

import io.crypcloud.library.OriginalState;
import io.crypcloud.vault.Mode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

@Entity
class Original {
    @Id UUID id;
    String ownerId;
    UUID entryId;
    UUID sourceId;
    Integer segmentCount;
    Integer playbackHeight;
    long expected;

    @Enumerated(EnumType.STRING)
    Mode mode;

    long sizeBytes;
    String mime;
    String name;

    @Enumerated(EnumType.STRING)
    private OriginalState state;

    @Column(columnDefinition = "text")
    String manifest;

    private Instant expires;
    int thumbnailBytes;

    private static final Duration UPLOAD_TTL = Duration.ofDays(1);
    private static final Duration RETENTION = Duration.ofDays(1);

    static Original start(String ownerId, UUID entryId, Mode mode, Instant now) {
        var version = new Original();
        version.id = UUID.randomUUID();
        version.ownerId = ownerId;
        version.entryId = entryId;
        version.mode = mode;
        version.state = OriginalState.OPEN;
        version.renew(now);
        return version;
    }

    boolean openAt(Instant now) {
        return state == OriginalState.OPEN && now.isBefore(expires);
    }

    void renew(Instant now) {
        expires = now.plus(UPLOAD_TTL);
    }

    void cancel(Instant now) {
        expires = now;
    }

    boolean active() {
        return state == OriginalState.ACTIVE;
    }

    void activate(String manifest) {
        this.manifest = manifest;
        state = OriginalState.ACTIVE;
        expires = null;
    }

    void retire() {
        retireAt(Instant.now().plus(RETENTION));
    }

    void retireAt(Instant deadline) {
        state = OriginalState.RETIRED;
        expires = deadline;
    }

    boolean restorable(Instant now) {
        return sourceId == null && state == OriginalState.RETIRED && now.isBefore(expires);
    }

    static Instant replaced(Instant deadline) {
        return deadline.minus(RETENTION);
    }

    boolean allowsThumbnail() {
        return sourceId == null
                && mode == Mode.PLAIN
                && (mime.startsWith("image/") || mime.startsWith("video/"));
    }

    static final int CHUNK = 4 * 1024 * 1024;

    int count() {
        return segmentCount != null
                ? segmentCount
                : Math.toIntExact((sizeBytes + CHUNK - 1) / CHUNK);
    }

    long reserved() {
        return sizeBytes
                + (mode == Mode.ENCRYPTED && sourceId == null ? 16L * count() : 0)
                + thumbnailBytes;
    }
}
