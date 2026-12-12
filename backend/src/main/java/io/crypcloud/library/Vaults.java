package io.crypcloud.library;

import jakarta.persistence.LockModeType;

import org.springframework.data.jpa.repository.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

import java.util.Optional;
import java.util.UUID;

interface VaultRepository extends JpaRepository<Vault, String> {
    @Modifying
    @Query(
            value = "insert into vault(owner_id,vault_id) values (?1,?2) on conflict do nothing",
            nativeQuery = true)
    void initialize(String ownerId, UUID vaultId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Vault> findByOwnerId(String ownerId);
}

@Service
@Transactional(propagation = Propagation.MANDATORY)
class Vaults {
    private final VaultRepository vaults;

    Vaults(VaultRepository vaults) {
        this.vaults = vaults;
    }

    String owner() {
        return SecurityContextHolder.getContext().getAuthentication().getName();
    }

    Vault lock() {
        return lock(owner());
    }

    Vault lock(String owner) {
        return vaults.findByOwnerId(owner)
                .orElseGet(
                        () -> {
                            vaults.initialize(owner, UUID.randomUUID());
                            return vaults.findByOwnerId(owner).orElseThrow();
                        });
    }
}
