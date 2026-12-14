package io.crypcloud.library;

import java.util.Base64;

public final class DisplayName {
    private DisplayName() {}

    // The server checks framing only. Only the device can authenticate the payload.
    public static boolean valid(String value, String prefix) {
        if (value == null || !value.startsWith(prefix)) return false;
        var fields = value.substring(prefix.length()).split("\\.", -1);
        if (fields.length != 3) return false;
        var decoder = Base64.getDecoder();
        try {
            var length = decoder.decode(fields[2]).length;
            return decoder.decode(fields[0]).length == 32
                    && decoder.decode(fields[1]).length == 12
                    && (prefix.startsWith("u2.") || prefix.startsWith("d2.")
                            ? length == 1040
                            : length > 16);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }
}
