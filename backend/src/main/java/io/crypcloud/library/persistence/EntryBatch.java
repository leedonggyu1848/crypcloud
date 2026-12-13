package io.crypcloud.library.persistence;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;

import io.crypcloud.library.Revision;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.Record2;
import org.jooq.SQLDialect;
import org.jooq.Table;
import org.jooq.UpdateConditionStep;
import org.jooq.UpdateSetMoreStep;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class EntryBatch {
    private final DSLContext db;

    EntryBatch(DSLContext db) {
        this.db = db;
    }

    private static <T> Field<T> expand(Field<T> column, T[] values) {
        return DSL.function(DSL.name("unnest"), column.getDataType(), DSL.val(values))
                .as(column.getName());
    }

    private Table<Record2<UUID, Long>> revisions(List<Revision> files) {
        // PostgreSQL expands these equally sized arrays in lockstep. Keep one SQL shape
        // and two bind parameters for the revision pairs, irrespective of batch size.
        var ids = new UUID[files.size()];
        var revisions = new Long[files.size()];
        int i = 0;
        for (var file : files) {
            ids[i] = file.id();
            revisions[i++] = file.revision();
        }
        return DSL.select(expand(ENTRY.ID, ids), expand(ENTRY.REVISION, revisions))
                .asTable("expected");
    }

    private <R extends org.jooq.Record> UpdateConditionStep<R> matching(
            UpdateSetMoreStep<R> update, String owner, List<Revision> files) {
        var scope = ENTRY.OWNER_ID.eq(owner).and(ENTRY.CURRENT_ID.isNotNull());
        // H2 cannot emulate a derived UPDATE FROM with the open-source jOOQ dialect.
        if (db.dialect().family() != SQLDialect.POSTGRES) {
            var pairs = files.stream().map(file -> DSL.row(file.id(), file.revision())).toList();
            return update.where(scope).and(DSL.row(ENTRY.ID, ENTRY.REVISION).in(pairs));
        }
        var expected = revisions(files);
        return update.from(expected)
                .where(scope)
                .and(ENTRY.ID.eq(expected.field(ENTRY.ID)))
                .and(ENTRY.REVISION.eq(expected.field(ENTRY.REVISION)));
    }

    public List<UUID> move(String owner, UUID folder, List<Revision> files) {

        var moved =
                matching(
                                db.update(ENTRY)
                                        .set(ENTRY.FOLDER_ID, folder)
                                        .set(ENTRY.MODIFIED, DSL.currentOffsetDateTime())
                                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L)),
                                owner,
                                files)
                        .and(ENTRY.TRASHED.isNull())
                        .and(ENTRY.FOLDER_ID.isDistinctFrom(DSL.val(folder, ENTRY.FOLDER_ID)))
                        .returningResult(ENTRY.ID)
                        .fetchSet(ENTRY.ID);
        return files.stream().map(Revision::id).filter(id -> !moved.contains(id)).toList();
    }

    public boolean trashBatch(String owner, List<Revision> files, boolean restore) {
        if (files.isEmpty()) return true;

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

        return matching(
                                db.update(ENTRY)
                                        .set(ENTRY.TRASHED, time)
                                        .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L)),
                                owner,
                                files)
                        .and(restore ? ENTRY.TRASHED.isNotNull() : ENTRY.TRASHED.isNull())
                        .and(active)
                        .execute()
                == files.size();
    }
}
