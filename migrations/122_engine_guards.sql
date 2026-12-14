-- Queue selection uses one indexed head and one service timestamp per workspace.
-- Preserve attempts and due_at as the retry budget and current lease deadline.
alter table jobs add column if not exists claimed_at timestamptz;
create index if not exists jobs_ready_workspace on jobs(workspace_id, due_at, id)
  where status in ('pending','working');
create index if not exists jobs_claims_workspace on jobs(workspace_id, claimed_at desc)
  where claimed_at is not null;
create index if not exists jobs_leased_workspace on jobs(workspace_id, due_at)
  where status='working';

-- Replay review preserves the original transport state as well as its outcome.
-- A historical settled POST with no outcome must be presumed to have executed.
alter table flow_dispatches
  add column if not exists outcome text check(outcome in ('applied','not_applied')),
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_reference text,
  add column if not exists reviewed_by uuid references users(id) on delete set null;
create index if not exists flow_dispatches_review on flow_dispatches(workspace_id, created_at)
  where status in ('sending','uncertain') and outcome is null;
create index if not exists messages_workflow_outputs on messages(workspace_id, run_id)
  where direction='out' and run_id is not null;
create index if not exists flow_replay_sources on flow_runs(workspace_id, replay_of)
  where replay_of is not null;
