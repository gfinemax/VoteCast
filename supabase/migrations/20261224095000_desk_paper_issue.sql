begin;
set local lock_timeout='5s';

-- 2026-12-26. A single packet covers resolutions 7-1 through 7-14.
-- NULL preserves unknown legacy issuance. No ballot IDs or choices are recorded.
alter table public.attendance add column ratification_issued boolean;
comment on column public.attendance.ratification_issued is '제7호 추인용지 교부. NULL은 기존 미확인 또는 비대상';

-- Preserve the existing admission locks, roster, count and voting guards and ACLs.
do $migration$
declare
  core text := pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure);
  desk text := pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure);
  marker text;
  validation text := $body$
  if mid=25 and not written_only then
    field_desk:=nullif(current_setting('votecast.desk_label',true),'') is not null
      or auth.uid() is null or coalesce(votecast_private.operator_role(),'')='checkin';
    if field_desk and (mode<>'new' or kind is null or kind not in ('direct','proxy')
        or (kind='proxy' and coalesce(election,false))) then
      raise exception '안내데스크는 직접·대리 신규 접수만 가능합니다. 선관위에 요청하세요.';
    end if;
    if mode<>'cancel' then
      if kind='proxy' and (coalesce(proxy,'') !~ '[^[:space:]]' or length(proxy)>100) then
        raise exception '대리인 성명을 확인하세요.';
      end if;
      if coalesce(issued,false) and (kind is distinct from 'direct' or not coalesce(election,false)) then
        raise exception '선거용지는 직접 참석한 현장 선거 참여자만 교부 가능합니다.';
      end if;
      if kind='direct' and coalesce(election,false) and not coalesce(issued,false)
          and not coalesce(previous.type='direct' and previous.has_election and not previous.ballot_issued,false) then
        raise exception '현장 선거 참여는 선거용지를 교부한 뒤 체크하세요.';
      end if;
      if kind in ('direct','proxy') then
        if paper is null and mode='edit' and kind='proxy' and previous.type='proxy'
            and proxy is not distinct from previous.proxy_name and not field_desk then
          -- The separate mail-only editor cannot change the existing proxy's packet.
          ratified:=previous.ratification_issued;
        elsif jsonb_typeof(paper->'ratification')='boolean' then
          ratified:=(paper->>'ratification')::boolean;
        elsif not coalesce(mode='edit' and previous.type=kind and previous.ratification_issued is null
            and jsonb_typeof(paper->'ratification')='null',false) then
          raise exception '추인용지 교부 여부를 확인하세요. 이전 화면은 새로고침하세요.';
        end if;
        if kind='proxy' and ratified and (paper->'authorized') is distinct from 'true'::jsonb
            and not coalesce(previous.type='proxy' and previous.ratification_issued
              and btrim(proxy)=btrim(previous.proxy_name),false) then
          raise exception '제7호 의결권 위임 범위를 확인하세요.';
        end if;
      elsif jsonb_typeof(paper->'ratification')='boolean' then
        raise exception '추인용지는 직접·대리 참석만 처리 가능합니다.';
      end if;
    end if;
    if previous.id is not null and (coalesce(previous.ballot_issued,false) is distinct from (mode<>'cancel' and coalesce(issued,false))
        or (previous.type='direct' and coalesce(previous.has_election,false) is distinct from coalesce(election,false))
        or (previous.type in ('direct','proxy') and (mode='cancel' or previous.type is distinct from kind
            or previous.ratification_issued is distinct from ratified))) then
      if jsonb_typeof(paper->'reason') is distinct from 'string' or (paper->>'reason') !~ '[^[:space:]]' or length(btrim(paper->>'reason')) not between 1 and 200 then
        raise exception '용지 교부 변경·취소 사유를 입력하세요.';
      end if;
      correction:=btrim(paper->>'reason');
    end if;
  end if;
$body$;
begin
  foreach marker in array array['previous public.attendance%rowtype;', 'if written is not null and written <>',
      'if (mode<>''cancel'' and previous.type is not null)', 'has_election,ballot_issued,proxy_name)',
      'case when kind=''proxy'' then proxy end);', '''ballot_issued'',previous.ballot_issued) end',
      '''ballot_issued'',r.ballot_issued) end'] loop
    if strpos(core,marker)=0 then raise exception 'Unexpected admission implementation at %',marker; end if;
  end loop;
  if strpos(desk,'if p_action=''detail'' then')=0 or strpos(desk,'p_data->>''proxyName'',null,mail')=0
      or strpos(desk,'''ballot_issued'',r.ballot_issued))')=0 then
    raise exception 'Unexpected desk implementation';
  end if;
  core:=replace(core,'previous public.attendance%rowtype;',
    'previous public.attendance%rowtype; paper jsonb; ratified boolean; field_desk boolean; correction text;');
  -- The written_count path above this point continues to take a ballot array.
  core:=replace(core,'if written is not null and written <>',$body$if mid=25 and not written_only and jsonb_typeof(written)='object'
      and written ? 'paperIssue' and written - 'paperIssue' = '{}'::jsonb then
    paper:=written->'paperIssue';
    written:=null;
  end if;
  if written is not null and written <>$body$);
  marker:='if written_only then'||chr(10)||'    if (mode<>''cancel'' and previous.type is not null)';
  core:=replace(core,chr(13),'');
  if strpos(core,marker)=0 then raise exception 'Unexpected admission validation order'; end if;
  core:=replace(core,marker,validation||marker);
  core:=replace(core,'has_election,ballot_issued,proxy_name)','has_election,ballot_issued,proxy_name,ratification_issued)');
  core:=replace(core,'case when kind=''proxy'' then proxy end);','case when kind=''proxy'' then proxy end,ratified);');
  core:=replace(core,'''ballot_issued'',previous.ballot_issued) end',$body$'ballot_issued',previous.ballot_issued)
      || case when mid=25 then jsonb_build_object('ratification_issued',previous.ratification_issued,'reason',correction) else '{}'::jsonb end end$body$);
  core:=replace(core,'''ballot_issued'',r.ballot_issued) end',$body$'ballot_issued',r.ballot_issued)
      || case when mid=25 then jsonb_build_object('ratification_issued',r.ratification_issued,
        'authorized',r.type='proxy' and paper->'authorized'='true'::jsonb) else '{}'::jsonb end end$body$);
  execute core;

  desk:=replace(desk,'if p_action=''detail'' then',$body$if p_action='detail' then
      if mid=25 then raise exception '기존 접수 변경은 선관위에 요청하세요.'; end if;$body$);
  desk:=replace(desk,'p_data->>''proxyName'',null,mail',$body$p_data->>'proxyName',
      case when mid=25 then jsonb_build_object('paperIssue',p_data->'papers') end,mail$body$);
  execute replace(desk,'''ballot_issued'',r.ballot_issued))',
    '''ballot_issued'',r.ballot_issued,''ratification_issued'',r.ratification_issued))');
end $migration$;
notify pgrst, 'reload schema';
commit;
