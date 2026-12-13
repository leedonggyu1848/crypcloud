package io.crypcloud.library.persistence;

import static io.crypdb.Tables.ORIGINAL;

import io.crypcloud.library.OriginalState;
import io.crypcloud.vault.Mode;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

@Repository
public class OriginalMode {
    private final DSLContext db;

    OriginalMode(DSLContext db) {
        this.db = db;
    }

    public Mode mode(String ownerId, UUID id, UUID currentId) {
        var o = ORIGINAL;
        return Mode.valueOf(
                db.select(o.MODE)
                        .from(o)
                        .where(o.OWNER_ID.eq(ownerId))
                        .and(o.ENTRY_ID.eq(id))
                        .and(o.ID.eq(currentId))
                        .and(o.STATE.eq(OriginalState.ACTIVE.name()))
                        .fetchSingle(o.MODE));
    }
}
