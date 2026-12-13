package io.crypcloud.library;

import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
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
        if (folder != null) folder(folder);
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

    public void registerKey(String check) {
        vaults.registerKey(check);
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
            var current = editableEntry(replace, revision);
            return new Target(current.id, current.revision);
        }
        if (folderId != null) folder(folderId);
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
        var item = entry(entryId);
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
        var item = entry(entryId);
        if (item.trashed != null || !version.equals(item.currentId)) throw missing();
    }

    public void capacity(long bytes) {
        require(bytes >= 0);
        queries.reserve(vaults.owner(), bytes, limit);
    }

    Folder folder(UUID id) {
        return folders.findByIdAndOwnerId(id, vaults.owner())
                .filter(f -> f.trashRoot == null)
                .orElseThrow(Library::missing);
    }

    Entry entry(UUID id) {
        return entries.findByIdAndOwnerId(id, vaults.owner()).orElseThrow(Library::missing);
    }

    private Entry editableEntry(UUID id, long revision) {
        var item = entry(id);
        require(item.currentId != null && item.trashed == null && item.revision == revision);
        return item;
    }

    public Directory saveFolder(UUID id, UUID parent, String raw, long revision) {
        return saveFolder(id, new DirectoryChange(parent, raw, revision, null, null));
    }

    List<Folder> siblings(String owner, UUID parent, UUID exclude) {
        return folders.findByOwnerIdAndParentId(owner, parent).stream()
                .filter(f -> f.trashRoot == null && !f.id.equals(exclude))
                .toList();
    }

    public Directory saveFolder(UUID id, DirectoryChange change) {
        var v = vaults.lock();
        var parent = change.parentId();
        for (var ancestor = parent; ancestor != null; ancestor = folder(ancestor).parentId)
            require(!ancestor.equals(id));
        var f = id == null ? new Folder() : folder(id);
        require(f.revision == change.revision());
        if (id == null) f.id = UUID.randomUUID();
        f.ownerId = v.ownerId();
        change.apply(f, siblings(v.ownerId(), parent, id), v.keyCheck() != null);
        f.parentId = parent;
        return new Directory(folders.saveAndFlush(f));
    }

    public void change(
            UUID id,
            long revision,
            UUID folderId,
            String name,
            UUID metadataId,
            long metadataRevision) {
        vaults.lock();
        var item = editableEntry(id, revision);
        if (folderId != null) folder(folderId);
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

    public UUID current(UUID id) {
        var item = entry(id);
        if (item.trashed != null || item.currentId == null) throw missing();
        return item.currentId;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void restoreVersion(UUID id, long revision, UUID version, String replacementName) {
        var item = editableEntry(id, revision);
        item.currentId = version;
        if (replacementName != null) item.display(replacementName);
        item.modified = Instant.now();
    }

    public List<UUID> moveFiles(UUID folderId, List<Revision> files) {
        var owner = vaults.lock().ownerId();
        require(files.stream().allMatch(f -> f != null && f.id() != null));
        var ids = files.stream().map(Revision::id).distinct().toList();
        require(ids.size() == files.size());
        if (folderId != null) folder(folderId);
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
        vaults.lock();
        var item = editableEntry(id, revision);
        item.favorite = enabled;
    }

    public record Revision(UUID id, long revision) {}

    public void trashBatch(List<Revision> files, boolean restore) {
        var owner = vaults.lock().ownerId();
        var ids = files.stream().map(Revision::id).distinct().toList();
        if (entries.countByOwnerIdAndIdIn(owner, ids) != ids.size()) throw missing();
        queries.trashBatch(owner, files, restore);
    }

    public void trash(UUID id, long revision, boolean restore) {
        vaults.lock();
        var item = entry(id);
        require(
                item.revision == revision
                        && item.currentId != null
                        && (item.trashed != null) == restore);
        if (restore && item.folderId != null) folder(item.folderId);
        item.trashed = restore ? null : Instant.now();
    }
}
