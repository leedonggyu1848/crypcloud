create index original_owner_expiry on original(owner_id,expires);
create index entry_expiry on entry(owner_id,trashed);
create index folder_expiry on folder(owner_id,trashed);
create index entry_folder on entry(folder_id);
create index entry_listing on entry(owner_id,folder_id,trashed,modified desc,id);
create index entry_recent on entry(owner_id,modified desc,id);
