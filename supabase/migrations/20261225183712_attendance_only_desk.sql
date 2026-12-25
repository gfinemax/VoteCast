begin;
set local lock_timeout='5s';

-- Keep the existing roster locks, role checks, closed-meeting guard and history.
-- A previous receipt stays on its original attendance type for audit purposes.
do $migration$
declare
  core text := replace(pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure),chr(13),'');
  inventory text := replace(pg_get_functiondef('votecast_private.paper_check(integer,jsonb)'::regprocedure),chr(13),'');
  start_at int := strpos(core,$sql$      if kind in ('direct','proxy') then
        if paper is null$sql$);
  end_at int := strpos(core,$sql$    if previous.id is not null and (coalesce(previous.ballot_issued$sql$);
  old_totals text := $sql$      'ratification',count(*) filter(where a.type in ('direct','proxy') and a.ratification_issued),
      'unknown',count(*) filter(where a.type in ('direct','proxy') and a.ratification_issued is null),
$sql$;
begin
  if start_at=0 or end_at<=start_at or strpos(core,'field_desk and (mode<>')=0
      or strpos(inventory,old_totals)=0 or strpos(inventory,$sql$array['election','mail','ratification']$sql$)=0 then
    raise exception 'Unexpected admission or inventory function. Check desk migrations.';
  end if;
  core:=left(core,start_at-1)||$sql$      if kind='direct' and (coalesce(election,false) or coalesce(issued,false))
          and (field_desk or previous.type is distinct from 'direct') then
        raise exception '출석만 접수하세요. 선거용지는 선거 시 선관위에서 별도로 교부합니다.';
      end if;
      if mode='edit' and previous.type=kind then
        ratified:=previous.ratification_issued;
      end if;
      if paper->'ratification'='true'::jsonb and not coalesce(ratified,false) then
        raise exception '제7호 투표용지는 교부하지 않습니다. 화면을 새로고침하세요.';
      end if;
    end if;
$sql$||substr(core,end_at);
  core:=replace(core,'용지 교부 변경·취소 사유','접수 변경·취소 사유');
  execute core;

  -- Keep the original stamp format so previously saved election returns stay valid.
  -- Existing revisions remain unchanged. New counts cover election and mail only.
  inventory:=replace(inventory,old_totals,'');
  inventory:=replace(inventory,$sql$array['election','mail','ratification']$sql$,$sql$array['election','mail']$sql$);
  execute replace(inventory,$sql$'received',prev.received,$sql$,$sql$'received',prev.received-'ratification',$sql$);
end $migration$;
notify pgrst,'reload schema';
commit;
