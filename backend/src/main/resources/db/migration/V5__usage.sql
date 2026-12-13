alter table vault add column used_bytes bigint default 0 not null check(used_bytes>=0);
update vault v set used_bytes=(select coalesce(sum(size_bytes + thumbnail_bytes +
    case when mode='ENCRYPTED' and source_id is null then 16 * ceil(size_bytes / 4194304.0) else 0 end),0)
from original where owner_id=v.owner_id);
