create table workspaces(
 id uuid primary key default gen_random_uuid(), name text not null, demo boolean not null default false,
 settings jsonb not null default '{}', created_at timestamptz not null default now()
);
create table users(
 id uuid primary key default gen_random_uuid(), name text not null, email text not null unique,
 password text not null, created_at timestamptz not null default now()
);
create table members(
 id uuid primary key default gen_random_uuid(), workspace_id uuid references workspaces on delete cascade not null default current_setting('app.wid')::uuid,
 user_id uuid references users on delete cascade not null, role text not null check(role in ('owner','admin','editor','agent','viewer')),
 available boolean not null default true, team text not null default '', created_at timestamptz not null default now(), unique(workspace_id,user_id)
);
create table sessions(id text primary key,user_id uuid not null references users on delete cascade,
 workspace_id uuid not null references workspaces on delete cascade, expires_at timestamptz not null, created_at timestamptz not null default now());
create table api_keys(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 user_id uuid references users on delete cascade not null, name text not null,digest text not null unique,scopes text[] not null, created_at timestamptz not null default now());
create table connections(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 channel text not null,name text not null default '',account text not null default '',secret text not null default '',status text not null default 'disconnected',
 config jsonb not null default '{}',created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,channel,account), unique(workspace_id,id)
);
create table contacts(
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 name text not null default '',email text not null default '',phone text not null default '', tags text[] not null default '{}',fields jsonb not null default '{}',
 score int not null default 0,stage text not null default 'Lead', source text not null default '',suppressed boolean not null default false,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(), unique(workspace_id,id)
);
create index contacts_time on contacts(workspace_id,created_at desc);
create index contacts_email on contacts(workspace_id,lower(email));
create index contacts_tags on contacts using gin(tags);
create table identities(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 contact_id uuid not null,channel text not null,address text not null,connection_id uuid,last_inbound timestamptz,
 consent text not null default 'unknown' check(consent in ('unknown','granted','revoked')),created_at timestamptz not null default now(),
 unique nulls not distinct(workspace_id,connection_id,channel,address),unique(workspace_id,id),
 foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
 foreign key(workspace_id,connection_id) references connections(workspace_id,id) on delete restrict
);
create index identity_contact on identities(workspace_id,contact_id);
create table consents(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 contact_id uuid not null,identity_id uuid,status text not null,source text not null default '',user_id uuid references users on delete set null,
 created_at timestamptz not null default now(),foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
 foreign key(workspace_id,identity_id) references identities(workspace_id,id) on delete set null (identity_id)
);
create table conversations(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 contact_id uuid not null, identity_id uuid not null, status text not null default 'open',human boolean not null default false,
 unread int not null default 0,priority text not null default 'normal',assignee_id uuid references users on delete set null,team text not null default '',
 labels text[] not null default '{}', first_reply_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(workspace_id,identity_id),unique(workspace_id,id),
 foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
 foreign key(workspace_id,identity_id) references identities(workspace_id,id) on delete cascade
);
create index conversation_recent on conversations(workspace_id,updated_at desc);
create table messages(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 conversation_id uuid not null, direction text not null check(direction in ('in','out','note')),body text not null default '',media jsonb not null default '{}',
 status text not null default 'received',provider_id text,user_id uuid references users on delete set null,run_id uuid,campaign_id uuid,meta jsonb not null default '{}',
 key text,created_at timestamptz not null default now(), unique(workspace_id,key),unique(workspace_id,id),
 foreign key(workspace_id,conversation_id) references conversations(workspace_id,id) on delete cascade
);
create index messages_recent on messages(workspace_id,conversation_id,created_at desc);
create index messages_metrics on messages(workspace_id,created_at desc);
create index messages_provider on messages(workspace_id,provider_id) where provider_id is not null;
create index messages_campaign on messages(workspace_id,campaign_id) where campaign_id is not null;
create table events(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 topic text not null,payload jsonb not null default '{}',user_id uuid references users on delete set null,created_at timestamptz not null default now()
);
create index events_recent on events(workspace_id,created_at desc);
create table jobs(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 kind text not null,payload jsonb not null,key text not null,status text not null default 'pending',attempts int not null default 0,
 due_at timestamptz not null default now(),lease uuid,last_error text not null default '',created_at timestamptz not null default now(),unique(workspace_id,key)
);
create index jobs_active on jobs(due_at,id) where status in ('pending','working');
create table integrations(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 kind text not null,name text not null,url text not null, secret text not null default '',options jsonb not null default '{}',created_at timestamptz not null default now()
);
create table private_replies(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
 connection_id uuid not null,comment_hash text not null,message_id uuid not null, created_at timestamptz not null default now(),unique(workspace_id,connection_id,comment_hash)
);
create table rate_slots(
 workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade, key text not null,
 next_at timestamptz not null, primary key(workspace_id,key)
);
create table heartbeats(name text primary key, last_at timestamptz not null default now());
