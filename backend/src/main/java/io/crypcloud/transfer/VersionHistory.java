package io.crypcloud.transfer;

import static io.crypcloud.library.Library.require;
import static io.crypcloud.transfer.Original.State.ACTIVE;

import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
class VersionHistory {
    private final Library library;
    private final Vaults vaults;
    private final Originals originals;
    private final ContentReader reader;

    VersionHistory(Library library, Vaults vaults, Originals originals, ContentReader reader) {
        this.library = library;
        this.vaults = vaults;
        this.originals = originals;
        this.reader = reader;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void retireCurrent(UUID prior) {
        reader.owned(prior).retire();
        reader.copies(prior, ACTIVE).forEach(Original::retire);
        reader.copies(prior, Original.State.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
    }

    record Version(UUID id, long size, Mode mode, Instant replaced, Instant expires) {}

    @Transactional(readOnly = true)
    public List<Version> versions(UUID entry) {
        library.current(entry);
        return originals.history(entry, vaults.owner(), Instant.now()).stream()
                .map(
                        o ->
                                new Version(
                                        o.id(),
                                        o.sizeBytes(),
                                        o.mode(),
                                        Original.replaced(o.expires()),
                                        o.expires()))
                .toList();
    }

    public void restoreVersion(UUID entry, long revision, UUID version) {
        vaults.lock();
        var current = reader.active(library.current(entry));
        var selected = reader.locked(version);
        require(entry.equals(selected.entryId) && selected.restorable(Instant.now()));
        library.restoreVersion(
                entry, revision, version, current.mode == selected.mode ? null : selected.name);
        retireCurrent(current.id);
        // Unfinished playback uploads from the prior activation must never resume.
        reader.copies(version, Original.State.OPEN).forEach(copy -> copy.retireAt(Instant.now()));
        selected.activate(selected.manifest);
    }
}
