-- Read-only diagnostics. Apply the VoteCast migration for permission changes.
select c.relrowsecurity as rls_enabled,
       r.role_name,
       has_table_privilege(r.role_name, c.oid, 'SELECT') as can_select,
       has_table_privilege(r.role_name, c.oid, 'INSERT') as can_insert,
       has_table_privilege(r.role_name, c.oid, 'UPDATE') as can_update,
       has_table_privilege(r.role_name, c.oid, 'DELETE') as can_delete
from pg_class c
cross join (values ('anon'), ('authenticated')) r(role_name)
where c.oid = to_regclass('public.mail_election_votes');

select policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'mail_election_votes'
order by policyname;
