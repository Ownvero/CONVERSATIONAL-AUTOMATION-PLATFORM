-- New controls default to existing behaviour. An empty channel list denies every
-- channel. Zero monthly tokens keeps local rules and exact quotations available.
alter table ai_agents
  add column purpose text not null default '',
  add column channels text[],
  add column monthly_limit int check (monthly_limit between 0 and 1000000000),
  add column revision int not null default 1,
  add unique(workspace_id,id);

-- Keep usage even if an agent is removed. Agent IDs are generated server-side.
alter table ai_usage add column agent_id uuid;
create index ai_usage_agent on ai_usage(workspace_id,agent_id,created_at desc)
  where agent_id is not null;

alter table ai_sources add column revision int not null default 1;
create table ai_source_versions (
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  source_id uuid not null,
  revision int not null,
  kind text not null,
  title text not null,
  body text not null,
  url text not null,
  saved_at timestamptz not null,
  primary key(workspace_id,source_id,revision),
  foreign key(workspace_id,source_id) references ai_sources(workspace_id,id) on delete cascade
);

-- Snapshot the pre-upgrade source too. A revision is never used for retrieval
-- until an editor explicitly restores it as a new, validated source revision.
insert into ai_source_versions (workspace_id,source_id,revision,kind,title,body,url,saved_at)
select workspace_id,id,revision,kind,title,body,url,updated_at from ai_sources;

create table ai_cases (
  workspace_id uuid not null default current_setting('app.wid')::uuid,
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null,
  task text not null,
  channel text not null,
  prompt text not null,
  expected text, -- null expects a handoff
  created_at timestamptz not null default now(),
  foreign key(workspace_id,agent_id) references ai_agents(workspace_id,id) on delete cascade
);
create index ai_case_agent on ai_cases(workspace_id,agent_id,created_at);
