-- V1 Account Security (MFA, recovery codes, password resets, expiring API keys,
-- session metadata) and Unified Inbox extensions (saved views, mentions, SLA).

alter table users
  add column if not exists mfa_secret text not null default '',
  add column if not exists mfa_enabled boolean not null default false,
  add column if not exists mfa_enrolled_at timestamptz;

create table if not exists user_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  digest text not null unique,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists user_recovery_codes_user_idx on user_recovery_codes(user_id) where used_at is null;

create table if not exists password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  digest text not null unique,
  issued_by uuid references users(id) on delete set null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists password_resets_user_idx on password_resets(user_id, expires_at);

alter table sessions
  add column if not exists user_agent text not null default '',
  add column if not exists ip_hint text not null default '',
  add column if not exists last_seen_at timestamptz not null default now();

alter table api_keys
  add column if not exists expires_at timestamptz,
  add column if not exists last_used_at timestamptz;

grant update(mfa_secret, mfa_enabled, mfa_enrolled_at) on users to ownvero_server;
grant select, insert, update, delete on user_recovery_codes to ownvero_server;
grant select, insert, update, delete on password_resets to ownvero_server;
grant update(last_used_at) on api_keys to ownvero_server;

alter table user_recovery_codes enable row level security;
drop policy if exists server_access on user_recovery_codes;
create policy server_access on user_recovery_codes to ownvero_server using (true) with check (true);

alter table password_resets enable row level security;
drop policy if exists server_access on password_resets;
create policy server_access on password_resets to ownvero_server using (true) with check (true);

-- Saved inbox views and folders (tenant-scoped; migrate.ts applies tenant_guard RLS).
create table if not exists inbox_views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete cascade,
  name text not null,
  folder text not null default '',
  filters jsonb not null default '{}',
  shared boolean not null default false,
  created_at timestamptz not null default now(),
  unique(workspace_id, name)
);
create index if not exists inbox_views_workspace_idx on inbox_views(workspace_id, shared, user_id);

-- Internal note @mentions (never exposed externally; tenant-scoped).
create table if not exists inbox_mentions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  conversation_id uuid not null,
  message_id uuid not null,
  mentioned_user_id uuid not null references users(id) on delete cascade,
  author_id uuid references users(id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, conversation_id) references conversations(workspace_id, id) on delete cascade,
  foreign key (workspace_id, message_id) references messages(workspace_id, id) on delete cascade,
  unique(workspace_id, message_id, mentioned_user_id)
);
create index if not exists inbox_mentions_user_idx on inbox_mentions(workspace_id, mentioned_user_id, read_at);

alter table conversations
  add column if not exists folder text not null default '',
  add column if not exists sla_due_at timestamptz,
  add column if not exists sla_breached boolean not null default false;
create index if not exists conversations_folder_idx on conversations(workspace_id, folder) where folder <> '';
