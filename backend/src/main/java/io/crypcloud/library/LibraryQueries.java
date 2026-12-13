package io.crypcloud.library;

import io.crypcloud.vault.Mode;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

@Repository
class LibraryQueries {
    private final DSLContext db;

    LibraryQueries(DSLContext db) {
        this.db = db;
    }

    List<Library.Item> browse(
            String owner, UUID folder, Boolean trash, OffsetDateTime before, UUID after) {
        var params = new java.util.ArrayList<Object>();
        params.add(owner);
        String scope = "";
        if (Boolean.TRUE.equals(trash)) scope = " and e.trashed is not null";
        else if (trash != null || folder != null) {
            scope = " and e.trashed is null and e.folder_id ";
            if (folder == null) scope += "is null";
            else {
                scope += "=?";
                params.add(folder);
            }
        }
        if (!Boolean.FALSE.equals(trash))
            scope +=
                    " and not exists(select 1 from folder f where f.id=e.folder_id and f.trash_root is not null)";
        if (before != null) {
            scope += " and e.modified<=? and (e.modified<? or e.id>?)";
            params.add(before);
            params.add(before);
            params.add(after);
        }
        // Limit the published entries before joining their original and optional playback.
        // Folder deletion sets trashed on every descendant in the same transaction.
        String page =
                "select e.* from entry e where e.owner_id=? and e.current_id is not null"
                        + scope
                        + " order by e.modified desc,e.id limit 200";
        return db.fetch(
                        """
select e.id, e.folder_id, e.name, o.id as version, e.revision, o.mode, o.size_bytes as size,
       o.mime, (o.thumbnail_bytes > 0) as thumbnail, e.modified, e.trashed, p.id,
       exists(select 1 from original r where r.source_id=o.id and r.owner_id=e.owner_id
              and r.state='ACTIVE' and r.playback_height is not null),
       e.favorite, e.metadata_id, e.metadata_revision
from (__page__) e join original o on o.id=e.current_id and o.owner_id=e.owner_id
left join original p on p.source_id=o.id and p.state='ACTIVE' and p.owner_id=e.owner_id and p.playback_height is null
where o.state='ACTIVE' order by e.modified desc,e.id
"""
                                .replace("__page__", page),
                        params.toArray())
                .map(
                        r ->
                                new Library.Item(
                                        r.get(0, UUID.class),
                                        r.get(1, UUID.class),
                                        r.get(2, String.class),
                                        r.get(3, UUID.class),
                                        r.get(4, Long.class),
                                        Mode.valueOf(r.get(5, String.class)),
                                        r.get(6, Long.class),
                                        r.get(7, String.class),
                                        r.get(8, Boolean.class),
                                        r.get(9, OffsetDateTime.class),
                                        r.get(10, OffsetDateTime.class),
                                        r.get(11, UUID.class),
                                        r.get(12, Boolean.class),
                                        r.get(13, Boolean.class),
                                        r.get(14, UUID.class),
                                        r.get(15, Long.class)));
    }

    Mode mode(Entry item) {
        return Mode.valueOf(
                db.fetchSingle(
                                "select mode from original where owner_id=? and entry_id=? and id=? and state='ACTIVE'",
                                item.ownerId,
                                item.id,
                                item.currentId)
                        .get(0, String.class));
    }

    List<UUID> move(String owner, UUID folder, List<Library.Revision> files) {
        var batch =
                db.batch(
                        "update entry set folder_id=?,modified=current_timestamp,revision=revision+1 where owner_id=? and id=? and revision=? and current_id is not null and trashed is null");
        for (var file : files) batch = batch.bind(folder, owner, file.id(), file.revision());
        int[] counts = batch.execute();
        var failed = new java.util.ArrayList<UUID>();
        for (int i = 0; i < counts.length; i++) if (counts[i] != 1) failed.add(files.get(i).id());
        return failed;
    }

    void trashBatch(String owner, List<Library.Revision> files, boolean restore) {
        var batch =
                db.batch(
                        "update entry set trashed=cast(? as timestamp with time zone), revision=revision+1 where owner_id=? and id=? and revision=? and current_id is not null and trashed is "
                                + (restore ? "not null" : "null")
                                + " and (folder_id is null or folder_id in (select id from folder where owner_id=? and trash_root is null))");
        var time = restore ? null : OffsetDateTime.now();
        for (var file : files) batch = batch.bind(time, owner, file.id(), file.revision(), owner);
        for (int count : batch.execute()) Library.require(count == 1);
    }

    long quota(String owner, long fallback) {
        return db.fetch(
                        "select coalesce(quota,cast(? as bigint)) from vault where owner_id=?",
                        fallback,
                        owner)
                .getFirst()
                .get(0, Long.class);
    }

    long used(String owner) {
        return db.fetch("select used_bytes from vault where owner_id=?", owner)
                .getFirst()
                .get(0, Long.class);
    }

    void reserve(String owner, long bytes, long limit) {
        Library.require(
                db.execute(
                                "update vault set used_bytes=used_bytes+? where owner_id=? and used_bytes<=coalesce(quota,cast(? as bigint))-?",
                                bytes,
                                owner,
                                limit,
                                bytes)
                        == 1);
    }
}
