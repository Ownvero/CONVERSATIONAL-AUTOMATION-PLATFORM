-- The first multi-rule release accepted these trigger types but did not run
-- them. A saved, previously inert rule needs review before its first send.
update instagram_rules set enabled_at=null, revision=gen_random_uuid()
where trigger_type<>'comment' and enabled_at is not null;

alter table instagram_rules
  drop constraint instagram_rules_trigger_type_check,
  add constraint instagram_rules_trigger_type_check check
    (trigger_type in ('comment','story_reply','story_mention','dm_keyword','ad_referral','live_comment')),
  drop constraint instagram_rules_match_mode_check,
  add constraint instagram_rules_match_mode_check check
    (match_mode in ('word','contains','exact','intent','any'));
