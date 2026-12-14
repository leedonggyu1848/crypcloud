package io.crypcloud.transfer.query;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.ORIGINAL;
import static io.crypdb.Tables.PART;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.OriginalState;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.vault.Mode;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class TransferViews {
    private final DSLContext db;

    TransferViews(DSLContext db) {
        this.db = db;
    }

    record File(
            UUID operation,
            UUID entry,
            UUID source,
            OriginalState state,
            long bytes,
            OffsetDateTime expires,
            boolean visible) {}

    File lookup(String owner, UUID id) {
        var o = ORIGINAL;
        var visible =
                o.STATE
                        .eq(OriginalState.ACTIVE.name())
                        .and(ENTRY.TRASHED.isNull())
                        .and(ENTRY.CURRENT_ID.isNotNull())
                        .and(ENTRY.CURRENT_ID.eq(DSL.coalesce(o.SOURCE_ID, o.ID)));
        return db.select(
                        o.OPERATION_ID,
                        o.ENTRY_ID,
                        o.SOURCE_ID,
                        o.STATE.convertFrom(OriginalState.class, OriginalState::valueOf),
                        o.SIZE_BYTES,
                        o.EXPIRES,
                        visible)
                .from(o)
                .leftJoin(ENTRY)
                .on(ENTRY.ID.eq(o.ENTRY_ID))
                .and(ENTRY.OWNER_ID.eq(owner))
                .where(o.OWNER_ID.eq(owner))
                .and(o.ID.eq(id))
                .fetchOptional(org.jooq.Records.mapping(File::new))
                .orElseThrow(Failure::missing);
    }

    boolean live(String owner, UUID entry) {
        return db.fetchExists(
                ENTRY,
                ENTRY.OWNER_ID
                        .eq(owner)
                        .and(ENTRY.ID.eq(entry))
                        .and(ENTRY.TRASHED.isNull())
                        .and(ENTRY.CURRENT_ID.isNotNull()));
    }

    List<TransferQueries.Version> history(String owner, UUID entry) {
        var o = ORIGINAL;
        return db.select(o.ID, o.SIZE_BYTES, o.MODE, o.EXPIRES)
                .from(o)
                .where(o.ENTRY_ID.eq(entry))
                .and(o.OWNER_ID.eq(owner))
                .and(o.SOURCE_ID.isNull())
                .and(o.STATE.eq(OriginalState.RETIRED.name()))
                .and(o.EXPIRES.gt(OffsetDateTime.now()))
                .orderBy(o.EXPIRES.desc())
                .fetch(
                        row -> {
                            var expires = row.get(o.EXPIRES).toInstant();
                            return new TransferQueries.Version(
                                    row.get(o.ID),
                                    row.get(o.SIZE_BYTES),
                                    Mode.valueOf(row.get(o.MODE)),
                                    expires.minus(ContentRules.RETENTION),
                                    expires);
                        });
    }

    List<TransferQueries.Rendition> copies(String owner, UUID id) {
        var o = ORIGINAL;
        var height = DSL.coalesce(o.PLAYBACK_HEIGHT, 0);
        return db.select(o.ID, height, o.SIZE_BYTES)
                .from(o)
                .where(o.OWNER_ID.eq(owner))
                .and(o.SOURCE_ID.eq(id))
                .and(o.STATE.eq(OriginalState.ACTIVE.name()))
                .orderBy(height)
                .fetch(org.jooq.Records.mapping(TransferQueries.Rendition::new));
    }

    int prefix(UUID id) {
        var count = DSL.count();
        var end = DSL.coalesce(DSL.max(PART.ORDINAL), -1).plus(1);
        var result =
                db.select(count, end)
                        .from(PART)
                        .where(PART.ORIGINAL_ID.eq(id))
                        .and(PART.ORDINAL.ge(0))
                        .fetchSingle();
        return result.get(count).equals(result.get(end)) ? result.get(count) : -1;
    }
}
