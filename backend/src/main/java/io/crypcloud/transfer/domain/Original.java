package io.crypcloud.transfer.domain;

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
public class Original {
    @Id private UUID id;
    private UUID operationId;

    private String ownerId;
    private UUID entryId;
    private UUID sourceId;
    private Integer segmentCount;
    private Integer playbackHeight;
    private long expected;

    @Enumerated(EnumType.STRING)
    private Mode mode;

    private long sizeBytes;
    private String mime;
    private String name;

    @Enumerated(EnumType.STRING)
    private OriginalState state;

    @Column(columnDefinition = "text")
    private String manifest;

    private Instant expires;
    private int thumbnailBytes;

    private static final Duration UPLOAD_TTL = Duration.ofDays(1);

    public static Original start(String ownerId, UUID entryId, Mode mode, Instant now) {
        var version = new Original();
        version.id = UUID.randomUUID();
        version.operationId = UUID.randomUUID();
        version.ownerId = ownerId;
        version.entryId = entryId;
        version.mode = mode;
        version.state = OriginalState.OPEN;
        version.renew(now);
        return version;
    }

    public boolean openAt(Instant now) {
        return state == OriginalState.OPEN && now.isBefore(expires);
    }

    public void renew(Instant now) {
        expires = now.plus(UPLOAD_TTL);
    }

    public void cancel(Instant now) {
        operationId = null;
        expires = now;
    }

    public boolean active() {
        return state == OriginalState.ACTIVE;
    }

    public void activate(String manifest) {
        operationId = null;
        this.manifest = manifest;
        state = OriginalState.ACTIVE;
        expires = null;
    }

    public void retire() {
        retireAt(Instant.now().plus(ContentRules.RETENTION));
    }

    public void retireAt(Instant deadline) {
        state = OriginalState.RETIRED;
        expires = deadline;
    }

    public boolean restorable(Instant now) {
        return sourceId == null && state == OriginalState.RETIRED && now.isBefore(expires);
    }

    public boolean allowsThumbnail() {
        return ContentRules.allowsThumbnail(sourceId, mode, mime);
    }

    public int count() {
        return segmentCount != null ? segmentCount : ContentRules.count(sizeBytes);
    }

    public long reserved() {
        return sizeBytes
                + (mode == Mode.ENCRYPTED && sourceId == null ? 16L * count() : 0)
                + thumbnailBytes;
    }

    public UUID operationId() {
        return operationId;
    }

    public UUID id() {
        return id;
    }

    public String ownerId() {
        return ownerId;
    }

    public UUID entryId() {
        return entryId;
    }

    public UUID sourceId() {
        return sourceId;
    }

    public Integer playbackHeight() {
        return playbackHeight;
    }

    public long expected() {
        return expected;
    }

    public Mode mode() {
        return mode;
    }

    public long sizeBytes() {
        return sizeBytes;
    }

    public String name() {
        return name;
    }

    public String manifest() {
        return manifest;
    }

    public void prepare(long revision, String display, String contentType, long size) {
        expected = revision;
        name = display;
        mime = mode == Mode.ENCRYPTED ? "application/octet-stream" : contentType;
        sizeBytes = size;
    }

    public Original playback(int count, Integer height, Instant now) {
        var copy = start(ownerId, entryId, mode, now);
        copy.sourceId = id;
        copy.operationId = null;
        copy.segmentCount = count;
        copy.playbackHeight = height;
        copy.name = "playback";
        copy.mime = "video/mp4";
        return copy;
    }

    public void attachThumbnail(int length) {
        thumbnailBytes = length;
    }

    public void addSegment(int length) {
        sizeBytes += length;
    }

    public void publishedName(String value) {
        name = value;
    }
}
