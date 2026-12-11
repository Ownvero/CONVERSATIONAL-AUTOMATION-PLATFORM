-- During bulk imports tenant statistics may still describe an empty workspace.
-- Keep the consent trigger's suppression check independent of audience size.
CREATE INDEX crm_suppressed_contacts ON contacts(id,workspace_id) WHERE suppressed;
