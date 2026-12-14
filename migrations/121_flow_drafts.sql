-- Keep bounded, tenant-scoped autosave history independent of published versions.
-- The row lock acquired by the revision-checked UPDATE serializes retention too.
create table flow_drafts (
  workspace_id uuid not null,
  flow_id uuid not null,
  revision integer not null check (revision > 0),
  name text not null,
  draft jsonb not null,
  saved_at timestamptz not null,
  primary key (workspace_id,flow_id,revision),
  foreign key (workspace_id,flow_id) references flows(workspace_id,id) on delete cascade
);

create function remember_flow_draft() returns trigger language plpgsql as $$
begin
  insert into flow_drafts(workspace_id,flow_id,revision,name,draft,saved_at)
  values(old.workspace_id,old.id,old.revision,old.name,old.draft,old.updated_at);
  delete from flow_drafts where workspace_id=old.workspace_id and flow_id=old.id
    and revision <= (
      select revision from flow_drafts
      where workspace_id=old.workspace_id and flow_id=old.id
      order by revision desc offset 20 limit 1
    );
  return null;
end;
$$;

create trigger remember_flow_draft after update of draft,name on flows
  for each row when (
    old.revision < new.revision and (old.name is distinct from new.name or old.draft is distinct from new.draft)
  ) execute function remember_flow_draft();
