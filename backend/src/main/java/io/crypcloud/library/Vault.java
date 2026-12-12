package io.crypcloud.library;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import java.util.UUID;

@Entity
class Vault {
    @Id String ownerId;
    UUID vaultId = UUID.randomUUID();
    String keyCheck;
}
