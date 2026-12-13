package io.crypcloud.account.command;

import static io.crypdb.Tables.ACCOUNT;
import static io.crypdb.Tables.ACCOUNT_AUDIT;
import static io.crypdb.Tables.VAULT;

import io.crypcloud.account.AccountStatus;
import io.crypcloud.account.command.Administration.AccountState;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class AdminRepository {

    private final DSLContext db;

    AdminRepository(DSLContext db) {
        this.db = db;
    }

    Optional<AccountState> detail(UUID id, long fallback) {
        var a = ACCOUNT;
        return db.select(
                        a.ACCOUNT_ID,
                        a.LOGIN_ID,
                        a.STATUS.convertFrom(AccountStatus.class, AccountStatus::valueOf),
                        a.CREATED_AT,
                        a.LAST_LOGIN_AT,
                        a.REVISION,
                        VAULT.USED_BYTES,
                        DSL.coalesce(VAULT.QUOTA, fallback),
                        VAULT.QUOTA)
                .from(a)
                .join(VAULT)
                .on(VAULT.OWNER_ID.eq(a.OWNER_ID))
                .where(a.ACCOUNT_ID.eq(id))
                .fetchOptional(Records.mapping(AccountState::new));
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
            AccountState before,
            AccountState after,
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
