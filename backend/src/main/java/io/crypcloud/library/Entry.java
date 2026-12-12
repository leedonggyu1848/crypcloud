package io.crypcloud.library;

import jakarta.persistence.*;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.*;

@Entity
class Entry {
    @Id UUID id;
    String ownerId;
    UUID folderId;
    String name;
    boolean favorite;
    UUID currentId;
    Instant trashed;
    Instant modified;
    @Version long revision;
}

interface Entries extends JpaRepository<Entry, UUID> {
    Optional<Entry> findByIdAndOwnerId(UUID id, String ownerId);

    List<Entry> findByFolderId(UUID folderId);

    List<Entry> findByOwnerIdAndTrashedBefore(String owner, Instant cutoff);
}
