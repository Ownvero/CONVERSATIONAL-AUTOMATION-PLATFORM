-- PostgreSQL may skip the array containment GIN index behind a tenant
-- security barrier. Use equality on tenant + tag digest to narrow the
-- candidate set. The source array remains the authority for exact matches.
create table contact_tag_members (
 workspace_id uuid not null,
 tag_digest bytea not null,
 contact_id uuid not null,
 primary key (workspace_id, tag_digest, contact_id),
 foreign key (workspace_id, contact_id) references contacts(workspace_id,id) on delete cascade
);
create index tag_members_contact on contact_tag_members(workspace_id,contact_id);

create function maintain_contact_tags() returns trigger language plpgsql as $$
begin
 if tg_op = 'UPDATE' then
   if old.tags is not distinct from new.tags then return new; end if;
   delete from contact_tag_members where workspace_id=new.workspace_id and contact_id=new.id;
 end if;
 if cardinality(new.tags)>0 then
   insert into contact_tag_members(workspace_id,tag_digest,contact_id)
     select new.workspace_id,sha256(convert_to(t,'UTF8')),new.id
     from unnest(new.tags) t where t is not null on conflict do nothing;
 end if;
 return new;
end $$;
create trigger contacts_tag_members after insert or update of tags on contacts
 for each row execute function maintain_contact_tags();

insert into contact_tag_members(workspace_id,tag_digest,contact_id)
 select p.workspace_id,sha256(convert_to(t,'UTF8')),p.id
 from contacts p cross join lateral unnest(p.tags) t where t is not null
 on conflict do nothing;
analyze contact_tag_members;
create index inbox_team_recent on conversations(workspace_id,team,updated_at desc,id desc)
 where team <> '';
