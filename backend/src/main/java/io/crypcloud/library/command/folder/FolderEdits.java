package io.crypcloud.library.command.folder;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.domain.DirectoryChange;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class FolderEdits {
    private final Vaults vaults;
    private final Folders folders;

    FolderEdits(Vaults vaults, Folders folders) {
        this.vaults = vaults;
        this.folders = folders;
    }

    public Directory saveFolder(UUID id, UUID parent, String raw, long revision) {
        return saveFolder(id, new DirectoryChange(parent, raw, revision, null, null));
    }

    public Directory saveFolder(UUID id, DirectoryChange change) {
        var v = vaults.lock();
        var parent = change.parentId();
        for (var ancestor = parent;
                ancestor != null;
                ancestor = folders.active(v.ownerId(), ancestor).parentId())
            require(!ancestor.equals(id));
        var f = id == null ? Folder.create(v.ownerId()) : folders.active(v.ownerId(), id);
        require(f.revision() == change.revision());
        change.apply(f, folders.siblings(v.ownerId(), parent, id), v.keyCheck() != null);
        f.move(parent);
        return folders.saveAndFlush(f).directory();
    }
}
