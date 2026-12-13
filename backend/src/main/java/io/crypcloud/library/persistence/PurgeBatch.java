package io.crypcloud.library.persistence;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;
import static io.crypdb.Tables.ORIGINAL;

import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class PurgeBatch {
    private final DSLContext db;

    PurgeBatch(DSLContext db) {
        this.db = db;
    }

    public int detach(String owner, List<UUID> ids) {
        return db.update(ENTRY)
                .setNull(ENTRY.FOLDER_ID)
                .setNull(ENTRY.CURRENT_ID)
                .setNull(ENTRY.TRASHED)
                .set(ENTRY.REVISION, ENTRY.REVISION.plus(1L))
                .where(ENTRY.OWNER_ID.eq(owner))
                .and(ENTRY.ID.in(ids))
                .and(ENTRY.TRASHED.isNotNull())
                .execute();
    }

    public void unlink(String owner, List<UUID> ids) {
        db.update(FOLDER)
                .setNull(FOLDER.PARENT_ID)
                .where(FOLDER.OWNER_ID.eq(owner))
                .and(FOLDER.ID.in(ids))
                .execute();
    }

    public void removeDrafts(String owner, List<UUID> entries) {
        db.deleteFrom(ENTRY)
                .where(ENTRY.OWNER_ID.eq(owner))
                .and(ENTRY.ID.in(entries))
                .and(ENTRY.CURRENT_ID.isNull())
                .andNotExists(DSL.selectOne().from(ORIGINAL).where(ORIGINAL.ENTRY_ID.eq(ENTRY.ID)))
                .execute();
    }
}
