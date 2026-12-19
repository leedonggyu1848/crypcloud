package io.crypcloud.transfer.domain;

import io.crypcloud.vault.Mode;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;

public final class ContentRules {
    private ContentRules() {}

    public static final Duration RETENTION = Duration.ofDays(1);
    public static final int CHUNK = 4 * 1024 * 1024;
    public static final int THUMBNAIL_INDEX = -1;
    public static final int MAX_THUMBNAIL_BYTES = 512 * 1024;
    public static final int MAX_MANIFEST_LENGTH = 512 * 1024;

    public static int count(long bytes) {
        return Math.toIntExact((bytes + CHUNK - 1) / CHUNK);
    }

    public static boolean allowsThumbnail(UUID source, Mode mode, String mime) {
        return source == null
                && mode == Mode.PLAIN
                && (mime.startsWith("image/") || mime.startsWith("video/"));
    }

    public static String digest(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
