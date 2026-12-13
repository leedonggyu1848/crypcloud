package io.crypcloud.transfer;

import static io.crypdb.Tables.STAGED_OBJECT;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

@Repository
class StagedObjects {
    private final DSLContext db;

    StagedObjects(DSLContext db) {
        this.db = db;
    }

    void insert(UUID id, OffsetDateTime expires) {
        db.insertInto(STAGED_OBJECT, STAGED_OBJECT.ID, STAGED_OBJECT.EXPIRES)
                .values(id, expires)
                .execute();
    }

    boolean lock(UUID id) {
        return db.select(STAGED_OBJECT.ID)
                        .from(STAGED_OBJECT)
                        .where(STAGED_OBJECT.ID.eq(id))
                        .forUpdate()
                        .fetchOne()
                != null;
    }

    void delete(UUID id) {
        db.deleteFrom(STAGED_OBJECT).where(STAGED_OBJECT.ID.eq(id)).execute();
    }

    boolean claim(UUID id, OffsetDateTime now) {
        return db.deleteFrom(STAGED_OBJECT)
                        .where(STAGED_OBJECT.ID.eq(id))
                        .and(STAGED_OBJECT.EXPIRES.gt(now))
                        .execute()
                == 1;
    }

    List<UUID> expired(OffsetDateTime now) {
        return db.select(STAGED_OBJECT.ID)
                .from(STAGED_OBJECT)
                .where(STAGED_OBJECT.EXPIRES.le(now))
                .orderBy(STAGED_OBJECT.EXPIRES)
                .limit(500)
                .forUpdate()
                .fetch(STAGED_OBJECT.ID);
    }

    void deleteBatch(List<UUID> ids) {
        db.deleteFrom(STAGED_OBJECT).where(STAGED_OBJECT.ID.in(ids)).execute();
    }
}
