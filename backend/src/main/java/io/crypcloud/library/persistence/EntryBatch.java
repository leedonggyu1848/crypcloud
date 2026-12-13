package io.crypcloud.library.persistence;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;

import io.crypcloud.library.Revision;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class EntryBatch {
    private final DSLContext db;

    EntryBatch(DSLContext db) {
        this.db = db;
    }

    private Condition matches(String owner, List<Revision> files) {
        // Compare pairs so a revision from another row can never satisfy this update.
        var expected = files.stream().map(file -> DSL.row(file.id(), file.revision())).toList();
        return ENTRY.OWNER_ID
                .eq(owner)
                .and(ENTRY.CURRENT_ID.isNotNull())
                .and(DSL.row(ENTRY.ID, ENTRY.REVISION).in(expected));
    }

    public List<UUID> move(String owner, UUID folder, List<Revision> files) {
        var moved =
                db.update(ENTRY)
                        .set(ENTRY.FOLDER_ID, folder)
                        .set(ENTRY.MODIFIED, DSL.currentOffsetDateTime())
                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                        .where(matches(owner, files))
                        .and(ENTRY.TRASHED.isNull())
                        .returningResult(ENTRY.ID)
                        .fetchSet(ENTRY.ID);
        return files.stream().map(Revision::id).filter(id -> !moved.contains(id)).toList();
    }

    public boolean trashBatch(String owner, List<Revision> files, boolean restore) {
        var time = restore ? null : OffsetDateTime.now();
        var active =
                ENTRY.FOLDER_ID
                        .isNull()
                        .or(
                                ENTRY.FOLDER_ID.in(
                                        DSL.select(FOLDER.ID)
                                                .from(FOLDER)
                                                .where(FOLDER.OWNER_ID.eq(owner))
                                                .and(FOLDER.TRASH_ROOT.isNull())));

        return db.update(ENTRY)
                        .set(ENTRY.TRASHED, time)
                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                        .where(matches(owner, files))
                        .and(restore ? ENTRY.TRASHED.isNotNull() : ENTRY.TRASHED.isNull())
                        .and(active)
                        .execute()
                == files.size();
    }
}
