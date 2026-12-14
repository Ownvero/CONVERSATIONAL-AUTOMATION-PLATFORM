-- A TOTP counter can authorize one sign-in and one recovery-code rotation.
-- Distinct operations leave normal enrollment and first login independent.
alter table users add column mfa_login_step bigint, add column mfa_recovery_step bigint;
grant update(mfa_login_step,mfa_recovery_step) on users to ownvero_server;

-- Give existing undated keys a 90-day migration window. Never extend an
-- already-expiring credential. Expired keys still require explicit rotation.
update api_keys set expires_at=now()+interval '90 days' where expires_at is null;
alter table api_keys alter column expires_at set default now()+interval '90 days',
                     alter column expires_at set not null;
delete from api_keys k where not exists(
  select from members m where m.workspace_id=k.workspace_id and m.user_id=k.user_id
  and m.role in ('owner','admin')
);
alter table api_keys add constraint api_keys_member
  foreign key(workspace_id,user_id) references members(workspace_id,user_id) on delete cascade;

-- A private object must belong to a message in the same workspace. Validate
-- existing rows so a cross-workspace reference stops the upgrade for review.
alter table inbox_files add constraint inbox_files_workspace_message
  foreign key(workspace_id,message_id) references messages(workspace_id,id) on delete cascade;
alter table inbox_files drop constraint inbox_files_message_id_fkey;
alter table inbox_receipts add constraint inbox_receipts_workspace_account
  foreign key(workspace_id,connection_id) references connections(workspace_id,id) on delete cascade;
alter table inbox_receipts drop constraint inbox_receipts_connection_id_fkey;

-- Preserve the reviewer of an approved recurring schedule in its active children.
update campaigns child set approved_by=parent.approved_by,approved_at=parent.approved_at
  from campaigns parent where child.workspace_id=parent.workspace_id
  and child.parent_campaign_id=parent.id and child.status in ('scheduled','running')
  and child.approved_at is null and parent.approved_at is not null;
update campaigns a set status='cancelled',updated_at=now()
  where a.status in ('scheduled','running') and a.approved_at is not null and not exists(
    select from members m where m.workspace_id=a.workspace_id and m.user_id=a.approved_by
      and m.role in ('owner','admin')
  );
