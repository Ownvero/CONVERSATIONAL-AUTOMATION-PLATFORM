create table social_links (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references workspaces on delete cascade default current_setting('app.wid')::uuid,
 form_id uuid not null,
 network text not null,
 label text not null,
 active boolean not null default true,
 views bigint not null default 0,
 created_at timestamptz not null default now(),
 unique(workspace_id,form_id,id),
 foreign key(workspace_id,form_id) references crm_forms(workspace_id,id) on delete cascade
);
alter table crm_entries add column social_link_id uuid,
 add foreign key(workspace_id,form_id,social_link_id) references social_links(workspace_id,form_id,id);
create index social_attribution on crm_entries(workspace_id,social_link_id) where social_link_id is not null;
