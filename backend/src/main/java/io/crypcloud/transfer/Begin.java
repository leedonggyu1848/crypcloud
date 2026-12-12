package io.crypcloud.transfer;

import io.crypcloud.vault.Mode;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;

record Begin(
        UUID folderId,
        UUID replace,
        long revision,
        @NotNull Mode mode,
        @NotBlank @Size(max = 2048) String name,
        @NotBlank @Size(max = 150) String mime,
        @NotNull @Min(0) @Max(1099511627776L) Long size) {}
