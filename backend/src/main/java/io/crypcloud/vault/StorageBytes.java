package io.crypcloud.vault;

import io.crypcloud.domain.Failure;

public record StorageBytes(long value) {
    public StorageBytes {
        Failure.require(value >= 0);
    }
}
