create index directory_delta on index_change(owner_id, changed) where directory;
-- Transactions can commit out of XID order. Replay from the oldest open XID, inclusive.
create or replace view index_boundary as
select pg_snapshot_xmin(pg_current_snapshot())::text::bigint as low_water;

create function mark_index_change() returns trigger language plpgsql as $$
declare
    target uuid;
    account varchar(100);
    gone boolean := tg_op = 'DELETE';
begin
    if tg_table_name = 'original' then
        -- Only playback publication/retirement and thumbnail changes affect search.
        if tg_op = 'DELETE' then
            if old.source_id is null or old.state <> 'ACTIVE' then return null; end if;
            account := old.owner_id;
            target := old.entry_id;
        else
            if new.source_id is null then
                if tg_op = 'INSERT' or new.thumbnail_bytes = old.thumbnail_bytes then return null; end if;
            elsif new.state <> 'ACTIVE' and (tg_op = 'INSERT' or old.state <> 'ACTIVE') then
                return null;
            end if;
            account := new.owner_id;
            target := new.entry_id;
        end if;
        gone := false;
    elsif gone then
        account := old.owner_id;
        target := old.id;
    else
        if tg_table_name = 'entry' then
            if new.current_id is null then
                if tg_op = 'INSERT' or old.current_id is null then return null; end if;
                gone := true;
            end if;
        end if;
        account := new.owner_id;
        target := new.id;
    end if;
    insert into index_change(owner_id,object_id,directory,changed,removed)
    values (account,target,tg_table_name = 'folder',pg_current_xact_id()::text::bigint,gone)
    on conflict (owner_id,object_id,directory) do update
    set changed = excluded.changed, removed = excluded.removed;
    return null;
end $$;

create trigger entry_index after insert or delete on entry
    for each row execute function mark_index_change();
create trigger folder_index after insert or update or delete on folder
    for each row execute function mark_index_change();
create trigger original_index after insert or update of state,thumbnail_bytes or delete on original
    for each row execute function mark_index_change();

-- Batch commands update many entries in a single statement.
create function mark_entry_updates() returns trigger language plpgsql as $$
begin
    insert into index_change(owner_id,object_id,directory,changed,removed)
    select owner_id,id,false,pg_current_xact_id()::text::bigint,current_id is null
    from touched
    on conflict (owner_id,object_id,directory) do update
    set changed = excluded.changed, removed = excluded.removed;
    return null;
end $$;
create trigger entry_index_updates after update on entry referencing new table as touched
    for each statement execute function mark_entry_updates();
