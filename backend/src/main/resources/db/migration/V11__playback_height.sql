-- NULL preserves the original single-copy format and its encryption scopes.
alter table original add column playback_height integer;
alter table original add constraint playback_height_valid check (
    playback_height is null or (source_id is not null and playback_height in (360, 720, 1080))
);
