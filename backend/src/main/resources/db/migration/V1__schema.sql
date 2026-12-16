create table vault (
  owner_id varchar(100) primary key,
  vault_id uuid not null unique,
  key_check varchar(1024),
  used_bytes bigint default 0 not null check(used_bytes >= 0),
  quota bigint check(quota >= 0)
);

create table folder (
  id uuid primary key,
  owner_id varchar(100) not null references vault,
  parent_id uuid references folder,
  name varchar(255) not null,
  revision bigint not null,
  trash_root uuid,
  trashed timestamp with time zone,
  sealed_name varchar(2048)
);
create index folder_children on folder(owner_id, parent_id);
create index folder_trash on folder(owner_id, trash_root);
create index folder_expiry on folder(owner_id, trashed);

create table entry (
  id uuid primary key,
  owner_id varchar(100) not null references vault,
  folder_id uuid references folder,
  name varchar(2048) not null,
  current_id uuid,
  trashed timestamp with time zone,
  modified timestamp with time zone not null,
  revision bigint not null,
  favorite boolean not null default false,
  metadata_id uuid unique,
  metadata_revision bigint not null default 0,
  constraint display_identity check (
    (metadata_id is null and metadata_revision = 0) or
    (metadata_id is not null and metadata_revision > 0)
  )
);
create index entry_by_folder on entry(folder_id, owner_id, trashed, modified desc, id);
create index entry_recent on entry(owner_id, modified desc, id);

create table original (
  id uuid primary key,
  owner_id varchar(100) not null references vault,
  entry_id uuid not null references entry,
  expected bigint not null,
  mode varchar(32) not null,
  size_bytes bigint not null,
  mime varchar(150) not null,
  name varchar(2048) not null,
  state varchar(32) not null,
  manifest text,
  expires timestamp with time zone,
  thumbnail_bytes integer not null,
  source_id uuid,
  segment_count integer,
  playback_height integer,
  operation_id uuid,
  constraint playback_height_valid check (
    playback_height is null or (source_id is not null and playback_height in (360, 720, 1080))
  )
);
create index original_cleanup on original(state, expires);
create index original_entry on original(entry_id);
create index playback_source on original(source_id, state);
create index original_owner_expiry on original(owner_id, expires);

create table part (
  id uuid primary key,
  original_id uuid not null references original,
  ordinal integer not null,
  digest varchar(64) not null,
  unique(original_id, ordinal)
);

create table staged_object (
  id uuid primary key,
  expires timestamp with time zone not null
);
create index staged_expiry on staged_object(expires);

create table account (
  account_id uuid primary key,
  owner_id varchar(100) not null unique references vault,
  login_id varchar(32) not null unique,
  password_hash varchar(255) not null,
  account_role varchar(10) not null check(account_role in ('ADMIN', 'USER')),
  status varchar(10) not null check(status in ('ACTIVE', 'SUSPENDED')),
  created_at timestamp with time zone not null default current_timestamp,
  last_login_at timestamp with time zone,
  revision bigint default 0 not null,
  generation bigint default 0 not null
);

create table account_audit (
  id uuid primary key,
  at_time timestamp with time zone not null default current_timestamp,
  actor varchar(32) not null,
  target varchar(32) not null,
  action varchar(32) not null,
  prior varchar(128) not null,
  resulting varchar(128) not null,
  reason varchar(240) not null,
  result varchar(16) not null
);
create index audit_recent on account_audit(at_time);

create table usage_start (started timestamp with time zone not null);
insert into usage_start values(current_timestamp);

create table usage_day (
  owner_id varchar(100) not null,
  recorded date not null,
  uploads bigint default 0 not null,
  transferred bigint default 0 not null,
  primary key(owner_id, recorded)
);
create index usage_period on usage_day(recorded);

create table index_change (
  owner_id varchar(100) not null,
  object_id uuid not null,
  directory boolean not null,
  changed bigint not null,
  removed boolean not null,
  primary key (owner_id, object_id, directory)
);
create index index_delta on index_change(owner_id, changed);

-- H2 and jOOQ need the same view shape as PostgreSQL.
create view index_boundary as select cast(0 as bigint) as low_water;
