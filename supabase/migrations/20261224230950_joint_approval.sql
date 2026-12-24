begin;
set local lock_timeout = '5s';

-- Private validation for the two paper types in meeting 25, agenda 31.
-- Each source has 4 quantity fields and 3 x 3 candidate fields.
create function votecast_private.joint_approval(c jsonb, stats jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  src text; paper text; prefix text; i int; target int; y int; n int; other int; won boolean;
  ids text[]:=array['kim','choi','han'];
  names text[]:=array['김영배','최인순','한재호'];
  roles text[]:=array['감사','대의원 후보 1','대의원 후보 2'];
  total int:=(stats->>'total')::int; auditors int:=0; delegates int:=0;
  results jsonb:='[]'; speech text;
begin
  if stats->>'aggregateWritten' is distinct from 'true' or stats->>'complete' is distinct from 'true'
    or total is distinct from (stats->>'onsite')::int+(stats->>'fixedAttendanceCount')::int
    or jsonb_typeof(c) is distinct from 'object' or (select count(*) from jsonb_object_keys(c))<>26
    or exists(select from jsonb_each(c) where jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,8}$')
  then raise exception '제6호 후보 3명의 서면·현장 표수를 확인하세요.'; end if;
  foreach src in array array['written','onsite'] loop
    target:=(stats->>(case when src='written' then 'fixedAttendanceCount' else 'onsite' end))::int;
    foreach paper in array array['audit','delegate'] loop
      prefix:=src||'_'||paper||'_';
      if target is null or (c->>(prefix||'issued'))::int is distinct from target
          or (c->>(prefix||'returned'))::int is distinct from target then
        raise exception '감사와 대의원 용지의 교부·회수 수량을 확인하세요.';
      end if;
    end loop;
    for i in 1..3 loop
      prefix:=src||'_'||ids[i]||'_';
      if (c->>(prefix||'yes'))::int+(c->>(prefix||'no'))::int+(c->>(prefix||'abstain'))::int
          is distinct from target then raise exception '% 후보의 서면·현장 합계를 확인하세요.',names[i]; end if;
    end loop;
  end loop;
  speech:=format('제6호 대의원 및 감사 선출의 건에 대한 투표 결과입니다. 출석 %s명 중 당선 기준은 %s표입니다.',total,total/2+1);
  for i in 1..3 loop
    prefix:='_'||ids[i]||'_';
    y:=(c->>('written'||prefix||'yes'))::int+(c->>('onsite'||prefix||'yes'))::int;
    n:=(c->>('written'||prefix||'no'))::int+(c->>('onsite'||prefix||'no'))::int;
    other:=total-y-n;
    won:=y*2>total;
    if won and i=1 then auditors:=1; elsif won then delegates:=delegates+1; end if;
    results:=results || jsonb_build_object('name',names[i],'role',roles[i],'yes',y,'no',n,'abstain',other,'elected',won);
    speech:=speech||chr(10)||format('%s %s%s 찬성 %s표, 반대 %s표, 기권·무효 %s표로 %s',roles[i],names[i],
      case when i=2 then '은' else '는' end,y,n,other,case when won then '당선되었습니다.' else '과반수에 미달했습니다.' end);
  end loop;
  speech:=speech||chr(10)||case when auditors+delegates>0 then format('이상 %s명의 당선을 선포합니다.',auditors+delegates)
    else '당선자가 없음을 선포합니다.' end;
  return jsonb_build_object('approvalCounts',c,'votes',jsonb_build_object('candidates',results),
    'result','JOINT_APPROVAL','resultLabel',format('감사 %s명 · 대의원 %s명 선출',auditors,delegates),'declaration',speech);
end $$;
revoke all on function votecast_private.joint_approval(jsonb,jsonb) from public,anon,authenticated;

-- Preserve the installed clerk, co-chair, admission and correction rules.
create function pg_temp.extend_joint(fn regprocedure, changes text[][])
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(fn),chr(13),''); pair text[];
begin
  foreach pair slice 1 in array changes loop
    if array_length(string_to_array(definition,pair[1]),1) is distinct from 2 then
      raise exception 'Unexpected VoteCast version in %: %',fn,pair[1];
    end if;
    definition:=replace(definition,pair[1],pair[2]);
  end loop;
  execute definition;
end $$;

