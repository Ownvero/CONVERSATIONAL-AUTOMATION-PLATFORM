-- Jobs contain an opaque local id. Approved data is sealed until dispatch and
-- cleared even when the provider returns an ambiguous result.
create unique index integrations_tenant_id on integrations(workspace_id,id);
create table integration_handoffs(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 integration_id uuid not null,
 foreign key(workspace_id,integration_id) references integrations(workspace_id,id) on delete cascade,
 contact_id uuid not null,
 foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
 approved_by uuid references users on delete set null,
 request_id uuid not null,
 unique(workspace_id,integration_id,request_id),
 version smallint not null default 1 check(version=1),
 fingerprint text not null,
 ciphertext text not null,
 status text not null default 'queued' check(status in ('queued','cancelled','accepted','rejected','uncertain')),
 remote_id text,
 remote_state text,
 result_digest text,
 reviewed_by uuid references users on delete set null,
 created_at timestamptz not null default now(),
 checked_at timestamptz
);
create index handoffs_recent on integration_handoffs(workspace_id,created_at desc);
create index handoffs_contact on integration_handoffs(workspace_id,contact_id);
