package io.crypcloud.transfer;

import io.crypcloud.storage.ObjectStore;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
record Staging(JdbcTemplate db, ObjectStore store) {
    // A crash between the PUT and commit leaves a durable cleanup record.
    void write(byte[] data, java.util.function.Predicate<UUID> publish) {
        UUID id = stage(data);
        boolean linked = false;
        try {
            linked = publish.test(id);
        } finally {
            if (!linked) discard(id);
        }
    }

    private void discard(UUID id) {
        // A commit with an ambiguous outcome may already own this object.
        if (Boolean.TRUE.equals(
                db.queryForObject(
                        "select exists(select 1 from staged_object where id=? for update)",
                        Boolean.class,
                        id))) {
            store.delete(id);
            db.update("delete from staged_object where id=?", id);
        }
    }

    UUID stage(byte[] data) {
        UUID id = UUID.randomUUID();
        db.update(
                "insert into staged_object(id,expires) values(?,?)",
                id,
                OffsetDateTime.now().plus(Duration.ofHours(1)));
        store.put(id, data);
        return id;
    }

    void claim(UUID id) {
        if (db.update(
                        "delete from staged_object where id=? and expires>?",
                        id,
                        OffsetDateTime.now())
                != 1) throw new IllegalStateException("Staging expired");
    }

    void sweep() {
        var now = OffsetDateTime.now();
        var batch =
                db.queryForList(
                        "select id from staged_object where expires<=? order by expires limit 500 for update",
                        UUID.class,
                        now);
        if (!batch.isEmpty()) {
            store.deleteBatch(batch);
            db.batchUpdate(
                    "delete from staged_object where id=?",
                    batch,
                    500,
                    (statement, id) -> statement.setObject(1, id));
        }
    }
}
