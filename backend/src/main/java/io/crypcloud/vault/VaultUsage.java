package io.crypcloud.vault;

import static io.crypdb.Tables.VAULT;

import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.jooq.impl.DSL;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

@Repository
class VaultUsage {
    private final DSLContext db;

    VaultUsage(DSLContext db) {
        this.db = db;
    }

    void initialize(String owner) {
        try {
            db.insertInto(VAULT, VAULT.OWNER_ID, VAULT.VAULT_ID)
                    .values(owner, UUID.randomUUID())
                    .onConflict(VAULT.OWNER_ID)
                    .doNothing()
                    .execute();
        } catch (DuplicateKeyException race) {
            // Concurrent H2 MERGE can lose the insert. Only accept the requested key.
            if (!db.fetchExists(VAULT, VAULT.OWNER_ID.eq(owner))) throw race;
        }
    }

    Vaults.Capacity capacity(String owner, long fallback) {
        return db.select(VAULT.USED_BYTES, DSL.coalesce(VAULT.QUOTA, fallback))
                .from(VAULT)
                .where(VAULT.OWNER_ID.eq(owner))
                .fetchSingle(Records.mapping(Vaults.Capacity::new));
    }

    boolean reserve(String owner, StorageBytes bytes, long limit) {
        return db.update(VAULT)
                        .set(VAULT.USED_BYTES, VAULT.USED_BYTES.plus(bytes.value()))
                        .where(VAULT.OWNER_ID.eq(owner))
                        .and(
                                VAULT.USED_BYTES.le(
                                        DSL.coalesce(VAULT.QUOTA, limit).minus(bytes.value())))
                        .execute()
                == 1;
    }

    void release(String owner, StorageBytes bytes) {
        db.update(VAULT)
                .set(VAULT.USED_BYTES, VAULT.USED_BYTES.minus(bytes.value()))
                .where(VAULT.OWNER_ID.eq(owner))
                .execute();
    }
}
