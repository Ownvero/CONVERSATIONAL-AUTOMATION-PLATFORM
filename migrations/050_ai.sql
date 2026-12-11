-- The gateway starts offline. Secrets are encrypted in the application.
create table ai_gateways (
  workspace_id uuid primary key default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  enabled boolean not null default false,
  monthly_limit integer not null default 100000 check (monthly_limit between 1 and 1000000000),
  providers jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

create table ai_usage (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  task text not null,
  provider text not null,
  model text not null,
  tokens integer not null check(tokens >= 0),
  status text not null check(status in ('reserved','ok','estimated','rejected','failed','blocked')),
  created_at timestamptz not null default now()
);
create index ai_usage_period on ai_usage(workspace_id,created_at desc);

create table ai_agents (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  name text not null,
  instructions text not null default '',
  tasks text[] not null check(cardinality(tasks)>0),
  keywords text[] not null default '{}',
  grounded boolean not null default true,
  -- null follows all workspace knowledge, {} explicitly permits no sources.
  source_ids uuid[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,name)
);

create table ai_sources (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  title text not null,
  kind text not null check(kind in ('faq','document','website')),
  url text not null default '',
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,id)
);

create table ai_chunks (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  source_id uuid not null,
  seq integer not null,
  body text not null,
  terms text[] not null,
  primary key(workspace_id,source_id,seq),
  foreign key(workspace_id,source_id) references ai_sources(workspace_id,id) on delete cascade
);
create index ai_chunks_terms on ai_chunks using gin(terms);
-- Optional pgvector acceleration, without granting CREATE EXTENSION to the app.
do $$
begin
  if exists (select 1 from pg_extension where extname='vector') then
    alter table ai_chunks add column embedding vector(384);
  end if;
end $$;
