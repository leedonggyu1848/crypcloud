package io.crypcloud.library;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Entries extends JpaRepository<Entry, UUID> {
    Optional<Entry> findByIdAndOwnerId(UUID id, String ownerId);

    List<Entry> findByFolderId(UUID folderId);

    List<Entry> findByOwnerIdAndTrashedBefore(String owner, Instant cutoff);
}
