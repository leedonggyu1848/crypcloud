package io.crypcloud.library;

import static io.crypcloud.library.Library.require;

import io.crypcloud.library.Library.Revision;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
public class FileTrash {
    private final Vaults vaults;
    private final Entries entries;
    private final Folders folders;
    private final LibraryQueries queries;

    FileTrash(Vaults vaults, Entries entries, Folders folders, LibraryQueries queries) {
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.queries = queries;
    }

    public void trashBatch(List<Revision> files, boolean restore) {
        var owner = vaults.lock().ownerId();
        var ids = files.stream().map(Revision::id).distinct().toList();
        if (entries.countByOwnerIdAndIdIn(owner, ids) != ids.size()) throw Library.missing();
        queries.trashBatch(owner, files, restore);
    }

    public void trash(UUID id, long revision, boolean restore) {
        var owner = vaults.lock().ownerId();
        var item = entries.owned(owner, id);
        require(
                item.revision == revision
                        && item.currentId != null
                        && (item.trashed != null) == restore);
        if (restore && item.folderId != null) folders.active(owner, item.folderId);
        item.trashed = restore ? null : Instant.now();
    }
}
