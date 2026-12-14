-- V1 Channel Infrastructure (multi-rule Instagram, WhatsApp parameterized templates),
-- Execution Engine policies (collision control, per-contact limits, recurring schedules),
-- and CRM/Campaign enhancements (purpose-specific consent, exclusions, quiet hours,
-- approval workflow, recurring campaigns).

-- 1. Multi-rule Instagram rules (preserving full backwards compatibility with legacy single-rule rows).
alter table instagram_rules
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists is_primary boolean not null default true,
  add column if not exists name text not null default 'Default comment rule',
  add column if not exists media_id text not null default '',
  add column if not exists trigger_type text not null default 'comment'
    check (trigger_type in ('comment','story_reply','story_mention','dm_keyword','ad_referral')),
  add column if not exists match_mode text not null default 'word'
    check (match_mode in ('word','contains','exact','intent')),
  add column if not exists priority integer not null default 100,
  add column if not exists created_at timestamptz not null default now();

alter table instagram_rules drop constraint if exists instagram_rules_pkey;
alter table instagram_rules add primary key (id);
create unique index if not exists instagram_rules_primary_idx
  on instagram_rules(workspace_id, connection_id) where is_primary;
create index if not exists instagram_rules_conn_idx
  on instagram_rules(workspace_id, connection_id, priority, created_at);

-- 2. WhatsApp parameterized template components and variable count.
alter table whatsapp_templates
  add column if not exists components jsonb not null default '[]',
  add column if not exists variables integer not null default 0 check (variables >= 0);

-- 3. Flow execution policy (collision control, per-contact rate limits, cooldowns, recurrence).
alter table flows
  add column if not exists policy jsonb not null default '{}';

create index if not exists flow_runs_contact_flow_idx
  on flow_runs(workspace_id, contact_id, flow_id, created_at desc);

-- 4. Purpose-specific consent tracking.
alter table consents
  add column if not exists purpose text not null default 'marketing'
    check (purpose in ('marketing','transactional','support','service_updates'));

alter table identities
  add column if not exists purposes jsonb not null default '{}';

-- 5. Campaign exclusions, quiet hours, approval gate, and recurring schedules.
alter table campaigns drop constraint if exists campaigns_status_check;
alter table campaigns
  add constraint campaigns_status_check
    check (status in ('draft','pending_approval','scheduled','running','completed','cancelled')),
  add column if not exists exclude_filters jsonb not null default '{}',
  add column if not exists quiet_hours jsonb not null default '{}',
  add column if not exists recurrence jsonb not null default '{}',
  add column if not exists approved_by uuid references users(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists parent_campaign_id uuid;
