-- Folder lookups constrain both columns. Putting folder_id first also covers
-- foreign-key checks when deleting a folder, without a second folder index.
create index entry_by_folder on entry(folder_id, owner_id, trashed, modified desc, id);
drop index entry_listing;
drop index entry_folder;

-- Moving a live file should not rewrite a trash retention index.
create index entry_trash_expiry on entry(owner_id, trashed) where trashed is not null;
drop index entry_expiry;
