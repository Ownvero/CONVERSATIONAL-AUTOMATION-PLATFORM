create index messages_dispatch on messages(workspace_id,status) where status in ('queued','uncertain');
create index signatures on integrations(workspace_id,kind);
