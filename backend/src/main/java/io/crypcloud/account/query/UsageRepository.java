package io.crypcloud.account.query;

import static io.crypdb.Tables.ACCOUNT;
import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.USAGE_DAY;
import static io.crypdb.Tables.USAGE_START;
import static io.crypdb.Tables.VAULT;

import io.crypcloud.access.Role;
import io.crypcloud.account.AccountStatus;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class UsageRepository {
    private final DSLContext db;

    UsageRepository(DSLContext db) {
        this.db = db;
    }

    record Totals(long active, long uploads, long transferred) {}

    OffsetDateTime started() {
        return db.select(USAGE_START.STARTED).from(USAGE_START).fetchSingle(USAGE_START.STARTED);
    }

    private Condition scope(UUID id) {
        return id == null ? DSL.noCondition() : ACCOUNT.ACCOUNT_ID.eq(id);
    }

    Map<LocalDate, Totals> days(UUID id, LocalDate from, LocalDate to) {
        var u = USAGE_DAY;
        var active = DSL.count();
        var uploads = DSL.sum(u.UPLOADS);
        var bytes = DSL.sum(u.TRANSFERRED);
        return db.select(u.RECORDED, active, uploads, bytes)
                .from(u)
                .join(ACCOUNT)
                .on(ACCOUNT.OWNER_ID.eq(u.OWNER_ID))
                .where(scope(id))
                .and(u.RECORDED.between(from, to))
                .groupBy(u.RECORDED)
                .fetchMap(
                        u.RECORDED,
                        r ->
                                new Totals(
                                        r.get(active),
                                        r.get(uploads).longValueExact(),
                                        r.get(bytes).longValueExact()));
    }

    long active(UUID id, LocalDate from, LocalDate to) {
        var u = USAGE_DAY;
        var count = DSL.countDistinct(u.OWNER_ID).cast(Long.class);
        return Objects.requireNonNull(
                db.select(count)
                        .from(u)
                        .join(ACCOUNT)
                        .on(ACCOUNT.OWNER_ID.eq(u.OWNER_ID))
                        .where(scope(id))
                        .and(u.RECORDED.between(from, to))
                        .fetchSingle(count));
    }

    List<OffsetDateTime> signups(UUID id, LocalDate from, LocalDate to) {
        var created = ACCOUNT.CREATED_AT;
        return db.select(created)
                .from(ACCOUNT)
                .where(scope(id))
                .and(ACCOUNT.ACCOUNT_ROLE.eq(Role.USER.name()))
                .and(created.ge(from.atStartOfDay().atOffset(ZoneOffset.UTC)))
                .and(created.lt(to.plusDays(1).atStartOfDay().atOffset(ZoneOffset.UTC)))
                .fetch(created);
    }

    Usage.Current current(UUID id, long fallback) {
        var files =
                DSL.field(
                        DSL.selectCount()
                                .from(ENTRY)
                                .where(ENTRY.OWNER_ID.eq(ACCOUNT.OWNER_ID))
                                .and(ENTRY.CURRENT_ID.isNotNull())
                                .and(ENTRY.TRASHED.isNull()));
        return db.select(
                        DSL.count().cast(Long.class),
                        DSL.count()
                                .filterWhere(ACCOUNT.STATUS.eq(AccountStatus.SUSPENDED.name()))
                                .cast(Long.class),
                        DSL.coalesce(DSL.sum(VAULT.USED_BYTES).cast(Long.class), 0L),
                        DSL.coalesce(
                                DSL.sum(DSL.coalesce(VAULT.QUOTA, fallback)).cast(Long.class), 0L),
                        DSL.coalesce(DSL.sum(files).cast(Long.class), 0L))
                .from(ACCOUNT)
                .join(VAULT)
                .on(ACCOUNT.OWNER_ID.eq(VAULT.OWNER_ID))
                .where(scope(id))
                .fetchSingle(Records.mapping(Usage.Current::new));
    }
}
