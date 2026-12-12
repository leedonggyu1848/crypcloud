create table vault (
  owner_id varchar(100) primary key,
  vault_id uuid not null unique,
  key_check varchar(1024)
);
create table folder (
  id uuid primary key,
  owner_id varchar(100) not null references vault,
  parent_id uuid references folder,
  name varchar(255) not null,
  revision bigint not null
);
create index folder_children on folder(owner_id,parent_id);
create table entry (
  id uuid primary key,
  owner_id varchar(100) not null references vault,
  folder_id uuid references folder,
  name varchar(2048) not null,
  current_id uuid,
  trashed timestamp with time zone,
  modified timestamp with time zone not null,
  revision bigint not null
);
create index entry_children on entry(owner_id,folder_id,trashed);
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
  thumbnail_bytes integer not null
);
create index original_cleanup on original(state,expires);
create index original_entry on original(entry_id);
create table part (
  id uuid primary key,
  original_id uuid not null references original,
  ordinal integer not null,
  digest varchar(64) not null,
  unique(original_id,ordinal)
);
