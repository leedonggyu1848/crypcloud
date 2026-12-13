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

    List<Original> findBySourceIdAndOwnerIdAndState(
            UUID source, String owner, Original.State state);

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    List<Original> findLockedByEntryIdAndOwnerId(UUID id, String owner);

    record History(UUID id, long sizeBytes, io.crypcloud.vault.Mode mode, Instant expires) {}

    @org.springframework.data.jpa.repository.Query(
            """
            select o.id, o.sizeBytes, o.mode, o.expires from Original o
            where o.entryId = :entry and o.ownerId = :owner and o.sourceId is null
            and o.state = RETIRED and o.expires > :now order by o.expires desc
            """)
    List<History> history(UUID entry, String owner, Instant now);

    List<Original> findByEntryId(UUID id);
}
