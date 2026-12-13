package io.crypcloud.library.command.file;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.vault.CurrentOwner;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class SetFavorite {

    private final Entries entries;

    SetFavorite(Entries entries) {
        this.entries = entries;
    }

    public void execute(UUID id, long revision, boolean enabled) {
        // This operation never touches quota, the folder tree or any other entry.
        var item =
                entries.findLockedByIdAndOwnerId(id, CurrentOwner.id())
                        .orElseThrow(Failure::missing);
        item.checkEditable(revision);
        item.favorite(enabled);
    }
}
