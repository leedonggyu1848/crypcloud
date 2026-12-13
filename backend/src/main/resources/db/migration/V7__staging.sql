create table staged_object(id uuid primary key, expires timestamp with time zone not null);
create index staged_expiry on staged_object(expires);
