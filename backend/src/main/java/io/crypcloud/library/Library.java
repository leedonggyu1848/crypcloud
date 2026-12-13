package io.crypcloud.library;

import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Transactional
@PreAuthorize("hasRole('USER')")
public class Library {
    private final Vaults vaults;
    private final Folders folders;
    private final Entries entries;
    private final LibraryQueries queries;
    private final io.crypcloud.account.Activity activity;
    private final long limit;

    Library(
            Vaults vaults,
            Folders folders,
            Entries entries,
            LibraryQueries queries,
            io.crypcloud.account.Activity activity,
            @Value("${cloud.limit}") long limit) {
        this.vaults = vaults;
        this.folders = folders;
        this.entries = entries;
        this.queries = queries;
        this.activity = activity;
        this.limit = limit;
    }

    public record Directory(
            UUID id,
            UUID parentId,
            String name,
            long revision,
            boolean trashed,
            @com.fasterxml.jackson.annotation.JsonInclude(
                            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                    String sealedName) {
        Directory(Folder f) {
            this(f.id, f.parentId, f.name, f.revision, f.trashRoot != null, f.sealedName);
        }
    }

    public record Item(
            UUID id,
            UUID folderId,
            String name,
            UUID version,
            long revision,
            Mode mode,
            long size,
            String mime,
            boolean thumbnail,
            OffsetDateTime modified,
            OffsetDateTime trashed,
            UUID playback,
            @com.fasterxml.jackson.annotation.JsonInclude(
                            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_DEFAULT)
                    boolean hasRenditions,
            boolean favorite,
            UUID metadataId,
            long metadataRevision) {}

    public record Snapshot(
            UUID vaultId,
            String keyCheck,
            long used,
            long limit,
            List<Directory> folders,
            List<Item> files) {
        public Snapshot {
            folders = List.copyOf(folders);
            files = List.copyOf(files);
        }
    }

    public Snapshot browse() {
        return browse(null, null, null, null);
    }

    @Transactional(readOnly = true)
    public List<Directory> directories() {
        return folders.findByOwnerId(vaults.owner()).stream()
                .filter(f -> f.trashRoot == null || f.id.equals(f.trashRoot))
                .map(Directory::new)
                .toList();
    }

    public Snapshot browse(UUID folder, Boolean trash, OffsetDateTime before, UUID after) {
        if (folder != null) folders.active(vaults.owner(), folder);
        require((before == null) == (after == null));
        var v = vaults.snapshot();
        return new Snapshot(
                v.vaultId(),
                v.keyCheck(),
                queries.used(v.ownerId()),
                queries.quota(v.ownerId(), limit),
                trash == null && after == null ? directories() : List.of(),
                queries.browse(v.ownerId(), folder, trash, before, after));
    }

    public static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    public static void require(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT);
    }

    public record Target(UUID id, long revision) {}

    @Transactional(propagation = Propagation.MANDATORY)
    public Target reserve(UUID replace, long revision, UUID folderId, String name) {
        if (replace != null) {
            var current = entries.editable(vaults.owner(), replace, revision);
            return new Target(current.id, current.revision);
        }
        if (folderId != null) folders.active(vaults.owner(), folderId);
        var draft = new Entry();
        draft.id = UUID.randomUUID();
        draft.ownerId = vaults.owner();
        draft.name = name;
        draft.folderId = folderId;
        draft.modified = Instant.now();
        entries.save(draft);
        return new Target(draft.id, draft.revision);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Publication publish(UUID entryId, long expected, UUID version, Mode mode, String name) {
        var item = entries.owned(vaults.owner(), entryId);
        if (item.trashed != null || item.revision != expected) return new Publication(false, null);
        var previous = item.currentId;
        if (previous == null || queries.mode(item) != mode) item.display(name);
        item.currentId = version;
        item.modified = Instant.now();
        activity.record(vaults.owner(), 1, 0);
        return new Publication(true, previous);
    }

    public record Publication(boolean applied, UUID previous) {}

    @Transactional(readOnly = true)
    public void requireCurrent(UUID entryId, UUID version) {
        var item = entries.owned(vaults.owner(), entryId);
        if (item.trashed != null || !version.equals(item.currentId)) throw missing();
    }

    public void capacity(long bytes) {
        require(bytes >= 0);
        queries.reserve(vaults.owner(), bytes, limit);
    }

    public UUID current(UUID id) {
        var item = entries.owned(vaults.owner(), id);
        if (item.trashed != null || item.currentId == null) throw missing();
        return item.currentId;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void restoreVersion(UUID id, long revision, UUID version, String replacementName) {
        var item = entries.editable(vaults.owner(), id, revision);
        item.currentId = version;
        if (replacementName != null) item.display(replacementName);
        item.modified = Instant.now();
    }

    public record Revision(UUID id, long revision) {}
}
