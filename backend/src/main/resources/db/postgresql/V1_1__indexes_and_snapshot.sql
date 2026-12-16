create index entry_trash_expiry on entry(owner_id, trashed) where trashed is not null;
create index original_renditions on original(source_id, owner_id, state)
    where playback_height is not null;
create index directory_delta on index_change(owner_id, changed) where directory;

-- Transactions can commit out of XID order. Replay from the oldest open XID, inclusive.
create or replace view index_boundary as
select pg_snapshot_xmin(pg_current_snapshot())::text::bigint as low_water;
