package io.crypcloud.library.command.file;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class SetFavorite {
    private final Vaults vaults;
    private final Entries entries;

    SetFavorite(Vaults vaults, Entries entries) {
        this.vaults = vaults;
        this.entries = entries;
    }

    public void execute(UUID id, long revision, boolean enabled) {
        var owner = vaults.lock().ownerId();
        var item = entries.editable(owner, id, revision);
        item.favorite(enabled);
    }
}
