package io.crypcloud.vault;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(propagation = Propagation.MANDATORY)
public class Vaults {
    private final VaultRepository vaults;

    private final VaultUsage usage;
    private final long fallback;

    Vaults(VaultRepository vaults, VaultUsage usage, @Value("${cloud.limit}") long fallback) {
        this.usage = usage;
        this.fallback = fallback;
        this.vaults = vaults;
    }

    public record Locked(String ownerId, UUID vaultId, String keyCheck) {}

    @Transactional(readOnly = true)
    public List<String> owners() {
        return vaults.findAllBy().stream().map(VaultRepository.Owner::ownerId).toList();
    }

    @UserAccess
    @Transactional
    public void registerKey(String check) {
        var vault = acquire(owner());
        if (vault.keyCheck != null) throw new Failure(Failure.Reason.CONFLICT);
        vault.keyCheck = check;
    }

    public String owner() {
        return SecurityContextHolder.getContext().getAuthentication().getName();
    }

    public record Capacity(long used, long limit) {}

    public Capacity capacity() {
        return usage.capacity(owner(), fallback);
    }

    public void initialize(String owner) {
        usage.initialize(owner);
    }

    public void reserve(StorageBytes bytes) {
        Failure.require(usage.reserve(owner(), bytes, fallback));
    }

    public void release(String owner, StorageBytes bytes) {
        usage.release(owner, bytes);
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
                            initialize(owner);
                            return vaults.findByOwnerId(owner).orElseThrow();
                        });
    }
}
