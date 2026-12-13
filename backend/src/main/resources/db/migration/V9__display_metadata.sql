-- Inline, bounded payload: entry.id is the parent and entry.owner_id is the owner.
-- Existing names remain authoritative without rewriting any ciphertext.
alter table entry add column metadata_id uuid unique;
alter table entry add column metadata_revision bigint not null default 0;
alter table entry add constraint display_identity check (
    (metadata_id is null and metadata_revision = 0) or
    (metadata_id is not null and metadata_revision > 0)
);
