package io.crypcloud.library.persistence;

import static io.crypdb.Tables.INDEX_CHANGE;

import io.crypcloud.domain.Batches;
import jakarta.persistence.EntityManager;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.InsertOnDuplicateStep;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class IndexWriter {
    private final DSLContext db;
    private final EntityManager entities;

    IndexWriter(DSLContext db, EntityManager entities) {
        this.entities = entities;
        this.db = db;
    }

    public record Change(UUID id, boolean directory, boolean removed) {}

    @Transactional(propagation = Propagation.MANDATORY)
    public void apply(String owner, List<Change> changes) {
        // Lock the changed entities before their index rows on both JPA and bulk paths.
        entities.flush();
        Batches.of(changes).forEach(group -> write(owner, group));
    }

    private void write(String owner, List<Change> rows) {
        var c = INDEX_CHANGE;
        var insert = db.insertInto(c, c.OWNER_ID, c.OBJECT_ID, c.DIRECTORY, c.CHANGED, c.REMOVED);
        InsertOnDuplicateStep<org.jooq.Record> upsert;
        if (db.dialect().family() != SQLDialect.POSTGRES) {
            for (var row : rows)
                insert = insert.values(owner, row.id(), row.directory(), 0L, row.removed());
            upsert = insert;
        } else {
            var ids = new UUID[rows.size()];
            var directories = new Boolean[rows.size()];
            var removed = new Boolean[rows.size()];
            int i = 0;
            for (var row : rows) {
                ids[i] = row.id();
                directories[i] = row.directory();
                removed[i++] = row.removed();
            }
            // Use the same full transaction ID as index_boundary. Zip arrays in one statement.
            var xid =
                    DSL.function(DSL.name("pg_current_xact_id"), String.class)
                            .cast(String.class)
                            .cast(Long.class);
            upsert =
                    insert.select(
                            DSL.select(
                                    DSL.val(owner),
                                    DSL.function(DSL.name("unnest"), UUID.class, DSL.val(ids)),
                                    DSL.function(
                                            DSL.name("unnest"),
                                            Boolean.class,
                                            DSL.val(directories)),
                                    xid,
                                    DSL.function(
                                            DSL.name("unnest"), Boolean.class, DSL.val(removed))));
        }
        upsert.onConflict(c.OWNER_ID, c.OBJECT_ID, c.DIRECTORY)
                .doUpdate()
                .set(c.CHANGED, DSL.excluded(c.CHANGED))
                .set(c.REMOVED, DSL.excluded(c.REMOVED))
                .execute();
    }
}
