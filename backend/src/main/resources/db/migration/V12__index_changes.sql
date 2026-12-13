-- Only the last change per object is needed, including removed IDs.
create table index_change (
    owner_id varchar(100) not null,
    object_id uuid not null,
    directory boolean not null,
    changed bigint not null,
    removed boolean not null,
    primary key (owner_id, object_id, directory)
);
create index index_delta on index_change(owner_id, changed);
insert into index_change select owner_id, id, false, 0, false from entry where current_id is not null;
insert into index_change select owner_id, id, true, 0, false from folder;
-- Portable schema for the jOOQ generator. PostgreSQL supplies the live snapshot boundary.
create view index_boundary as select cast(0 as bigint) as low_water;
