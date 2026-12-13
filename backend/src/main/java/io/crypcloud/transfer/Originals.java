package io.crypcloud.transfer;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Originals extends JpaRepository<Original, UUID> {
    Optional<Original> findByIdAndOwnerId(UUID id, String ownerId);

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<Original> findLockedByIdAndOwnerId(UUID id, String owner);

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<Original> findByOwnerIdAndExpiresLessThanEqual(String owner, Instant cutoff);

    List<Original> findBySourceIdAndState(UUID source, Original.State state);

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<Original> findLockedByEntryIdAndOwnerId(UUID id, String owner);

    List<Original> findByEntryIdAndOwnerIdOrderByExpiresDesc(UUID id, String owner);

    List<Original> findByEntryId(UUID id);
}
