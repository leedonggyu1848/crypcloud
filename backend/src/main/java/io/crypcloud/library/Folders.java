package io.crypcloud.library;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Folders extends JpaRepository<Folder, UUID> {
    Optional<Folder> findByIdAndOwnerId(UUID id, String ownerId);

    List<Folder> findByOwnerIdAndTrashRoot(String owner, UUID root);

    List<Folder> findByOwnerIdAndTrashedBefore(String owner, java.time.Instant cutoff);

    List<Folder> findByOwnerId(String ownerId);

    List<Folder> findByOwnerIdAndParentId(String ownerId, UUID parentId);
}
