package io.crypcloud.library.persistence;

import static io.crypdb.Tables.FOLDER;

import io.crypcloud.domain.Failure;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class FolderPath {
    private final DSLContext db;

    FolderPath(DSLContext db) {
        this.db = db;
    }

    public void validate(String owner, UUID target, UUID parent) {
        if (parent == null) return;
        var f = FOLDER;
        var path = DSL.name("ancestors");
        var next =
                DSL.field(path.append(f.PARENT_ID.getUnqualifiedName()), f.PARENT_ID.getDataType());
        var active = f.OWNER_ID.eq(owner).and(f.TRASH_ROOT.isNull());
        // UNION also terminates on a corrupt cycle. Require the path to reach an active root.
        var ancestors =
                path.fields(f.ID.getName(), f.PARENT_ID.getName())
                        .as(
                                DSL.select(f.ID, f.PARENT_ID)
                                        .from(f)
                                        .where(active)
                                        .and(f.ID.eq(parent))
                                        .union(
                                                DSL.select(f.ID, f.PARENT_ID)
                                                        .from(f)
                                                        .join(DSL.table(path))
                                                        .on(f.ID.eq(next))
                                                        .where(active)));
        var rows = db.withRecursive(ancestors).selectFrom(ancestors).fetch();
        Failure.require(rows.stream().noneMatch(row -> row.value1().equals(target)));
        if (rows.stream().noneMatch(row -> row.value2() == null)) throw Failure.missing();
    }
}
