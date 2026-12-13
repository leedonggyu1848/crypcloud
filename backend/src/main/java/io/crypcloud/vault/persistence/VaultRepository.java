package io.crypcloud.vault.persistence;

import io.crypcloud.vault.domain.Vault;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

public interface VaultRepository extends JpaRepository<Vault, String> {
    record Owner(String ownerId) {}

    List<Owner> findAllBy();

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Vault> findByOwnerId(String ownerId);
}
