package io.crypcloud.account;

import static io.crypdb.Tables.ACCOUNT;
import static io.crypdb.Tables.ACCOUNT_AUDIT;
import static io.crypdb.Tables.USAGE_DAY;
import static io.crypdb.Tables.VAULT;

import io.crypcloud.account.Administration.Row;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.Record10;
import org.jooq.Records;
import org.jooq.SelectJoinStep;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class AdminRepository {
    private static final int PAGE_SIZE = 25;
    private final DSLContext db;

    AdminRepository(DSLContext db) {
        this.db = db;
    }

    private Field<Long> capacity(long fallback) {
        return DSL.coalesce(VAULT.QUOTA, fallback);
    }

    private SelectJoinStep<
                    Record10<
                            UUID,
                            String,
                            AccountStatus,
                            OffsetDateTime,
                            OffsetDateTime,
                            Long,
                            Long,
                            Long,
                            Long,
                            Long>>
            rows(long fallback, Field<Long> uploads) {
        var a = ACCOUNT;
        return db.select(
                        a.ACCOUNT_ID,
                        a.LOGIN_ID,
                        a.STATUS.convertFrom(AccountStatus.class, AccountStatus::valueOf),
                        a.CREATED_AT,
                        a.LAST_LOGIN_AT,
                        a.REVISION,
                        VAULT.USED_BYTES,
                        capacity(fallback),
                        VAULT.QUOTA,
                        uploads)
                .from(a)
                .join(VAULT)
                .on(VAULT.OWNER_ID.eq(a.OWNER_ID));
    }

    Optional<Row> detail(UUID id, long fallback) {
        return rows(fallback, DSL.inline(0L))
                .where(ACCOUNT.ACCOUNT_ID.eq(id))
                .fetchOptional(Records.mapping(Row::new));
    }

    List<Row> list(
            String search,
            AccountStatus status,
            Administration.Sort sort,
            int page,
            LocalDate from,
            LocalDate to,
            long fallback) {
        var u = USAGE_DAY;
        var total = DSL.sum(u.UPLOADS).cast(Long.class).as("total");
        var usage =
                DSL.select(u.OWNER_ID, total)
                        .from(u)
                        .where(u.RECORDED.between(from, to))
                        .groupBy(u.OWNER_ID)
                        .asTable("usage_totals");
        var uploads = DSL.coalesce(usage.field(total), 0L);
        var order =
                switch (sort) {
                    case LOGIN -> ACCOUNT.LOGIN_ID.asc();
                    case USED -> VAULT.USED_BYTES.desc();
                    case RATIO ->
                            VAULT.USED_BYTES
                                    .cast(BigDecimal.class)
                                    .div(DSL.nullif(capacity(fallback), 0L))
                                    .desc()
                                    .nullsLast();
                    case RECENT -> ACCOUNT.LAST_LOGIN_AT.desc().nullsLast();
                    case UPLOADS -> uploads.desc();
                };
        return rows(fallback, uploads)
                .leftJoin(usage)
                .on(ACCOUNT.OWNER_ID.eq(usage.field(u.OWNER_ID)))
                .where(ACCOUNT.LOGIN_ID.contains(search))
                .and(status == null ? DSL.noCondition() : ACCOUNT.STATUS.eq(status.name()))
                .orderBy(order, ACCOUNT.ACCOUNT_ID)
                .limit(PAGE_SIZE)
                .offset((long) page * PAGE_SIZE)
                .fetch(Records.mapping(Row::new));
    }

    List<Administration.Audit> audit(int page) {
        var a = ACCOUNT_AUDIT;
        return db.select(
                        a.AT_TIME,
                        a.ACTOR,
                        a.TARGET,
                        a.ACTION,
                        a.PRIOR,
                        a.RESULTING,
                        a.REASON,
                        a.RESULT)
                .from(a)
                .orderBy(a.AT_TIME.desc(), a.ID)
                .limit(PAGE_SIZE)
                .offset((long) page * PAGE_SIZE)
                .fetch(Records.mapping(Administration.Audit::new));
    }

    void lock(UUID id) {
        db.select(VAULT.OWNER_ID)
                .from(VAULT)
                .where(
                        VAULT.OWNER_ID.eq(
                                db.select(ACCOUNT.OWNER_ID)
                                        .from(ACCOUNT)
                                        .where(ACCOUNT.ACCOUNT_ID.eq(id))))
                .forUpdate()
                .fetch();
        db.select(ACCOUNT.ACCOUNT_ID)
                .from(ACCOUNT)
                .where(ACCOUNT.ACCOUNT_ID.eq(id))
                .forUpdate()
                .fetch();
    }

    void log(
            String actor,
            Row before,
            Row after,
            Administration.Action action,
            String reason,
            Administration.Result result) {
        var a = ACCOUNT_AUDIT;
        db.insertInto(
                        a,
                        a.ID,
                        a.ACTOR,
                        a.TARGET,
                        a.ACTION,
                        a.PRIOR,
                        a.RESULTING,
                        a.REASON,
                        a.RESULT)
                .values(
                        UUID.randomUUID(),
                        actor,
                        before.loginId(),
                        action.name(),
                        before.snapshot(),
                        after.snapshot(),
                        reason,
                        result.name())
                .execute();
    }

    void persist(UUID id, Long quota, AccountStatus status, boolean revoke) {
        var a = ACCOUNT;
        db.update(VAULT)
                .set(VAULT.QUOTA, quota)
                .where(VAULT.OWNER_ID.eq(db.select(a.OWNER_ID).from(a).where(a.ACCOUNT_ID.eq(id))))
                .execute();
        db.update(a)
                .set(a.REVISION, a.REVISION.plus(1L))
                .set(a.STATUS, status.name())
                .set(a.GENERATION, a.GENERATION.plus(revoke ? 1L : 0L))
                .where(a.ACCOUNT_ID.eq(id))
                .execute();
    }
}
