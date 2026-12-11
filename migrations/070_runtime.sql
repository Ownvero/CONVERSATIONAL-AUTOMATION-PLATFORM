-- The unattended processes have no DDL or superuser rights. Cross-workspace
-- access is limited to sign-in, membership, health checks and job claims.
do $$begin
 if not exists(select 1 from pg_roles where rolname='ownvero_server') then
  create role ownvero_server noinherit nologin;
 end if;
end$$;
grant ownvero_tenant to ownvero_server;
grant usage on schema public to ownvero_server;
grant select,insert,update(password) on users to ownvero_server;
grant select,insert on workspaces,members to ownvero_server;
grant select on api_keys to ownvero_server;
grant select,insert,update,delete on sessions to ownvero_server;
grant select,insert,update on jobs,heartbeats to ownvero_server;
create policy server_access on users to ownvero_server using (true);
create policy server_access on workspaces to ownvero_server using (true);
create policy server_access on members to ownvero_server using (true);
create policy server_access on api_keys to ownvero_server using (true);
create policy server_access on jobs to ownvero_server using (true);
