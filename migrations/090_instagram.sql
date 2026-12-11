-- The signed app endpoint can resolve an Instagram account before we enter
-- a tenant transaction. No tokens or event contents are in this directory.
create table instagram_routes (
  account text primary key check (account ~ '^[0-9]{1,40}$'),
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  connection_id uuid not null unique,
  foreign key (workspace_id,connection_id) references connections(workspace_id,id) on delete cascade
);
alter table instagram_routes enable row level security;
grant select on instagram_routes to ownvero_server;
create policy route_webhooks on instagram_routes for select to ownvero_server using(true);

create table instagram_rules (
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  connection_id uuid primary key,
  revision uuid not null default gen_random_uuid(),
  enabled_at timestamptz,
  keyword text not null,
  message text not null,
  link text not null,
  public_reply text not null default '',
  foreign key(workspace_id,connection_id) references connections(workspace_id,id) on delete cascade
);

create table instagram_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  connection_id uuid not null,
  message_id uuid,
  comment_id text,
  kind text not null,
  status text not null,
  detail text not null default '',
  provider_id text,
  retry_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (workspace_id, connection_id) references connections(workspace_id,id) on delete cascade
);
create index instagram_history on instagram_activity(workspace_id, connection_id, created_at desc, id desc);
create index instagram_attempt on instagram_activity(workspace_id, message_id, kind);
-- Persist a public send intent separately from the private inbox message.
create table instagram_public (
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  message_id uuid primary key,
  kind text not null check(kind in ('public','fallback')),
  status text not null default 'queued',
  foreign key(workspace_id,message_id) references messages(workspace_id,id) on delete cascade
);
