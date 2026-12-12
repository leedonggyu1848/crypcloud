alter table original add column source_id uuid;
alter table original add column segment_count integer;
create index playback_source on original(source_id, state);
