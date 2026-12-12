package io.crypcloud.library;

import jakarta.persistence.*;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.*;

@Entity
class Folder {
    @Id UUID id;
    String ownerId;
    UUID parentId;
    String name;
    UUID trashRoot;
    java.time.Instant trashed;
    @Version long revision;
}

interface Folders extends JpaRepository<Folder, UUID> {
    Optional<Folder> findByIdAndOwnerId(UUID id, String ownerId);

    List<Folder> findByOwnerIdAndTrashRoot(String owner, UUID root);

    List<Folder> findByOwnerIdAndTrashedBefore(String owner, java.time.Instant cutoff);

    List<Folder> findByOwnerId(String ownerId);

    List<Folder> findByOwnerIdAndParentId(String ownerId, UUID parentId);
}
