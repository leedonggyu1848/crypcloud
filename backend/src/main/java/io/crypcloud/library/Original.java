package io.crypcloud.library;

import jakarta.persistence.*;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.*;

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

interface Originals extends JpaRepository<Original, UUID> {
    Optional<Original> findByIdAndOwnerId(UUID id, String ownerId);

    List<Original> findByOwnerIdAndExpiresBefore(String owner, Instant cutoff);

    List<Original> findBySourceIdAndState(UUID source, Original.State state);

    List<Original> findByEntryId(UUID id);
}
