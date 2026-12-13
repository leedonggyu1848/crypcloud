package io.crypcloud.account.persistence;

import static io.crypdb.Tables.USAGE_DAY;
import static io.crypdb.Tables.USAGE_START;

import java.time.LocalDate;
import java.time.ZoneOffset;
import org.jooq.DSLContext;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

@Repository
public class ActivityRepository {
    private final DSLContext db;

    ActivityRepository(DSLContext db) {
        this.db = db;
    }

    public void record(String owner, LocalDate day, int uploads, long bytes) {
        var u = USAGE_DAY;
        try {
            db.insertInto(u, u.OWNER_ID, u.RECORDED)
                    .values(owner, day)
                    .onConflict(u.OWNER_ID, u.RECORDED)
                    .doNothing()
                    .execute();
        } catch (DuplicateKeyException race) {
            // Concurrent H2 MERGE can lose the insert. Only accept the requested key.
            if (!db.fetchExists(u, u.OWNER_ID.eq(owner).and(u.RECORDED.eq(day)))) throw race;
        }
        if (uploads != 0 || bytes != 0)
            db.update(u)
                    .set(u.UPLOADS, u.UPLOADS.plus(uploads))
                    .set(u.TRANSFERRED, u.TRANSFERRED.plus(bytes))
                    .where(u.OWNER_ID.eq(owner).and(u.RECORDED.eq(day)))
                    .execute();
    }

    public void expire(LocalDate cutoff) {
        db.deleteFrom(USAGE_DAY).where(USAGE_DAY.RECORDED.lt(cutoff)).execute();
        var start = cutoff.atStartOfDay().atOffset(ZoneOffset.UTC);
        db.update(USAGE_START)
                .set(USAGE_START.STARTED, start)
                .where(USAGE_START.STARTED.lt(start))
                .execute();
    }
}
