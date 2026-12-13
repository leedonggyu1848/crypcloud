package io.crypcloud.transfer.persistence;

import io.crypcloud.library.OriginalState;
import io.crypcloud.transfer.domain.Original;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface Originals extends JpaRepository<Original, UUID> {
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
    List<Original> findLockedByOwnerIdAndEntryIdInOrderById(String owner, List<UUID> ids);

    List<Original> findByOwnerIdAndIdIn(String owner, List<UUID> ids);

    List<Original> findByEntryId(UUID id);

    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(
            "update Original o set o.state=?3,o.expires=?4 where o.ownerId=?1 and o.entryId in ?2")
    void retire(String owner, List<UUID> entries, OriginalState state, Instant deadline);
}
