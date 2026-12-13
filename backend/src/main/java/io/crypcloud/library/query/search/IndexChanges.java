package io.crypcloud.library.query.search;

import static io.crypdb.Tables.INDEX_BOUNDARY;
import static io.crypdb.Tables.INDEX_CHANGE;
import static io.crypdb.Tables.VAULT;

import io.crypcloud.domain.Failure;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.springframework.stereotype.Repository;

@Repository
class IndexChanges {
    private final DSLContext db;

    IndexChanges(DSLContext db) {
        this.db = db;
    }

    record Boundary(UUID vaultId, long lowWater) {}

    record Key(UUID id, boolean directory) {}

    Boundary boundary(String owner) {
        return db.select(VAULT.VAULT_ID, INDEX_BOUNDARY.LOW_WATER)
                .from(VAULT)
                .crossJoin(INDEX_BOUNDARY)
                .where(VAULT.OWNER_ID.eq(owner))
                .fetchOptional(Records.mapping(Boundary::new))
                .orElseThrow(Failure::missing);
    }

    List<Key> keys(String owner, Long since, UUID after, boolean directories, int limit) {
        var c = INDEX_CHANGE;
        var condition =
                c.OWNER_ID.eq(owner).and(since == null ? c.REMOVED.isFalse() : c.CHANGED.ge(since));
        if (after != null) condition = condition.and(c.OBJECT_ID.gt(after));
        if (directories) condition = condition.and(c.DIRECTORY.isTrue());
        return db.select(c.OBJECT_ID, c.DIRECTORY)
                .from(c)
                .where(condition)
                .orderBy(c.OBJECT_ID, c.DIRECTORY)
                .limit(limit)
                .fetch(Records.mapping(Key::new));
    }
}
