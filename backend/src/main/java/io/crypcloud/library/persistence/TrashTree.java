package io.crypcloud.library.persistence;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class TrashTree {
    private final DSLContext db;

    TrashTree(DSLContext db) {
        this.db = db;
    }

    private Condition descendants(String owner, UUID root) {
        return FOLDER.OWNER_ID.eq(owner).and(FOLDER.TRASH_ROOT.eq(root));
    }

    private Condition files(String owner, UUID root) {
        return ENTRY.OWNER_ID
                .eq(owner)
                .and(
                        ENTRY.FOLDER_ID.in(
                                DSL.select(FOLDER.ID)
                                        .from(FOLDER)
                                        .where(descendants(owner, root))));
    }

    public boolean hasDraft(String owner, UUID root) {
        return db.fetchExists(ENTRY, files(owner, root).and(ENTRY.CURRENT_ID.isNull()));
    }

    public List<UUID> trash(String owner, UUID root, Instant now) {
        var scope = files(owner, root);
        var detached =
                db.update(ENTRY)
                        .setNull(ENTRY.FOLDER_ID)
                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                        .where(scope.and(ENTRY.TRASHED.isNotNull()))
                        .returningResult(ENTRY.ID)
                        .fetch(ENTRY.ID);
        detached.addAll(
                db.update(ENTRY)
                        .set(ENTRY.TRASHED, now.atOffset(ZoneOffset.UTC))
                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                        .where(scope)
                        .returningResult(ENTRY.ID)
                        .fetch(ENTRY.ID));
        return detached;
    }

    public record Restored(List<UUID> files, List<UUID> folders) {
        public Restored {
            files = List.copyOf(files);
            folders = List.copyOf(folders);
        }
    }

    public Restored restore(String owner, UUID root) {
        var files =
                db.update(ENTRY)
                        .setNull(ENTRY.TRASHED)
                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                        .where(files(owner, root))
                        .returningResult(ENTRY.ID)
                        .fetch(ENTRY.ID);
        var folders =
                db.update(FOLDER)
                        .setNull(FOLDER.TRASHED)
                        .setNull(FOLDER.TRASH_ROOT)
                        .set(FOLDER.REVISION, FOLDER.REVISION.plus(1L))
                        .where(descendants(owner, root))
                        .and(FOLDER.ID.ne(root))
                        .returningResult(FOLDER.ID)
                        .fetch(FOLDER.ID);
        folders.add(root);
        return new Restored(files, folders);
    }
}
