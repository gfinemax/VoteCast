-- Optional, meeting-specific delegation. Only a trusted DB operator can set the
-- private UUID. Neither the public RPC nor the UI can appoint a delegate.
begin;
set local lock_timeout = '5s';
alter table votecast_private.count_panels
  add column aggregate_delegate uuid references auth.users(id) on delete set null;

-- Extend only the existing written_mode gate and board response. Keep the
-- original lock order, duty, revision, ballot and submission checks intact.
do $migration$
declare
  body text:=replace(pg_get_functiondef('votecast_private.count_sheet(integer,text,jsonb)'::regprocedure),chr(13),'');
  edit text[];
begin
  foreach edit slice 1 in array array[
    [$a$chosen text;$a$, $a$chosen text; delegated boolean:=false;$a$],
    [$a$if p_action='written_mode' then$a$,
     $a$delegated:=coalesce(p.aggregate_delegate=uid and votecast_private.operator_role()='commission'
        and votecast_private.count_staff(array[uid]),false);
  if p_action='written_mode' then$a$],
    [$a$if p.mid is null or not (admin or (votecast_private.operator_role()='commission' and uid=p.chair)) then
      raise exception '담당자 배정 후 관리자 또는 위원장만 변경할 수 있습니다.';$a$,
     $a$if p.mid is null or not coalesce(admin or (votecast_private.operator_role()='commission' and uid=p.chair)
        or (delegated and p_data->'aggregate'='true'::jsonb),false) then
      raise exception '관리자 또는 위원장이 변경할 수 있습니다. 위임받은 계정은 무기명 전환만 가능합니다.';$a$],
    [$a$'active',active,'admin',admin,'duty',duty$a$,
     $a$'active',active,'admin',admin,'duty',duty,'canEnableAggregate',delegated$a$]
  ] loop
    if strpos(body,edit[1])=0 then raise exception 'Unexpected count_sheet definition: %',edit[1]; end if;
    body:=replace(body,edit[1],edit[2]);
  end loop;
  execute body;
end $migration$;
notify pgrst,'reload schema';
commit;
