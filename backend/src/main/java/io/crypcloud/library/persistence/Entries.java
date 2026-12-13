package io.crypcloud.library.persistence;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.Revision;
import io.crypcloud.library.domain.Entry;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface Entries extends JpaRepository<Entry, UUID> {
    long countByOwnerIdAndIdIn(String owner, List<UUID> ids);

    List<Revision> findByOwnerIdAndFolderIdAndIdInAndCurrentIdIsNotNullAndTrashedIsNull(
            String owner, UUID folderId, List<UUID> ids);

    default Entry owned(String owner, UUID id) {
        return findByIdAndOwnerId(id, owner).orElseThrow(Failure::missing);
    }

    default Entry editable(String owner, UUID id, long revision) {
        var item = owned(owner, id);
        item.checkEditable(revision);
        return item;
    }

    @org.springframework.data.jpa.repository.Lock(
            jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    Optional<Entry> findLockedByIdAndOwnerId(UUID id, String ownerId);

    Optional<Entry> findByIdAndOwnerId(UUID id, String ownerId);

    // Keep the bind count constant regardless of the number of descendant folders.
    @org.springframework.data.jpa.repository.Query(
            "select e from Entry e where e.ownerId=?1 and e.folderId in "
                    + "(select f.id from Folder f where f.ownerId=?1 and f.trashRoot in ?2)")
    List<Entry> findInTrashTree(String owner, List<UUID> roots);

    List<Entry> findByOwnerIdAndIdIn(String owner, List<UUID> ids);

    List<Entry> findByFolderId(UUID folderId);

    List<Entry> findByOwnerIdAndTrashedBefore(String owner, Instant cutoff);
}
