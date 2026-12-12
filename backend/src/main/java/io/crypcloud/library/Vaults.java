package io.crypcloud.library;

import jakarta.persistence.LockModeType;

import org.springframework.data.jpa.repository.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

import java.util.Optional;

interface VaultRepository extends JpaRepository<Vault, String> {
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
                            var v = new Vault();
                            v.ownerId = owner;
                            return vaults.saveAndFlush(v);
                        });
    }
}
