package io.crypcloud.transfer;

import io.crypcloud.vault.Mode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import java.time.Instant;
import java.util.UUID;

@Entity
class Original {
    enum State {
        OPEN,
        ACTIVE,
        RETIRED
    }

    @Id UUID id;
    String ownerId;
    UUID entryId;
    UUID sourceId;
    Integer segmentCount;
    long expected;

    @Enumerated(EnumType.STRING)
    Mode mode;

    long sizeBytes;
    String mime;
    String name;

    @Enumerated(EnumType.STRING)
    State state;

    @Column(columnDefinition = "text")
    String manifest;

    Instant expires;
    int thumbnailBytes;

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
        return sizeBytes + (mode == Mode.ENCRYPTED ? 16L * count() : 0) + thumbnailBytes;
    }
}
