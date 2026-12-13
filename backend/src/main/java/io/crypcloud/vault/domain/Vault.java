package io.crypcloud.vault.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import java.util.UUID;

@Entity
public class Vault {
    @Id private String ownerId;
    private UUID vaultId = UUID.randomUUID();
    private String keyCheck;

    public String ownerId() {
        return ownerId;
    }

    public UUID vaultId() {
        return vaultId;
    }

    public String keyCheck() {
        return keyCheck;
    }

    public void registerKey(String check) {
        io.crypcloud.domain.Failure.require(keyCheck == null);
        keyCheck = check;
    }
}
