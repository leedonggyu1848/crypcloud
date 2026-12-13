package io.crypcloud.library.query.folder;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.vault.CurrentOwner;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true)
public class Directories {
    private final FolderViews records;

    Directories(FolderViews records) {
        this.records = records;
    }

    public void requireActive(UUID id) {
        if (!records.active(CurrentOwner.id(), id)) throw Failure.missing();
    }

    public List<Directory> list() {
        return records.directories(CurrentOwner.id());
    }
}
