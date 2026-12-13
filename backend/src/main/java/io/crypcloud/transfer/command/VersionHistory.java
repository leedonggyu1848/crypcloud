package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;
import static io.crypcloud.library.OriginalState.ACTIVE;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.OriginalState;
import io.crypcloud.library.command.publication.LibraryWrites;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.persistence.Originals;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
class VersionHistory {
    private final LibraryWrites library;
    private final Vaults vaults;
    private final Originals originals;
    private final OriginalAccess reader;

    VersionHistory(
            LibraryWrites library, Vaults vaults, Originals originals, OriginalAccess reader) {
        this.library = library;
        this.vaults = vaults;
        this.originals = originals;
        this.reader = reader;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void retireCurrent(UUID prior) {
        reader.owned(prior).retire();
        reader.copies(prior, ACTIVE).forEach(Original::retire);
        reader.copies(prior, OriginalState.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
    }

    public void restoreVersion(UUID entry, long revision, UUID version) {
        vaults.lock();
        var current = reader.active(library.current(entry));
        var selected = reader.locked(version);
        require(entry.equals(selected.entryId()) && selected.restorable(Instant.now()));
        library.restoreVersion(
                entry,
                revision,
                version,
                current.mode() == selected.mode() ? null : selected.name());
        retireCurrent(current.id());
        // Unfinished playback uploads from the prior activation must never resume.
        reader.copies(version, OriginalState.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
        selected.activate(selected.manifest());
    }
}
