-- A password is global to a user. A team-issued reset is valid only while the
-- original issuer and recipient are still members of the same, single workspace.
-- Require reissue of older links which have no verifiable membership binding.
delete from password_resets where used_at is null;
alter table password_resets
  add column issuer_member uuid references members(id) on delete cascade,
  add column target_member uuid references members(id) on delete cascade,
  add constraint password_reset_members check ((issuer_member is null) = (target_member is null));
create unique index recovery_pending on password_resets(user_id) where used_at is null;
create index members_by_user on members(user_id,workspace_id);

-- Old sessions must not come back to life if the member is later re-added.
delete from sessions s where not exists (
  select from members m where (m.workspace_id,m.user_id)=(s.workspace_id,s.user_id)
);
alter table sessions add constraint sessions_membership
  foreign key (workspace_id,user_id) references members(workspace_id,user_id) on delete cascade;
