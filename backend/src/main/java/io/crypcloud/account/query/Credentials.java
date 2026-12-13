package io.crypcloud.account.query;

import static io.crypdb.Tables.ACCOUNT;

import io.crypcloud.access.Role;
import io.crypcloud.account.AccountStatus;
import io.crypcloud.account.Identity;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

@Repository
class Credentials {
    private final DSLContext db;

    Credentials(DSLContext db) {
        this.db = db;
    }

    Optional<Identity> byLogin(String login) {
        var a = ACCOUNT;
        return db.select(
                        a.ACCOUNT_ID,
                        a.OWNER_ID,
                        a.LOGIN_ID,
                        a.PASSWORD_HASH,
                        a.GENERATION,
                        a.ACCOUNT_ROLE.convertFrom(Role.class, Role::valueOf),
                        a.STATUS.eq(AccountStatus.ACTIVE.name()))
                .from(a)
                .where(a.LOGIN_ID.eq(login))
                .fetchOptional(org.jooq.Records.mapping(Identity::new));
    }

    boolean active(UUID id, long generation) {
        return db.fetchExists(
                ACCOUNT,
                ACCOUNT.ACCOUNT_ID
                        .eq(id)
                        .and(ACCOUNT.GENERATION.eq(generation))
                        .and(ACCOUNT.STATUS.eq(AccountStatus.ACTIVE.name())));
    }
}
