package io.crypcloud.library.persistence;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.domain.Folder;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface Folders extends JpaRepository<Folder, UUID> {
    default Folder active(String owner, UUID id) {
        return findByIdAndOwnerId(id, owner)
                .filter(f -> f.trashRoot() == null)
                .orElseThrow(Failure::missing);
    }

    default List<Folder> siblings(String owner, UUID parent, UUID exclude) {
        return findByOwnerIdAndParentId(owner, parent).stream()
                .filter(f -> f.trashRoot() == null && !f.id().equals(exclude))
                .toList();
    }

    Optional<Folder> findByIdAndOwnerId(UUID id, String ownerId);

    List<Folder> findByOwnerIdAndParentIdIn(String owner, List<UUID> parents);

    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @org.springframework.data.jpa.repository.Query(
            "update Folder f set f.trashRoot=?3,f.trashed=?4,f.revision=f.revision+1 where f.ownerId=?1 and f.id in ?2")
    void mark(String owner, List<UUID> ids, UUID root, java.time.Instant now);

    List<Folder> findByOwnerIdAndTrashedBefore(String owner, java.time.Instant cutoff);

    List<Folder> findByOwnerIdAndTrashRoot(String owner, UUID root);

    List<Folder> findByOwnerIdAndIdIn(String owner, List<UUID> ids);

    List<Folder> findByOwnerIdAndTrashRootIn(String owner, List<UUID> ids);

    List<Folder> findByOwnerId(String ownerId);

    List<Folder> findByOwnerIdAndParentId(String ownerId, UUID parentId);
}
