package io.crypcloud.account.persistence;

import static io.crypdb.Tables.ACCOUNT;

import io.crypcloud.access.Role;
import io.crypcloud.account.AccountStatus;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

@Repository
public class AccountWrites {
    private final DSLContext db;

    AccountWrites(DSLContext db) {
        this.db = db;
    }

    public boolean insert(String owner, String login, String hash, Role role) {
        try {
            return db.insertInto(
                                    ACCOUNT,
                                    ACCOUNT.ACCOUNT_ID,
                                    ACCOUNT.OWNER_ID,
                                    ACCOUNT.LOGIN_ID,
                                    ACCOUNT.PASSWORD_HASH,
                                    ACCOUNT.ACCOUNT_ROLE,
                                    ACCOUNT.STATUS)
                            .values(
                                    UUID.randomUUID(),
                                    owner,
                                    login,
                                    hash,
                                    role.name(),
                                    AccountStatus.ACTIVE.name())
                            .onConflict(ACCOUNT.LOGIN_ID)
                            .doNothing()
                            .execute()
                    == 1;
        } catch (DuplicateKeyException race) {
            // H2 emulates ON CONFLICT with MERGE and can lose a concurrent insert.
            if (!db.fetchExists(ACCOUNT, ACCOUNT.LOGIN_ID.eq(login))) throw race;
            return false;
        }
    }

    public void login(UUID id) {
        db.update(ACCOUNT)
                .set(ACCOUNT.LAST_LOGIN_AT, DSL.currentOffsetDateTime())
                .where(ACCOUNT.ACCOUNT_ID.eq(id))
                .execute();
    }

    public boolean password(UUID id, long generation, String hash) {
        return db.update(ACCOUNT)
                        .set(ACCOUNT.PASSWORD_HASH, hash)
                        .set(ACCOUNT.GENERATION, ACCOUNT.GENERATION.plus(1L))
                        .set(ACCOUNT.REVISION, ACCOUNT.REVISION.plus(1L))
                        .where(ACCOUNT.ACCOUNT_ID.eq(id).and(ACCOUNT.GENERATION.eq(generation)))
                        .execute()
                == 1;
    }
}
