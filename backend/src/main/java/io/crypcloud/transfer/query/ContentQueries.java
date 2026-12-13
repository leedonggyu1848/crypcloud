package io.crypcloud.transfer.query;

import static io.crypcloud.library.OriginalState.ACTIVE;
import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.ORIGINAL;
import static io.crypdb.Tables.PART;

import io.crypcloud.domain.Failure;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.vault.Mode;
import java.util.List;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
@Transactional(readOnly = true)
class ContentQueries {
    private final DSLContext db;

    ContentQueries(DSLContext db) {
        this.db = db;
    }

    private Condition visible(String owner, UUID id) {
        var o = ORIGINAL;
        return o.OWNER_ID
                .eq(owner)
                .and(o.ID.eq(id))
                .and(o.STATE.eq(ACTIVE.name()))
                .and(ENTRY.OWNER_ID.eq(owner))
                .and(ENTRY.TRASHED.isNull())
                .and(ENTRY.CURRENT_ID.eq(DSL.coalesce(o.SOURCE_ID, o.ID)));
    }

    record Manifest(String manifest) {}

    Manifest active(String owner, UUID id) {
        return db.select(ORIGINAL.MANIFEST)
                .from(ORIGINAL)
                .join(ENTRY)
                .on(ENTRY.ID.eq(ORIGINAL.ENTRY_ID))
                .where(visible(owner, id))
                .fetchOptional(org.jooq.Records.mapping(Manifest::new))
                .orElseThrow(Failure::missing);
    }

    List<String> digests(UUID id) {
        return db.select(PART.DIGEST)
                .from(PART)
                .where(PART.ORIGINAL_ID.eq(id))
                .and(PART.ORDINAL.ge(0))
                .orderBy(PART.ORDINAL)
                .fetch(PART.DIGEST);
    }

    record Pointer(UUID id, String digest) {}

    Pointer locate(String owner, UUID id, int index) {
        var o = ORIGINAL;
        var row =
                db.select(PART.ID, PART.DIGEST, o.SOURCE_ID, o.MODE, o.MIME)
                        .from(o)
                        .join(ENTRY)
                        .on(ENTRY.ID.eq(o.ENTRY_ID))
                        .join(PART)
                        .on(PART.ORIGINAL_ID.eq(o.ID))
                        .where(visible(owner, id))
                        .and(PART.ORDINAL.eq(index))
                        .fetchOptional()
                        .orElseThrow(Failure::missing);
        if (index < 0
                && (index != -1
                        || !ContentRules.allowsThumbnail(
                                row.get(o.SOURCE_ID),
                                Mode.valueOf(row.get(o.MODE)),
                                row.get(o.MIME)))) throw Failure.missing();
        return new Pointer(row.get(PART.ID), row.get(PART.DIGEST));
    }
}
