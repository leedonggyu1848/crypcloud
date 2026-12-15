package io.crypcloud.vault;

import io.crypcloud.domain.Failure;

public final class ManifestFormat {
    private static final int SALT_BYTES = 32;
    private static final int TAG_BYTES = 16;

    public static final String PREFIX = "m2.";
    public static final char SEPARATOR = '.';
    public static final int PLAIN_HEADER_BYTES = 384;
    public static final int SEALED_HEADER_LENGTH =
            base64Length(SALT_BYTES) + 1 + base64Length(PLAIN_HEADER_BYTES + TAG_BYTES);
    public static final int HEADER_START = PREFIX.length();
    public static final int SEPARATOR_INDEX = HEADER_START + SEALED_HEADER_LENGTH;
    public static final int BODY_START = SEPARATOR_INDEX + 1;
    public static final int MIN_LENGTH = BODY_START + 1;
    // SQL SUBSTRING uses 1-based indexing while Java strings use 0-based indexing.
    public static final int SQL_HEADER_START = HEADER_START + 1;

    private ManifestFormat() {}

    public static boolean hasHeader(String manifest) {
        return manifest != null && manifest.startsWith(PREFIX);
    }

    public static boolean valid(String manifest) {
        return hasHeader(manifest)
                && manifest.length() >= MIN_LENGTH
                && manifest.charAt(SEPARATOR_INDEX) == SEPARATOR;
    }

    public static String sealedHeader(String manifest) {
        Failure.require(valid(manifest));
        return manifest.substring(HEADER_START, SEPARATOR_INDEX);
    }

    public static String body(String manifest) {
        Failure.require(valid(manifest));
        return manifest.substring(BODY_START);
    }

    private static int base64Length(int bytes) {
        return ((bytes + 2) / 3) * 4;
    }
}
