package io.crypcloud.library.domain;

import java.util.UUID;

public record Directory(
        UUID id,
        UUID parentId,
        String name,
        long revision,
        boolean trashed,
        @com.fasterxml.jackson.annotation.JsonInclude(
                        com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                String sealedName) {}
