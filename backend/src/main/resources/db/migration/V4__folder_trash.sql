alter table folder add column trash_root uuid;
alter table folder add column trashed timestamp with time zone;
create index folder_trash on folder(owner_id,trash_root);
