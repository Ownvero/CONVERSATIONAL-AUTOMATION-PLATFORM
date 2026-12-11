create table workspace_invites (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  invited_by uuid not null,
  digest text not null unique,
  email text not null,
  name text not null,
  role text not null check(role in ('admin','editor','agent','viewer')),
  team text not null default '',
  expires_at timestamptz not null default now()+interval '24 hours',
  primary key(workspace_id,email),
  foreign key(workspace_id,invited_by) references members(workspace_id,user_id) on delete cascade
);
alter table workspace_invites enable row level security;
grant select,delete on workspace_invites to ownvero_server;
create policy consume_invite on workspace_invites to ownvero_server
 using(digest=current_setting('app.invite',true));
