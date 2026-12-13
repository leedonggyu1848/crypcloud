package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.missing;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.OriginalState;
import io.crypcloud.library.command.publication.LibraryWrites;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.vault.command.Vaults;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true)
class OriginalAccess {
    private final Originals originals;
    private final Vaults vaults;
    private final LibraryWrites library;

    OriginalAccess(Originals originals, Vaults vaults, LibraryWrites library) {
        this.originals = originals;
        this.vaults = vaults;
        this.library = library;
    }

    List<Original> copies(UUID source, OriginalState state) {
        return originals.findBySourceIdAndOwnerIdAndState(source, vaults.owner(), state);
    }

    boolean hasCopy(UUID sourceId, Integer height) {
        return copies(sourceId, OriginalState.ACTIVE).stream()
                .anyMatch(copy -> Objects.equals(copy.playbackHeight(), height));
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    Original locked(UUID id) {
        return originals.findLockedByIdAndOwnerId(id, vaults.owner()).orElseThrow(Failure::missing);
    }

    Original owned(UUID id) {
        return originals.findByIdAndOwnerId(id, vaults.owner()).orElseThrow(Failure::missing);
    }

    Original active(UUID id) {
        var o = owned(id);
        requireActive(o);
        return o;
    }

    void requireActive(Original o) {
        if (!o.active()) throw missing();
        library.requireCurrent(o.entryId(), o.sourceId() == null ? o.id() : o.sourceId());
    }
}
