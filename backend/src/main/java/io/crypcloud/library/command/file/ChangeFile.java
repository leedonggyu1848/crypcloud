package io.crypcloud.library.command.file;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.domain.FileName;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.OriginalMode;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class ChangeFile {
    private final Vaults vaults;
    private final Entries entries;
    private final Folders folders;
    private final OriginalMode queries;

    ChangeFile(Vaults vaults, Entries entries, Folders folders, OriginalMode queries) {

        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.queries = queries;
    }

    public void execute(
            UUID id,
            long revision,
            UUID folderId,
            String name,
            UUID metadataId,
            long metadataRevision) {
        var owner = vaults.lock().ownerId();
        var item = entries.editable(owner, id, revision);
        if (folderId != null) folders.active(owner, folderId);
        item.verifyMetadata(metadataId, metadataRevision);
        var replacement =
                item.name().equals(name)
                        ? null
                        : FileName.renamed(
                                name, queries.mode(item.ownerId(), item.id(), item.currentId()));
        item.edit(folderId, replacement);
    }
}
