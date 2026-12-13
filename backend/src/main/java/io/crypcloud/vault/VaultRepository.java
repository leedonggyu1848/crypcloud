package io.crypcloud.vault;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

interface VaultRepository extends JpaRepository<Vault, String> {
    record Owner(String ownerId) {}

    List<Owner> findAllBy();

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Vault> findByOwnerId(String ownerId);
}
