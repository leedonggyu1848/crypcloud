package io.crypcloud.library.domain;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.DisplayName;
import io.crypcloud.vault.Mode;

public record FileName(String value) {
    public FileName {
        Failure.require(value != null && !value.isBlank() && value.length() <= 2048);
    }

    public static FileName renamed(String value, Mode mode) {
        if (mode == Mode.ENCRYPTED)
            Failure.require(DisplayName.valid(value, "d1.") || DisplayName.valid(value, "d2."));
        return new FileName(value);
    }
}