select pg_temp.extend_joint('votecast_private.count_row(votecast_private.count_panels,public.agendas,text,text)',array[
  [$a$token text:=md5$a$,$a$joint boolean:=p.mid=25 and a.id=31 and a.type='majority' and not a.secret_ballot;
  token text:=md5$a$],
  [$a$select * into x from$a$,$a$if joint then token:='joint-1:'||token; end if;
  select * into x from$a$],
  [$a$'basis',token,'revision'$a$,$a$'jointApproval',joint,'basis',token,'revision'$a$]
]);
select pg_temp.extend_joint('votecast_private.count_sheet(integer,text,jsonb)',array[
  [$a$if r#>>'{stats,aggregateWritten}'='true' then$a$,
   $a$if r->>'jointApproval'='true' then
        perform votecast_private.joint_approval(c,r->'stats');
      else
      if r#>>'{stats,aggregateWritten}'='true' then$a$],
  [$a$raise exception '교부·회수·현장 합계 또는 무효 수를 확인하세요.';$a$,
   $a$raise exception '교부·회수·현장 합계 또는 무효 수를 확인하세요.';
      end if;$a$]
]);

-- Compare the complete reviewed JSON. Single-vote columns are intentionally unused.
select pg_temp.extend_joint('votecast_private.check_count_decision()',array[
  [$a$c jsonb; v text;$a$,$a$c jsonb; expected jsonb; v text;$a$],
  [$a$if not found then return new; end if;$a$,
   $a$if not found then
    if s->>'result'='JOINT_APPROVAL' then raise exception '집계 담당자 배정이 필요합니다.'; end if;
    return new;
  end if;$a$],
  [$a$if r#>>'{stats,aggregateWritten}'='true' then$a$,
   $a$if r->>'jointApproval'='true' then
    expected:=votecast_private.joint_approval(c,r->'stats');
    if s is null or old.title is distinct from new.title
      or new.onsite_yes<>0 or new.onsite_no<>0 or new.onsite_abstain<>0 or new.ballot_sheet is not null
      or s ?| array['sheet','fixed','onsite','writtenInvalid']
      or not (s @> expected)
      or s->'votes' is distinct from expected->'votes'
      or s->'approvalCounts' is distinct from c
      then raise exception '제6호 후보별 검산 표수와 당선 결과를 확인하세요.'; end if;
  elsif s#>'{votes,candidates}' is not null or s ? 'approvalCounts' then
    raise exception '제6호 선출 안건을 확인하세요.';
  elsif r#>>'{stats,aggregateWritten}'='true' then$a$],
  [$a$or coalesce(s->>'result','') not in ('PASSED','FAILED','PENDING')$a$,
   $a$or (r->>'jointApproval'<>'true' and coalesce(s->>'result','') not in ('PASSED','FAILED','PENDING'))$a$],
  [$a$or jsonb_build_object('yes',new.onsite_yes$a$,
   $a$or (r->>'jointApproval'<>'true' and (jsonb_build_object('yes',new.onsite_yes$a$],
  [$a$is distinct from s->'sheet') then$a$,$a$is distinct from s->'sheet'))) then$a$]
]);
-- The panel trigger above has already checked all three candidates and the latest
-- review. Re-read attendance under the ordinary decision lock as for a scalar vote.
select pg_temp.extend_joint('votecast_private.guard_decision()',array[
  [$a$if stats->>'aggregateWritten'='true' and new.vote_snapshot is not null then$a$,
   $a$if new.vote_snapshot->>'result'='JOINT_APPROVAL' then
      if old.id<>31 or votecast_private.meeting_for(old.id) is distinct from 25 or old.type<>'majority'
        or new.type is distinct from old.type or old.secret_ballot or stats->>'aggregateWritten' is distinct from 'true'
        or new.vote_snapshot::jsonb->'stats' is distinct from stats
        or new.vote_snapshot::jsonb->'totalMembers' is distinct from stats->'totalMembers'
        or not votecast_private.quorum_met(stats) or new.vote_snapshot->>'countMode' is null then
        raise exception '제6호 출석 기준과 검산 결과를 확인하세요.';
      end if;
      return new;
    elsif new.vote_snapshot::jsonb#>'{votes,candidates}' is not null or new.vote_snapshot::jsonb ? 'approvalCounts' then
      raise exception '선출 안건을 확인하세요.';
    end if;
    if stats->>'aggregateWritten'='true' and new.vote_snapshot is not null then$a$]
]);
select pg_temp.extend_joint('votecast_private.validate_sheet()',array[
  [$a$new.vote_snapshot->>'result' not in ('ADJOURNED','WITHDRAWN')$a$,
   $a$new.vote_snapshot->>'result' not in ('ADJOURNED','WITHDRAWN','JOINT_APPROVAL')$a$]
]);

-- Publish only confirmed names, combined totals and outcomes, never the raw sheets.
select pg_temp.extend_joint('votecast_private.guard_program()',array[
  [$a$or snap#>'{votes,yes}' is distinct from p->'yes'$a$,
   $a$or snap#>'{votes,candidates}' is distinct from p->'candidates'
       or snap#>'{votes,yes}' is distinct from p->'yes'$a$]
]);
select pg_temp.extend_joint('votecast_private.projector()',array[
  [$a$audience:=audience || jsonb_build_object('yes',program->'yes'$a$,
   $a$if program ? 'candidates' then
        audience:=audience || jsonb_build_object('candidates',program->'candidates','total',program->'total');
      else
      audience:=audience || jsonb_build_object('yes',program->'yes'$a$],
  [$a$'abstain',program->'abstain','total',program->'total');$a$,
   $a$'abstain',program->'abstain','total',program->'total');
      end if;$a$]
]);
commit;
