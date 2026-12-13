package io.crypcloud.library.command.file;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.Revision;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.EntryBatch;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class MoveFiles {
    private final Vaults vaults;
    private final Entries entries;
    private final Folders folders;
    private final EntryBatch batch;

    MoveFiles(Vaults vaults, Entries entries, Folders folders, EntryBatch batch) {
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.batch = batch;
    }

    public List<UUID> execute(UUID folderId, List<Revision> files) {
        var owner = vaults.lock().ownerId();
        require(files.stream().allMatch(f -> f != null && f.id() != null));
        var ids = files.stream().map(Revision::id).distinct().toList();
        require(ids.size() == files.size());
        if (folderId != null) folders.active(owner, folderId);
        if (files.isEmpty()) return List.of();
        // The common path moves every row. Only reconcile missing RETURNING rows.
        var skipped = Set.copyOf(batch.move(owner, folderId, files));
        if (skipped.isEmpty()) return List.of();
        var unchanged =
                Set.copyOf(
                        entries
                                .findByOwnerIdAndFolderIdAndIdInAndCurrentIdIsNotNullAndTrashedIsNull(
                                        owner, folderId, List.copyOf(skipped)));
        return files.stream()
                .filter(file -> skipped.contains(file.id()) && !unchanged.contains(file))
                .map(Revision::id)
                .toList();
    }
}
