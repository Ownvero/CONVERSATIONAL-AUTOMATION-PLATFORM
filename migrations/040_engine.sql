-- Draft edits use optimistic concurrency. Versions and their direct dependencies
-- are immutable, including versions referenced by a sleeping execution.
create table flows (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  name text not null,
  revision integer not null default 1,
  version integer not null default 0,
  draft jsonb not null,
  status text not null default 'draft' check (status in ('draft','live','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,id)
);

create table flow_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  flow_id uuid not null,
  version integer not null check (version>0),
  graph jsonb not null,
  bindings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique(workspace_id,flow_id,version),
  foreign key(workspace_id,flow_id) references flows(workspace_id,id) on delete cascade
);
create function prevent_flow_version_update() returns trigger language plpgsql as $$
begin
  raise exception 'Workflow versions are immutable';
end;
$$;
create trigger immutable_versions before update on flow_versions
  for each row execute function prevent_flow_version_update();

-- A single receipt gates both reply consumption and new workflow starts.
create table flow_receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id,fingerprint)
);
create index flow_receipts_contact_idx on flow_receipts(contact_id);

create table flow_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  flow_id uuid not null,
  version integer not null,
  contact_id uuid not null references contacts(id) on delete cascade,
  identity_id uuid references identities(id) on delete set null,
  conversation_id uuid references conversations(id) on delete set null,
  correlation text not null,
  replay_of uuid,
  event jsonb not null,
  status text not null check (status in ('running','waiting','sleeping','paused','completed','failed','cancelled')),
  prior_status text,
  pause_reason text,
  node_id text not null,
  stack jsonb not null default '[]',
  vars jsonb not null default '{}',
  -- Each new continuation invalidates previous job tickets, including timers.
  ticket integer not null default 0,
  step_count integer not null default 0,
  due_at timestamptz,
  error jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,id),
  unique(workspace_id,flow_id,correlation),
  foreign key(workspace_id,flow_id,version) references flow_versions(workspace_id,flow_id,version) on delete cascade
);
create index flow_runs_history_idx on flow_runs(workspace_id,flow_id,created_at desc);
create index flow_runs_wait_idx on flow_runs(workspace_id,identity_id) where status='waiting';
create index flow_runs_contact_idx on flow_runs(contact_id);
create index flow_runs_conversation_idx on flow_runs(conversation_id);

create table flow_steps (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  run_id uuid not null,
  seq integer not null,
  flow_id uuid not null,
  version integer not null,
  node_id text not null,
  kind text not null,
  port text not null,
  detail text not null default '',
  created_at timestamptz not null default now(),
  unique(workspace_id,run_id,seq),
  foreign key(workspace_id,run_id) references flow_runs(workspace_id,id) on delete cascade
);

-- The marker survives rollback or process death after a remote POST.
create table flow_dispatches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  run_id uuid not null,
  seq integer not null,
  status text not null default 'sending' check (status in ('sending','settled','uncertain')),
  created_at timestamptz not null default now(),
  unique(workspace_id,run_id,seq),
  foreign key(workspace_id,run_id) references flow_runs(workspace_id,id) on delete cascade
);
