package io.crypcloud.library.command.publication;

import static io.crypcloud.domain.Failure.missing;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.library.domain.Entry;
import io.crypcloud.library.domain.FileName;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.OriginalMode;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@UserAccess
public class LibraryWrites {
    private final LibraryEvents events;
    private final Vaults vaults;
    private final Folders folders;
    private final Entries entries;
    private final OriginalMode queries;
    private final io.crypcloud.account.command.Activity activity;

    LibraryWrites(
            LibraryEvents events,
            Vaults vaults,
            Folders folders,
            Entries entries,
            OriginalMode queries,
            io.crypcloud.account.command.Activity activity) {
        this.events = events;
        this.vaults = vaults;
        this.folders = folders;
        this.entries = entries;
        this.queries = queries;
        this.activity = activity;
    }

    public record Target(UUID id, long revision) {}

    @Transactional(propagation = Propagation.MANDATORY)
    public Target reserve(UUID replace, long revision, UUID folderId, String name) {
        if (replace != null) {
            var current = entries.editable(vaults.owner(), replace, revision);
            return new Target(current.id(), current.revision());
        }
        if (folderId != null) folders.active(vaults.owner(), folderId);
        var draft = Entry.draft(vaults.owner(), folderId, name);
        entries.save(draft);
        return new Target(draft.id(), draft.revision());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Publication publish(UUID entryId, long expected, UUID version, Mode mode, String name) {
        var item = entries.owned(vaults.owner(), entryId);
        if (item.trashed() != null || item.revision() != expected)
            return new Publication(false, null);
        var previous = item.currentId();
        var replacement =
                previous == null
                                || queries.mode(item.ownerId(), item.id(), item.currentId()) != mode
                        ? new FileName(name)
                        : null;
        item.publish(version, replacement);
        events.collect(LibraryEvent.file(item.ownerId(), LibraryEvent.Kind.PUBLISHED, entryId));
        activity.record(vaults.owner(), 1, 0);
        return new Publication(true, previous);
    }

    public record Publication(boolean applied, UUID previous) {}

    @Transactional(readOnly = true)
    public void requireCurrent(UUID entryId, UUID version) {
        var item = entries.owned(vaults.owner(), entryId);
        if (item.trashed() != null || !version.equals(item.currentId())) throw missing();
    }

    public UUID current(UUID id) {
        var item = entries.owned(vaults.owner(), id);
        if (item.trashed() != null || item.currentId() == null) throw missing();
        return item.currentId();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void restoreVersion(UUID id, long revision, UUID version, String replacementName) {
        var item = entries.editable(vaults.owner(), id, revision);
        item.publish(version, replacementName == null ? null : new FileName(replacementName));
        events.collect(LibraryEvent.file(item.ownerId(), LibraryEvent.Kind.VERSION_RESTORED, id));
    }
}
