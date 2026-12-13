package io.crypcloud.library.command.trash;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.Revision;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.EntryBatch;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class FileTrash {
    private final Vaults vaults;
    private final Entries entries;
    private final Folders folders;
    private final EntryBatch queries;

    FileTrash(Vaults vaults, Entries entries, Folders folders, EntryBatch queries) {
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.queries = queries;
    }

    public void trashBatch(List<Revision> files, boolean restore) {
        var owner = vaults.lock().ownerId();
        var ids = files.stream().map(Revision::id).distinct().toList();
        if (entries.countByOwnerIdAndIdIn(owner, ids) != ids.size()) throw Failure.missing();
        require(queries.trashBatch(owner, files, restore));
    }

    public void trash(UUID id, long revision, boolean restore) {
        var owner = vaults.lock().ownerId();
        var item = entries.owned(owner, id);
        item.changeTrash(revision, restore);
        if (restore && item.folderId() != null) folders.active(owner, item.folderId());
    }
}
