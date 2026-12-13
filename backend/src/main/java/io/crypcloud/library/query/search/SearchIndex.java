package io.crypcloud.library.query.search;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.library.query.file.LibraryQueries;
import io.crypcloud.library.query.folder.FolderViews;
import io.crypcloud.vault.CurrentOwner;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class SearchIndex {
    private static final int LIMIT = 1000;
    private final IndexChanges changes;
    private final LibraryQueries files;
    private final FolderViews folders;

    SearchIndex(IndexChanges changes, LibraryQueries files, FolderViews folders) {
        this.changes = changes;
        this.files = files;
        this.folders = folders;
    }

    public record IndexDelta(
            UUID vaultId,
            String boundary,
            UUID next,
            List<Directory> folders,
            List<Library.Item> files,
            List<UUID> removedFolders,
            List<UUID> removedFiles) {
        public IndexDelta {
            folders = List.copyOf(folders);
            files = List.copyOf(files);
            removedFolders = List.copyOf(removedFolders);
            removedFiles = List.copyOf(removedFiles);
        }
    }

    private static int pageEnd(List<IndexChanges.Key> keys) {
        int end = Math.min(keys.size(), LIMIT);
        // A folder and file may have the same UUID. Keep the pair on one page.
        if (keys.size() > end && keys.get(end).id().equals(keys.get(end - 1).id())) end++;
        return end;
    }

    public IndexDelta load(Long since, UUID after, boolean directories) {
        var owner = CurrentOwner.id();
        var stamp = changes.boundary(owner);
        Failure.require(since == null || since >= 0 && since <= stamp.lowWater());
        var keys = changes.keys(owner, since, after, directories, LIMIT + 2);
        int end = pageEnd(keys);
        var next = keys.size() > end ? keys.get(end - 1).id() : null;
        var fileIds = new LinkedHashSet<UUID>();
        var folderIds = new LinkedHashSet<UUID>();
        for (var key : keys.subList(0, end)) {
            if (key.directory()) folderIds.add(key.id());
            else fileIds.add(key.id());
        }
        var visible = files.indexRows(owner, List.copyOf(fileIds));
        var tree = folders.indexRows(owner, List.copyOf(folderIds));
        visible.forEach(file -> fileIds.remove(file.id()));
        tree.forEach(folder -> folderIds.remove(folder.id()));
        return new IndexDelta(
                stamp.vaultId(),
                Long.toString(stamp.lowWater()),
                next,
                tree,
                visible,
                since == null ? List.of() : List.copyOf(folderIds),
                since == null ? List.of() : List.copyOf(fileIds));
    }
}
