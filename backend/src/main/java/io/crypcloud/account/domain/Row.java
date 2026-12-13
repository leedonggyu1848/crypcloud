package io.crypcloud.account.domain;

import io.crypcloud.account.AccountStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.UUID;

public record Row(
        UUID id,
        String loginId,
        @Schema(implementation = String.class) AccountStatus status,
        OffsetDateTime createdAt,
        OffsetDateTime lastLoginAt,
        long revision,
        long used,
        long capacity,
        Long quota,
        long uploads) {}
