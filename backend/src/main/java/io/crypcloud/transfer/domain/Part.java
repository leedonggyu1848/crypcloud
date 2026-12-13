package io.crypcloud.transfer.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import java.util.UUID;

@Entity
public class Part {
    @Id private UUID id;
    private UUID originalId;
    private int ordinal;
    private String digest;

    public UUID id() {
        return id;
    }

    public String digest() {
        return digest;
    }

    protected Part() {}

    public Part(UUID id, UUID originalId, int ordinal, String digest) {
        this.id = id;
        this.originalId = originalId;
        this.ordinal = ordinal;
        this.digest = digest;
    }
}
