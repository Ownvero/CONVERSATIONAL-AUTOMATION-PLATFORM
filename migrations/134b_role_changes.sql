-- Role loss followed by reappointment must not restore a password reset.
-- Use the database clock for both issuance and authority transitions.
alter table members add column role_changed_at timestamptz;
create function member_role_changed() returns trigger language plpgsql as $$
begin
  new.role_changed_at := clock_timestamp();
  return new;
end $$;
create trigger member_role_changed before update of role on members
  for each row when (new.role is distinct from old.role) execute function member_role_changed();
-- Historical links lack verifiable prior role transitions. Require reissue
-- for member-issued links only. Installation operator recovery stays available.
delete from password_resets where used_at is null and issuer_member is not null;
