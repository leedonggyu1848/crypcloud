package io.crypcloud.library.query.file;

import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.FOLDER;
import static io.crypdb.Tables.ORIGINAL;

import io.crypcloud.library.OriginalState;
import io.crypcloud.vault.ManifestFormat;
import io.crypcloud.vault.Mode;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Records;
import org.jooq.SQLDialect;
import org.jooq.Table;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

@Repository
public class LibraryQueries {
    private static final int PAGE_SIZE = 200;
    private final DSLContext db;

    LibraryQueries(DSLContext db) {
        this.db = db;
    }

    private Condition scope(String owner, UUID folder, Boolean trash) {
        var e = ENTRY;
        Condition filter = e.OWNER_ID.eq(owner).and(e.CURRENT_ID.isNotNull());
        if (Boolean.TRUE.equals(trash)) filter = filter.and(e.TRASHED.isNotNull());
        else if (trash != null || folder != null)
            filter =
                    filter.and(e.TRASHED.isNull())
                            .and(folder == null ? e.FOLDER_ID.isNull() : e.FOLDER_ID.eq(folder));
        if (!Boolean.FALSE.equals(trash))
            filter =
                    filter.andNotExists(
                            DSL.selectOne()
                                    .from(FOLDER)
                                    .where(FOLDER.ID.eq(e.FOLDER_ID))
                                    .and(FOLDER.TRASH_ROOT.isNotNull()));
        return filter;
    }

    List<Library.Item> browse(
            String owner, UUID folder, Boolean trash, OffsetDateTime before, UUID after) {
        var filter = scope(owner, folder, trash);
        if (before != null)
            filter =
                    filter.and(ENTRY.MODIFIED.le(before))
                            .and(ENTRY.MODIFIED.lt(before).or(ENTRY.ID.gt(after)));
        // Bound the page before joining original and playback metadata.
        var page =
                DSL.selectFrom(ENTRY)
                        .where(filter)
                        .orderBy(ENTRY.MODIFIED.desc(), ENTRY.ID)
                        .limit(PAGE_SIZE)
                        .asTable("page");
        return project(page, pageOriginal(page));
    }

    public List<Library.Item> indexRows(String owner, List<UUID> ids) {
        if (ids.isEmpty()) return List.of();
        return project(
                DSL.selectFrom(ENTRY)
                        .where(scope(owner, null, null))
                        .and(ENTRY.ID.in(ids))
                        .asTable("page"),
                ORIGINAL);
    }

    private Table<?> pageOriginal(Table<?> page) {
        var o = ORIGINAL;
        if (db.dialect().family() != SQLDialect.POSTGRES) return o;
        // Only load the current primary key for each of the at most 200 page rows.
        // The index sync path can use a larger set and retains a normal join.
        return DSL.lateral(
                        DSL.select(
                                        o.ID,
                                        o.OWNER_ID,
                                        o.MODE,
                                        o.SIZE_BYTES,
                                        o.MIME,
                                        o.MANIFEST,
                                        o.THUMBNAIL_BYTES,
                                        o.STATE)
                                .from(o)
                                .where(o.ID.eq(page.field(ENTRY.CURRENT_ID)))
                                .limit(DSL.inline(1)))
                .as(o.getUnqualifiedName());
    }

    private List<Library.Item> project(Table<?> page, Table<?> originals) {
        var o = ORIGINAL;
        var p = ORIGINAL.as("playback");
        var r = ORIGINAL.as("rendition");
        var active = OriginalState.ACTIVE.name();
        var renditions =
                DSL.exists(
                        DSL.selectOne()
                                .from(r)
                                .where(r.SOURCE_ID.eq(o.ID))
                                .and(r.OWNER_ID.eq(page.field(ENTRY.OWNER_ID)))
                                .and(r.STATE.eq(active))
                                .and(r.PLAYBACK_HEIGHT.isNotNull()));
        return db.select(
                        page.field(ENTRY.ID),
                        page.field(ENTRY.FOLDER_ID),
                        page.field(ENTRY.NAME),
                        o.ID,
                        page.field(ENTRY.REVISION),
                        o.MODE.convertFrom(Mode.class, Mode::valueOf),
                        o.SIZE_BYTES,
                        o.MIME,
                        // Project only the sealed m2 header; the key-plan body stays out of
                        // listings.
                        DSL.when(
                                o.MODE.eq(Mode.ENCRYPTED.name())
                                        .and(o.MANIFEST.startsWith(ManifestFormat.PREFIX)),
                                DSL.substring(
                                        o.MANIFEST,
                                        ManifestFormat.SQL_HEADER_START,
                                        ManifestFormat.SEALED_HEADER_LENGTH)),
                        o.THUMBNAIL_BYTES.gt(0),
                        page.field(ENTRY.MODIFIED),
                        page.field(ENTRY.TRASHED),
                        p.ID,
                        renditions,
                        page.field(ENTRY.FAVORITE),
                        page.field(ENTRY.METADATA_ID),
                        page.field(ENTRY.METADATA_REVISION))
                .from(page)
                .join(originals)
                .on(o.ID.eq(page.field(ENTRY.CURRENT_ID)))
                .and(o.OWNER_ID.eq(page.field(ENTRY.OWNER_ID)))
                .leftJoin(p)
                .on(p.SOURCE_ID.eq(o.ID))
                .and(p.STATE.eq(active))
                .and(p.OWNER_ID.eq(page.field(ENTRY.OWNER_ID)))
                .and(p.PLAYBACK_HEIGHT.isNull())
                .where(o.STATE.eq(active))
                .orderBy(
                        Objects.requireNonNull(page.field(ENTRY.MODIFIED)).desc(),
                        page.field(ENTRY.ID))
                .fetch(Records.mapping(Library.Item::new));
    }
}
