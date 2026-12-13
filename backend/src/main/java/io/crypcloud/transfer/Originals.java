package io.crypcloud.transfer;

import io.crypcloud.library.OriginalState;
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

    List<Original> findBySourceIdAndOwnerIdAndState(UUID source, String owner, OriginalState state);

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<Original> findLockedByEntryIdAndOwnerId(UUID id, String owner);

    record History(UUID id, long sizeBytes, io.crypcloud.vault.Mode mode, Instant expires) {}

    List<History> findByEntryIdAndOwnerIdAndSourceIdIsNullAndStateAndExpiresAfterOrderByExpiresDesc(
            UUID entry, String owner, OriginalState state, Instant now);

    default List<History> history(UUID entry, String owner, Instant now) {
        return findByEntryIdAndOwnerIdAndSourceIdIsNullAndStateAndExpiresAfterOrderByExpiresDesc(
                entry, owner, OriginalState.RETIRED, now);
    }

    List<Original> findByEntryId(UUID id);
}
