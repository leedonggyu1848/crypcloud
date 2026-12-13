package io.crypcloud.library;

import io.crypcloud.domain.Failure;
import io.crypcloud.vault.Mode;

record FileName(String value) {
    FileName {
        Failure.require(value != null && !value.isBlank() && value.length() <= 2048);
    }

    static FileName renamed(String value, Mode mode) {
        if (mode == Mode.ENCRYPTED) Failure.require(DisplayName.valid(value, "d1."));
        return new FileName(value);
    }
}
