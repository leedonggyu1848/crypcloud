-- Stop pre-V16 writers before upgrading. Keep existing cursors, tombstones and index_boundary.
drop trigger entry_index_updates on entry;
drop trigger entry_index on entry;
drop trigger folder_index on folder;
drop trigger original_index on original;
drop function mark_entry_updates();
drop function mark_index_change();
