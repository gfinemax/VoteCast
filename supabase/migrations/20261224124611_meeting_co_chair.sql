-- A second chair can work on the same single-entry ledger. Keep the original
-- chair, existing generation, revisions and per-user event attribution intact.
begin;
set local lock_timeout='5s';
alter table votecast_private.count_panels
  add column co_chair uuid references auth.users(id) on delete set null,
  add constraint count_co_chair_solo check (co_chair is null or (mode='solo' and co_chair<>chair));

-- Called only from existing owner-executed panel functions. Never infer chair
-- authority from the narrower aggregate_delegate capability.
create function votecast_private.is_panel_chair(p votecast_private.count_panels)
returns boolean language sql stable security invoker set search_path='' as $fn$
  select coalesce(votecast_private.operator_role()='commission'
      and (auth.uid()=p.chair or (p.mode='solo' and auth.uid()=p.co_chair))
      and votecast_private.count_staff(array[auth.uid()]),false)
$fn$;
revoke all on function votecast_private.is_panel_chair(votecast_private.count_panels)
  from public,anon,authenticated;

create function pg_temp.extend_panel_chair(fn regprocedure, edits text[][])
returns void language plpgsql as $fn$
declare body text:=replace(pg_get_functiondef(fn),chr(13),''); pair text[];
begin
  foreach pair slice 1 in array edits loop
    if strpos(body,pair[1])=0 then raise exception 'Unexpected panel definition in %: %',fn,pair[1]; end if;
    body:=replace(body,pair[1],pair[2]);
  end loop;
  execute body;
end $fn$;

-- Replacing the panel revokes the additional appointment. Only the private
-- operator can add one. The public assignment payload cannot set co_chair.
select pg_temp.extend_panel_chair('votecast_private.count_sheet(integer,text,jsonb)',array[
  ['second_clerk=excluded.second_clerk,generation=gen_random_uuid()',
   'second_clerk=excluded.second_clerk,co_chair=null,generation=gen_random_uuid()'],
  ['uid=p.chair','votecast_private.is_panel_chair(p)'],
  ['p.chair=uid','votecast_private.is_panel_chair(p)'],
  [$a$jsonb_build_object('chair',p.chair,'first',p.first_clerk$a$,
   $a$jsonb_build_object('chair',p.chair,'coChair',p.co_chair,'first',p.first_clerk$a$]
]);
select pg_temp.extend_panel_chair('votecast_private.check_count_decision()',array[
  ['auth.uid() is distinct from p.chair','not votecast_private.is_panel_chair(p)'],
  ['auth.uid()=p.chair','votecast_private.is_panel_chair(p)']
]);
select pg_temp.extend_panel_chair('votecast_private.check_count_settings()',array[
  ['auth.uid() is distinct from p.chair','not votecast_private.is_panel_chair(p)']
]);
select pg_temp.extend_panel_chair('votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)',array[
  ['p.chair=auth.uid() and votecast_private.count_staff(array[p.chair])',
   'votecast_private.is_panel_chair(p)']
]);

-- The physical return ledger is optional on older installations.
do $migration$
begin
  if to_regprocedure('votecast_private.paper_check(integer,jsonb)') is not null then
    perform pg_temp.extend_panel_chair('votecast_private.paper_check(integer,jsonb)',array[
      ['p.chair=uid and votecast_private.count_staff(array[p.chair])',
       'votecast_private.is_panel_chair(p)']
    ]);
  end if;
end $migration$;
notify pgrst,'reload schema';
commit;
