package io.crypcloud.vault.query;

import static io.crypdb.Tables.VAULT;

import io.crypcloud.domain.Failure;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
class VaultSnapshot {
    private final DSLContext db;

    VaultSnapshot(DSLContext db) {
        this.db = db;
    }

    VaultReader.Snapshot load(String owner, long limit) {
        return db.select(
                        VAULT.VAULT_ID,
                        VAULT.KEY_CHECK,
                        VAULT.USED_BYTES,
                        DSL.coalesce(VAULT.QUOTA, limit))
                .from(VAULT)
                .where(VAULT.OWNER_ID.eq(owner))
                .fetchOptional(org.jooq.Records.mapping(VaultReader.Snapshot::new))
                .orElseThrow(Failure::missing);
    }
}
