package io.crypcloud.library.query.folder;

import static io.crypdb.Tables.FOLDER;

import io.crypcloud.library.domain.Directory;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.springframework.stereotype.Repository;

@Repository
class FolderViews {
    private final DSLContext db;

    FolderViews(DSLContext db) {
        this.db = db;
    }

    boolean active(String owner, UUID folder) {
        return db.fetchExists(
                FOLDER,
                FOLDER.OWNER_ID
                        .eq(owner)
                        .and(FOLDER.ID.eq(folder))
                        .and(FOLDER.TRASH_ROOT.isNull()));
    }

    List<Directory> directories(String owner) {
        var f = FOLDER;
        return db.select(
                        f.ID,
                        f.PARENT_ID,
                        f.NAME,
                        f.REVISION,
                        f.TRASH_ROOT.isNotNull(),
                        f.SEALED_NAME)
                .from(f)
                .where(f.OWNER_ID.eq(owner))
                .and(f.TRASH_ROOT.isNull().or(f.ID.eq(f.TRASH_ROOT)))
                .fetch(Records.mapping(Directory::new));
    }
}
