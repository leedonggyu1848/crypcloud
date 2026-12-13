package io.crypcloud.transfer.persistence;

import static io.crypdb.Tables.STAGED_OBJECT;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

@Repository
public class StagedObjects {
    private final DSLContext db;

    StagedObjects(DSLContext db) {
        this.db = db;
    }

    public void insert(UUID id, OffsetDateTime expires) {
        db.insertInto(STAGED_OBJECT, STAGED_OBJECT.ID, STAGED_OBJECT.EXPIRES)
                .values(id, expires)
                .execute();
    }

    public boolean lock(UUID id) {
        return db.select(STAGED_OBJECT.ID)
                        .from(STAGED_OBJECT)
                        .where(STAGED_OBJECT.ID.eq(id))
                        .forUpdate()
                        .fetchOne()
                != null;
    }

    public void delete(UUID id) {
        db.deleteFrom(STAGED_OBJECT).where(STAGED_OBJECT.ID.eq(id)).execute();
    }

    public boolean claim(UUID id, OffsetDateTime now) {
        return db.deleteFrom(STAGED_OBJECT)
                        .where(STAGED_OBJECT.ID.eq(id))
                        .and(STAGED_OBJECT.EXPIRES.gt(now))
                        .execute()
                == 1;
    }

    public List<UUID> expired(OffsetDateTime now) {
        return db.select(STAGED_OBJECT.ID)
                .from(STAGED_OBJECT)
                .where(STAGED_OBJECT.EXPIRES.le(now))
                .orderBy(STAGED_OBJECT.EXPIRES)
                .limit(500)
                .forUpdate()
                .fetch(STAGED_OBJECT.ID);
    }

    public void deleteBatch(List<UUID> ids) {
        db.deleteFrom(STAGED_OBJECT).where(STAGED_OBJECT.ID.in(ids)).execute();
    }
}
