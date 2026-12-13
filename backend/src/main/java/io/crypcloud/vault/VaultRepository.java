package io.crypcloud.vault;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

interface VaultRepository extends JpaRepository<Vault, String> {
    @Query("select v.ownerId from Vault v")
    List<String> ownerIds();

    @Modifying
    @Query(
            value = "insert into vault(owner_id,vault_id) values (?1,?2) on conflict do nothing",
            nativeQuery = true)
    void initialize(String ownerId, UUID vaultId);

    @Modifying
    @Query(
            value = "update vault set used_bytes=used_bytes-?2 where owner_id=?1",
            nativeQuery = true)
    void release(String owner, long bytes);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Vault> findByOwnerId(String ownerId);
}
