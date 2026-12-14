-- Keeping stage names and criteria on the pipeline preserves a stable scorecard
-- across edits. A new framework can coexist with opportunities in the old one.
create table sales_pipelines (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null,
  stages text[] not null check(cardinality(stages) between 2 and 12),
  criteria text[] not null check(cardinality(criteria) between 1 and 12),
  primary key(workspace_id,id),
  unique(workspace_id,name)
);
create unique index sales_orders_tenant_key on sales_orders(workspace_id,id);
create table sales_opportunities (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid not null default gen_random_uuid(),
  request_id uuid not null,
  pipeline_id uuid not null,
  contact_id uuid not null,
  name text not null,
  stage int not null check(stage between 0 and 11),
  confirmed int[] not null default '{}',
  estimate int not null check (estimate between 0 and 99999999),
  currency text not null check (currency in ('GBP','EUR','USD','AUD','CAD','NZD')),
  request text not null default '' check(request in ('','quote','proposal')),
  status text not null default 'open' check(status in ('open','lost','paid')),
  order_id uuid,
  check ((status='paid')=(order_id is not null)),
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(workspace_id,id),
  unique(workspace_id,request_id),
  unique(workspace_id,order_id),
  foreign key(workspace_id,pipeline_id) references sales_pipelines(workspace_id,id),
  foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
  foreign key(workspace_id,order_id) references sales_orders(workspace_id,id)
);
create index sales_opportunities_pipeline on sales_opportunities(workspace_id,pipeline_id,updated_at desc,id);
create index sales_opportunities_contact on sales_opportunities(workspace_id,contact_id);
