-- Durable event receipts contain only a digest and never hold a copy of a visitor's text.
create table inbox_receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  connection_id uuid not null references connections(id) on delete cascade,
  digest text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id, connection_id, digest)
);

create table inbox_replies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  title text not null, body text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id, title)
);

create table inbox_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  config jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Stage encrypted uploads transactionally in Postgres. Optional S3 moves run off the request path.
create table inbox_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  message_id uuid not null unique references messages(id) on delete cascade,
  name text not null, mime text not null, bytes integer not null check(bytes between 1 and 2097152),
  ciphertext text, object_key text,
  check(ciphertext is not null or object_key is not null),
  created_at timestamptz not null default now()
);
create table inbox_file_gc (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces(id) on delete cascade,
  object_key text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id, object_key)
);
create function inbox_file_deleted() returns trigger language plpgsql as $$
begin
  if old.object_key is not null and exists (select 1 from workspaces where id=old.workspace_id) then
    insert into inbox_file_gc(workspace_id,object_key) values(old.workspace_id,old.object_key)
      on conflict do nothing;
  end if;
  return old;
end;
$$;
create trigger inbox_delete_file after delete on inbox_files for each row execute function inbox_file_deleted();

create index inbox_queue on conversations (workspace_id,status,updated_at desc,id desc);
create index inbox_assigned on conversations (workspace_id,assignee_id) where status='open';
create index inbox_history on messages (workspace_id,conversation_id,created_at desc,id desc);
create index inbox_widget_address on identities (workspace_id,channel,address) where channel='webchat';
