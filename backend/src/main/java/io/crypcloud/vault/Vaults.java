package io.crypcloud.vault;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Transactional(propagation = Propagation.MANDATORY)
public class Vaults {
    private final VaultRepository vaults;

    Vaults(VaultRepository vaults) {
        this.vaults = vaults;
    }

    public record Locked(String ownerId, UUID vaultId, String keyCheck) {}

    @Transactional(readOnly = true)
    public List<String> owners() {
        return vaults.ownerIds();
    }

    @PreAuthorize("hasRole('USER')")
    @Transactional
    public void registerKey(String check) {
        var vault = acquire(owner());
        if (vault.keyCheck != null) throw new ResponseStatusException(HttpStatus.CONFLICT);
        vault.keyCheck = check;
    }

    public String owner() {
        return SecurityContextHolder.getContext().getAuthentication().getName();
    }

    public void release(String owner, long bytes) {
        vaults.release(owner, bytes);
    }

    public Locked snapshot() {
        String id = owner();
        return vaults.findById(id)
                .map(v -> new Locked(v.ownerId, v.vaultId, v.keyCheck))
                .orElseGet(this::lock);
    }

    public Locked lock() {
        return lock(owner());
    }

    public Locked lock(String owner) {
        var vault = acquire(owner);
        return new Locked(vault.ownerId, vault.vaultId, vault.keyCheck);
    }

    private Vault acquire(String owner) {
        return vaults.findByOwnerId(owner)
                .orElseGet(
                        () -> {
                            vaults.initialize(owner, UUID.randomUUID());
                            return vaults.findByOwnerId(owner).orElseThrow();
                        });
    }
}
