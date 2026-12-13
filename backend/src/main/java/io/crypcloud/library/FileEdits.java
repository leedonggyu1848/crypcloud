package io.crypcloud.library;

import static io.crypcloud.library.Library.require;

import io.crypcloud.library.Library.Revision;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
public class FileEdits {
    private final Vaults vaults;
    private final Entries entries;
    private final Folders folders;
    private final LibraryQueries queries;

    FileEdits(Vaults vaults, Entries entries, Folders folders, LibraryQueries queries) {
        this.vaults = vaults;
        this.entries = entries;
        this.folders = folders;
        this.queries = queries;
    }

    public void change(
            UUID id,
            long revision,
            UUID folderId,
            String name,
            UUID metadataId,
            long metadataRevision) {
        var owner = vaults.lock().ownerId();
        var item = entries.editable(owner, id, revision);
        if (folderId != null) folders.active(owner, folderId);
        require(
                item.metadataRevision == metadataRevision
                        && java.util.Objects.equals(item.metadataId, metadataId));
        item.folderId = folderId;
        if (!item.name.equals(name)) {
            if (queries.mode(item) == Mode.ENCRYPTED) require(DisplayName.valid(name, "d1."));
            item.display(name);
        }
        item.modified = Instant.now();
    }

    public List<UUID> moveFiles(UUID folderId, List<Revision> files) {
        var owner = vaults.lock().ownerId();
        require(files.stream().allMatch(f -> f != null && f.id() != null));
        var ids = files.stream().map(Revision::id).distinct().toList();
        require(ids.size() == files.size());
        if (folderId != null) folders.active(owner, folderId);
        // Under the vault lock, skip only exact live revisions already at this destination.
        var unchanged =
                Set.copyOf(
                        entries
                                .findByOwnerIdAndFolderIdAndIdInAndCurrentIdIsNotNullAndTrashedIsNull(
                                        owner, folderId, ids));
        var pending = files.stream().filter(file -> !unchanged.contains(file)).toList();
        return pending.isEmpty() ? List.of() : queries.move(owner, folderId, pending);
    }

    public void favorite(UUID id, long revision, boolean enabled) {
        var owner = vaults.lock().ownerId();
        var item = entries.editable(owner, id, revision);
        item.favorite = enabled;
    }
}
