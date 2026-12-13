package io.crypcloud.library.command.trash;

import io.crypcloud.domain.Batches;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.library.Revision;
import io.crypcloud.library.domain.Entry;
import io.crypcloud.library.domain.Folder;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.library.persistence.Folders;
import io.crypcloud.library.persistence.PurgeBatch;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(propagation = Propagation.MANDATORY)
public class TrashCollection {
    private final LibraryEvents events;
    private final Entries entries;
    private final Folders folders;

    private final PurgeBatch batch;

    TrashCollection(LibraryEvents events, Entries entries, Folders folders, PurgeBatch batch) {
        this.events = events;
        this.batch = batch;
        this.entries = entries;
        this.folders = folders;
    }

    public List<UUID> detachExpired(String owner, Instant cutoff) {
        var files = entries.findByOwnerIdAndTrashedBefore(owner, cutoff);
        return detach(owner, files, folders.findByOwnerIdAndTrashedBefore(owner, cutoff));
    }

    public List<UUID> detachSelected(String owner, List<Revision> selected, List<Revision> roots) {
        Failure.require(!selected.isEmpty() || !roots.isEmpty());
        Failure.require(selected.stream().map(Revision::id).distinct().count() == selected.size());
        Failure.require(roots.stream().map(Revision::id).distinct().count() == roots.size());
        var files = new java.util.ArrayList<Entry>();
        var tree = new java.util.ArrayList<Folder>();
        for (var group : Batches.of(roots).toList()) {
            var ids = group.stream().map(Revision::id).toList();
            var byId =
                    folders.findByOwnerIdAndIdIn(owner, ids).stream()
                            .collect(Collectors.toMap(Folder::id, Function.identity()));
            if (byId.size() != group.size()) throw Failure.missing();
            for (var ref : group) {
                var root = byId.get(ref.id());
                Failure.require(
                        root.id().equals(root.trashRoot())
                                && root.trashed() != null
                                && root.revision() == ref.revision());
            }
            tree.addAll(folders.findByOwnerIdAndTrashRootIn(owner, ids));
            files.addAll(entries.findInTrashTree(owner, ids));
        }
        Batches.of(selected).forEach(group -> files.addAll(validate(owner, group)));
        return detach(owner, files, tree);
    }

    private List<Entry> validate(String owner, List<Revision> group) {
        var items = entries.findByOwnerIdAndIdIn(owner, group.stream().map(Revision::id).toList());
        if (items.size() != group.size()) throw Failure.missing();
        var revisions = group.stream().collect(Collectors.toMap(Revision::id, Revision::revision));
        for (var file : items)
            Failure.require(
                    file.currentId() != null && file.revision() == revisions.get(file.id()));
        var parents =
                items.stream()
                        .map(Entry::folderId)
                        .filter(java.util.Objects::nonNull)
                        .distinct()
                        .toList();
        if (!parents.isEmpty()) {
            var found = folders.findByOwnerIdAndIdIn(owner, parents);
            if (found.size() != parents.size()) throw Failure.missing();
            Failure.require(found.stream().allMatch(folder -> folder.trashRoot() == null));
        }
        return items;
    }

    private List<UUID> detach(String owner, List<Entry> files, List<Folder> expired) {
        var ids = files.stream().map(Entry::id).sorted().toList();
        Batches.of(ids)
                .forEach(group -> Failure.require(batch.detach(owner, group) == group.size()));
        var tree = expired.stream().map(Folder::id).toList();
        Batches.of(tree).forEach(group -> batch.unlink(owner, group));
        Batches.of(tree).forEach(folders::deleteAllByIdInBatch);
        events.collect(new LibraryEvent(owner, LibraryEvent.Kind.PURGED, ids, tree));
        return ids;
    }

    public void removeDrafts(String owner, List<UUID> ids) {
        batch.removeDrafts(owner, ids);
    }
}
