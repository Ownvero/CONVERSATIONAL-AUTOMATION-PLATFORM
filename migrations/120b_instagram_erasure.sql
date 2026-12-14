-- Clean up the attempt, its comment identifier and provider response when
-- inbox retention or a contact erasure removes the underlying message.
-- Prior versions could leave orphans. Adding the FK NOT VALID enforces new
-- references and deletions without purging or scanning historical records.
alter table instagram_activity
  add constraint instagram_activity_message_fk
  foreign key (workspace_id, message_id) references messages(workspace_id,id)
  on delete cascade not valid;
