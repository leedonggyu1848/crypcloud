alter table vault add column quota bigint check(quota >= 0);
create table account (
 account_id uuid primary key,
 owner_id varchar(100) not null unique references vault,
 login_id varchar(32) not null unique,
 password_hash varchar(255) not null,
 account_role varchar(10) not null check(account_role in ('ADMIN','USER')),
 status varchar(10) not null check(status in ('ACTIVE','SUSPENDED')),
 created_at timestamp with time zone not null default current_timestamp,
 last_login_at timestamp with time zone,
 revision bigint default 0 not null,
 generation bigint default 0 not null
);
create table account_audit (
 id uuid primary key, at_time timestamp with time zone not null default current_timestamp,
 actor varchar(32) not null, target varchar(32) not null, action varchar(32) not null,
 prior varchar(128) not null, resulting varchar(128) not null,
 reason varchar(240) not null, result varchar(16) not null
);
create index audit_recent on account_audit(at_time);
create table usage_start (started timestamp with time zone not null);
insert into usage_start values(current_timestamp);
create table usage_day (
 owner_id varchar(100) not null, recorded date not null,
 uploads bigint default 0 not null, transferred bigint default 0 not null,
 primary key(owner_id, recorded)
);
create index usage_period on usage_day(recorded);
