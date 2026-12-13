package io.crypcloud.library;

import static io.crypcloud.library.Library.require;

import io.crypcloud.library.Library.Directory;
import io.crypcloud.vault.Vaults;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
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
                ancestor = folders.active(v.ownerId(), ancestor).parentId)
            require(!ancestor.equals(id));
        var f = id == null ? new Folder() : folders.active(v.ownerId(), id);
        require(f.revision == change.revision());
        if (id == null) f.id = UUID.randomUUID();
        f.ownerId = v.ownerId();
        change.apply(f, folders.siblings(v.ownerId(), parent, id), v.keyCheck() != null);
        f.parentId = parent;
        return new Directory(folders.saveAndFlush(f));
    }
}
