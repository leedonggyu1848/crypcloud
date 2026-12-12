package io.crypcloud.library;

import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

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
