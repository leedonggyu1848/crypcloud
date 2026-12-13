-- A page probes only non-null heights. Keep bare originals out of this index.
create index original_renditions on original(source_id, owner_id, state)
    where playback_height is not null;
-- entry_listing has the same (owner_id, folder_id, trashed) leading columns.
drop index entry_children;
