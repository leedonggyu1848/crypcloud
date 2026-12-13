package io.crypcloud.library;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Entries extends JpaRepository<Entry, UUID> {
    long countByOwnerIdAndIdIn(String owner, List<UUID> ids);

    List<Library.Revision> findByOwnerIdAndFolderIdAndIdInAndCurrentIdIsNotNullAndTrashedIsNull(
            String owner, UUID folderId, List<UUID> ids);

    Optional<Entry> findByIdAndOwnerId(UUID id, String ownerId);

    // Keep the bind count constant regardless of the number of descendant folders.
    @org.springframework.data.jpa.repository.Query(
            "select e from Entry e where e.ownerId=?1 and e.folderId in "
                    + "(select f.id from Folder f where f.ownerId=?1 and f.trashRoot=?2)")
    List<Entry> findInTrashTree(String owner, UUID root);

    List<Entry> findByFolderId(UUID folderId);

    List<Entry> findByOwnerIdAndTrashedBefore(String owner, Instant cutoff);
}
