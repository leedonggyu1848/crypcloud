package io.crypcloud.library;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class EntryBatch {
    private final DSLContext db;

    EntryBatch(DSLContext db) {
        this.db = db;
    }

    private Condition matches(String owner, Library.Revision file) {
        return ENTRY.OWNER_ID
                .eq(owner)
                .and(ENTRY.ID.eq(file.id()))
                .and(ENTRY.REVISION.eq(file.revision()))
                .and(ENTRY.CURRENT_ID.isNotNull());
    }

    List<UUID> move(String owner, UUID folder, List<Library.Revision> files) {
        var updates =
                files.stream()
                        .map(
                                file ->
                                        db.update(ENTRY)
                                                .set(ENTRY.FOLDER_ID, folder)
                                                .set(ENTRY.MODIFIED, DSL.currentOffsetDateTime())
                                                .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                                                .where(matches(owner, file))
                                                .and(ENTRY.TRASHED.isNull()))
                        .toList();
        int[] counts = db.batch(updates).execute();
        var failed = new java.util.ArrayList<UUID>();
        for (int i = 0; i < counts.length; i++) if (counts[i] != 1) failed.add(files.get(i).id());
        return failed;
    }

    boolean trashBatch(String owner, List<Library.Revision> files, boolean restore) {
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
        var updates =
                files.stream()
                        .map(
                                file ->
                                        db.update(ENTRY)
                                                .set(ENTRY.TRASHED, time)
                                                .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                                                .where(matches(owner, file))
                                                .and(
                                                        restore
                                                                ? ENTRY.TRASHED.isNotNull()
                                                                : ENTRY.TRASHED.isNull())
                                                .and(active))
                        .toList();
        return java.util.Arrays.stream(db.batch(updates).execute()).allMatch(count -> count == 1);
    }
}
