-- Per-meeting quorum rules. Without an override use majority / two-thirds and 20% in person.
begin;
set local lock_timeout = '5s';
do $guard$
begin
  if (select count(*) from pg_proc p join (values
      ('votecast_private.totals(bigint)'::regprocedure,'19c822763e69ab92845719240570cf68'),
      ('votecast_private.guard_decision()'::regprocedure,'f78360974b30f0bdc29f7e22c3b43caf'),
      ('desk_private.request(text,text,jsonb)'::regprocedure,'7058381c13cc026e76d4ea1d4854b800')
    ) v(fn,hash) on p.oid=v.fn and md5(replace(p.prosrc,chr(13),''))=v.hash) <> 3 then
    raise exception 'Unexpected VoteCast version. Review quorum migration.';
  end if;
end $guard$;
alter table public.agendas add column quorum_rules jsonb;

create function votecast_private.check_quorum_rules() returns trigger
language plpgsql security invoker set search_path=''
as $$
declare k text; r jsonb;
begin
  if new.quorum_rules is null then return new; end if;
  if new.type is distinct from 'folder' or jsonb_typeof(new.quorum_rules)<>'object'
     or not (new.quorum_rules ?& array['opening','majority','twoThirds','election','bylaws'])
     or jsonb_typeof(new.quorum_rules->'bylaws')<>'boolean' then
    raise exception '총회 성원 기준을 다시 확인하세요.';
  end if;
  for k,r in select key,value from jsonb_each(new.quorum_rules - 'bylaws') loop
    if (k not in ('opening','majority','twoThirds','election') and k !~ '^election_[0-9]{1,18}$')
       or jsonb_typeof(r)<>'object' or not (r ?& array['target','direct','proxy','written'])
       or (r-array['target','direct','proxy','written']) <> '{}'::jsonb
       or jsonb_typeof(r->'target')<>'string' or r->>'target' !~ '^(majority|twoThirds|[1-9][0-9]?|100)$'
       or jsonb_typeof(r->'direct')<>'number' or r->>'direct' !~ '^(0|[1-9][0-9]?|100)$'
       or jsonb_typeof(r->'proxy')<>'boolean' or jsonb_typeof(r->'written')<>'boolean'
       or (k like 'election%' and r->>'proxy'<>'false')
       or (r->>'direct')::int not between 10 and 100
       or (k in ('opening','majority','twoThirds') and r->>'direct'<>new.quorum_rules#>>'{opening,direct}')
       or (k like 'election%' and (r->>'direct')::int < greatest(20,(new.quorum_rules#>>'{opening,direct}')::int))
       or (k='twoThirds' and r->>'target'<>'twoThirds')
       or (r->>'target' ~ '^[0-9]+$' and (r->>'target')::int <= 50) then
      raise exception '총회 성원 비율과 참석 인정 범위를 다시 확인하세요.';
    end if;
  end loop;
  if (new.quorum_rules#>>'{opening,direct}')::int < 20 and exists (
    select from public.agendas a where a.type in ('special','twoThirds','election')
    and votecast_private.meeting_for(a.id)=new.id
  ) then raise exception '특별결의 또는 선거가 있는 총회는 직접 참석 기준을 20%% 이상으로 설정하세요.'; end if;
  return new;
end $$;
revoke all on function votecast_private.check_quorum_rules() from public,anon,authenticated;
create trigger vc_check_quorum_rules before insert or update of quorum_rules,type on public.agendas
for each row execute function votecast_private.check_quorum_rules();

-- Pass the selected attendance rule to the projector. Raw attendance and ballot totals stay intact.
create or replace function votecast_private.totals(aid bigint)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with target as (
    select a.id, a.type='election' as election, f.id as mid, a.type as scope,
      f.quorum_rules->'twoThirds' as special_rule,
      case when a.type='folder' then (
        select case when bool_or(x.title ~ '조합[[:space:]]*규약.*(변경|개정)') then '규약 변경'
                    when count(*)>0 then '특별결의' end
        from public.agendas x where x.type in ('special','twoThirds') and votecast_private.meeting_for(x.id)=a.id
      ) when a.type in ('special','twoThirds') and a.title ~ '조합[[:space:]]*규약.*(변경|개정)' then '규약 변경' end as special_label,
      case when a.type='election' then coalesce(f.quorum_rules->('election_'||a.id), f.quorum_rules->'election')
           when a.type='folder' then f.quorum_rules->'opening'
           when a.type in ('twoThirds','special') then f.quorum_rules->'twoThirds'
           else f.quorum_rules->'majority' end as rule
    from public.agendas a left join public.agendas f on f.id=votecast_private.meeting_for(a.id) where a.id=aid
  ), eligible as (
    select r.member_id, t.mid, t.election, a.type, coalesce(a.has_election,false) as participating
    from target t join public.system_settings s on s.id=1
    cross join lateral votecast_private.roster(t.mid,s.vote_data::jsonb) r
    left join public.attendance a on a.meeting_id=t.mid and a.member_id=r.member_id
  ), choices as (
    select e.*,
      case when e.election then e.participating and e.type is distinct from 'direct' else e.type='written' end as fixed,
      case when e.election then v.choice else w.choice end as choice
    from eligible e
    left join public.written_votes w on not e.election and w.agenda_id=aid and w.meeting_id=e.mid and w.member_id=e.member_id
    left join public.mail_election_votes v on e.election and v.agenda_id=aid and v.meeting_id=e.mid and v.member_id=e.member_id
  ), counts as (
    select count(*) as members,
      count(*) filter(where type='direct' and (not election or participating)) as direct,
      count(*) filter(where type='proxy' and (not election or participating)) as proxy,
      count(*) filter(where fixed) as expected,
      count(*) filter(where fixed and choice in ('yes','no','abstain')) as actual,
      count(*) filter(where not coalesce(fixed,false) and choice is not null) as unexpected,
      count(*) filter(where fixed and choice='yes') as y,
      count(*) filter(where fixed and choice='no') as n,
      count(*) filter(where fixed and choice='abstain') as ab
    from choices
  )
  select jsonb_build_object(
    'specialLabel',special_label,'specialRule',case when scope='folder' then special_rule end,
    'quorumRule',rule,'quorumScope',scope,'totalMembers',members,'direct',direct,'proxy',proxy,
    'total',direct + (case when election then actual else proxy+expected end),
    'fixedAttendanceLabel',case when election then '우편투표' else '서면결의서' end,
    'fixedAttendanceCount',case when election then actual else expected end,'complete',expected=actual and unexpected=0 and mid is not null,
    'onsite',direct + (case when election then 0 else proxy end),
    'fixed',jsonb_build_object('yes',y,'no',n,'abstain',ab))
  from counts cross join target
$$;

-- One check for built-in announcement cues and persisted results. Registration remains open.
create function votecast_private.quorum_met(stats jsonb) returns boolean
language sql immutable security invoker set search_path=''
as $$
  with data as (
    select (stats->>'totalMembers')::bigint n, (stats->>'direct')::bigint d,
      stats->>'quorumScope' as scope, stats->'quorumRule' as r
  )
  select coalesce(n>0
    and d + case when scope<>'election' and coalesce(r->>'proxy','true')='true' then (stats->>'proxy')::int else 0 end
          + case when coalesce(r->>'written','true')='true' then (stats->>'fixedAttendanceCount')::int else 0 end
      >= case coalesce(r->>'target',case when scope in ('twoThirds','special') then 'twoThirds' else 'majority' end)
         when 'majority' then n/2+1 when 'twoThirds' then (2*n+2)/3 else (n*(r->>'target')::int+99)/100 end
    and (scope='folder' or d >= (n*greatest(case when scope in ('twoThirds','special','election') then 20 else 10 end,coalesce((r->>'direct')::int,20))+99)/100),false)
  from data
$$;
revoke all on function votecast_private.quorum_met(jsonb) from public,anon;
grant execute on function votecast_private.quorum_met(jsonb) to authenticated;

create function votecast_private.guard_quorum_cue() returns trigger
language plpgsql security invoker set search_path=''
as $$
declare p jsonb:=new.projector_data::jsonb->'program'; stats jsonb;
begin
  if p->>'kind'='notice' and p is distinct from old.projector_data::jsonb->'program'
    and p->>'id' ~ '^[0-9]+:(open|[0-9]+:vote)$' then
    stats:=votecast_private.totals((p->>'agendaId')::bigint);
    if p->>'id' like '%:open' then
      if stats->>'quorumScope' is distinct from 'folder' or not votecast_private.quorum_met(stats) then
        raise exception '개의 기준 미달로 개회 선언을 송출할 수 없습니다.';
      end if;
    elsif stats->>'quorumScope'='folder' or not votecast_private.quorum_met(stats) then
      raise exception '해당 안건의 출석 또는 직접 참석 기준 미달로 투표 안내를 송출할 수 없습니다.';
    end if;
  end if;
  return new;
end $$;
revoke all on function votecast_private.guard_quorum_cue() from public,anon,authenticated;
create trigger vc_guard_quorum_cue before update of projector_data on public.system_settings
for each row execute function votecast_private.guard_quorum_cue();

create or replace function votecast_private.guard_decision() returns trigger language plpgsql
security invoker set search_path = ''
as $$
declare stats jsonb; snap jsonb; eligible int; actual int; present bigint; members bigint;
        rule jsonb;
        special boolean; quorum boolean; passed boolean; outcome text;
begin
  new.vote_revision:=old.vote_revision+1;
  if current_user = 'authenticated' and votecast_private.operator_role()='commission'
    and (to_jsonb(new)-array['vote_revision','vote_snapshot','onsite_yes','onsite_no','onsite_abstain','declaration'])
      is distinct from (to_jsonb(old)-array['vote_revision','vote_snapshot','onsite_yes','onsite_no','onsite_abstain','declaration']) then
    raise exception '선관위는 표수와 의결 기록만 변경할 수 있습니다.';
  end if;
  if old.vote_snapshot is not null and
     ((new.vote_snapshot is not null and new.vote_snapshot::jsonb is distinct from old.vote_snapshot::jsonb)
      or (new.type,new.title,new.onsite_yes,new.onsite_no,new.onsite_abstain)
         is distinct from (old.type,old.title,old.onsite_yes,old.onsite_no,old.onsite_abstain)) then
    raise exception '확정 취소 후 다시 입력하세요.';
  end if;
  if (new.onsite_yes,new.onsite_no,new.onsite_abstain) is distinct from
      (old.onsite_yes,old.onsite_no,old.onsite_abstain)
      or (new.vote_snapshot is not null and old.vote_snapshot is null) then
    if new.vote_snapshot is not null then
      perform 1 from public.agendas where id=votecast_private.meeting_for(old.id) for share;
    end if;
    stats:=votecast_private.totals(old.id);
    eligible:=(stats->>'onsite')::int;
    actual:=new.onsite_yes+new.onsite_no+new.onsite_abstain;
    snap:=new.vote_snapshot::jsonb;
    if stats is null or new.onsite_yes<0 or new.onsite_no<0 or new.onsite_abstain<0
       or (actual>eligible and coalesce(snap->>'result','') not in ('WITHDRAWN','ADJOURNED')) then
      raise exception '현장 투표 수를 확인하세요.';
    end if;
    new.votes_yes:=new.onsite_yes+(stats#>>'{fixed,yes}')::int;
    new.votes_no:=new.onsite_no+(stats#>>'{fixed,no}')::int;
    new.votes_abstain:=new.onsite_abstain+(stats#>>'{fixed,abstain}')::int;
    present:=(stats->>'total')::bigint;
    members:=(stats->>'totalMembers')::bigint;
    special:=old.type in ('twoThirds','special');
    -- Only attendance eligibility is configurable. The approval denominator remains all ballots.
    rule:=stats->'quorumRule';
    quorum:=votecast_private.quorum_met(stats);
    passed:=present>0 and (case when special then 3*new.votes_yes::bigint >= 2*present
      else 2*new.votes_yes::bigint > present end);
    outcome:=coalesce(snap->>'result','');
    if snap is not null and (
        old.type='folder' or new.type is distinct from old.type or not (stats->>'complete')::boolean
        or outcome not in ('WITHDRAWN','ADJOURNED','CONDITIONAL_PASSED','PENDING','PASSED','FAILED')
        or (outcome not in ('WITHDRAWN','ADJOURNED') and (not quorum or actual<>eligible))
        or (outcome in ('WITHDRAWN','CONDITIONAL_PASSED') and coalesce(trim(snap->>'resultReason'),'')='')
        or (outcome='CONDITIONAL_PASSED' and not passed)
        or (outcome='PENDING' and old.type<>'election')
        or (outcome in ('PASSED','FAILED') and (outcome='PASSED')<>passed)
        or coalesce(snap#>'{stats,quorumRule}','null'::jsonb) is distinct from rule
        or (snap#>'{stats,total}') is distinct from stats->'total'
        or (snap#>'{stats,direct}') is distinct from stats->'direct'
        or snap->'totalMembers' is distinct from stats->'totalMembers'
        or snap->'fixed' is distinct from stats->'fixed'
        or snap->'votes' is distinct from jsonb_build_object('yes',new.votes_yes,'no',new.votes_no,'abstain',new.votes_abstain)
        or snap->'onsite' is distinct from jsonb_build_object('yes',new.onsite_yes,'no',new.onsite_no,'abstain',new.onsite_abstain)) then
      raise exception '출석 및 투표 원본과 확정 자료가 다릅니다. 다시 조회하세요.';
    end if;
  end if;
  return new;
end $$;

-- Include the same public attendance thresholds for temporary desks.
create or replace function desk_private.request(p_action text,p_secret text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  a desk_private.accounts%rowtype; fingerprint bytea; session_key text; info jsonb;
  cfg jsonb; active_id integer; current_id integer; meeting_title text; mid integer;
  member integer; election_mode text; mail jsonb; is_save boolean:=p_action in ('new','edit','cancel');
begin
  if p_secret is null or length(p_secret)>64 or p_action is null then return null; end if;
  fingerprint:=sha256(convert_to(p_secret,'UTF8'));
  if p_action='claim' then
    if p_secret !~ '^[0-9a-f]{32}$' then return null; end if;
    session_key:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    update desk_private.accounts set invite_hash=null,session_hash=sha256(convert_to(session_key,'UTF8')),
      challenge=lpad(((('x'||left(replace(gen_random_uuid()::text,'-',''),7))::bit(28)::int)%1000000)::text,6,'0'),
      version=gen_random_uuid(), device=case when p_data->>'device' in ('Android','iPhone','iPad') then p_data->>'device' else '브라우저' end,
      expires=clock_timestamp()+interval '5 minutes',seen=clock_timestamp()
      where invite_hash=fingerprint and expires>clock_timestamp() returning * into a;
    if not found then return null; end if;
    return jsonb_build_object('sessionKey',session_key,'challenge',a.challenge,'status','pending','expires',a.expires);
  end if;

  if p_secret !~ '^[0-9a-f]{64}$' or not exists(
    select from desk_private.accounts where session_hash=fingerprint and expires>clock_timestamp()
  ) then return null; end if;
  -- Use the admission lock order for writes. Check the session again after acquiring locks.
  if is_save then
    select vote_data::jsonb,active_meeting_id,current_agenda_id into strict cfg,active_id,current_id
      from public.system_settings where id=1 for update;
  else
    select vote_data::jsonb,active_meeting_id,current_agenda_id into strict cfg,active_id,current_id
      from public.system_settings where id=1;
  end if;
  select * into a from desk_private.accounts where session_hash=fingerprint for update;
  if not found or a.expires<=clock_timestamp() then return null; end if;
  mid:=a.meeting;
  if p_action='logout' then
    perform desk_private.disconnect(mid,a.id);
    return jsonb_build_object('status','ended');
  end if;
  if a.challenge is not null then
    return jsonb_build_object('status','pending','challenge',a.challenge,'expires',a.expires);
  end if;
  select title into meeting_title from public.agendas where id=mid and type='folder';
  if not found or cfg->'meetingAdmissionStatus'->>mid::text='closed' then return null; end if;
  if a.seen is null or a.seen<now()-interval '10 seconds' then
    update desk_private.accounts set seen=now() where id=a.id;
  end if;
  info:=jsonb_build_object('id',a.id,'label',a.label,'meeting',meeting_title,'mid',mid,'expires',a.expires);
  if active_id is distinct from mid or cfg->'meetingAdmissionStatus'->>mid::text is distinct from 'open' then
    return info || jsonb_build_object('status','waiting');
  end if;
  if is_save or p_action='detail' then
    if a.id::text is distinct from p_data->>'account' or mid::text is distinct from p_data->>'meetingId' then
      raise exception '총회 또는 계정이 변경되었습니다. 새로고침하세요.';
    end if;
    member:=(p_data->>'memberId')::int;
    if member is null then raise exception '조합원을 선택하세요.'; end if;
    if p_action='detail' then
      if not exists(select from public.attendance r where r.meeting_id=mid and r.member_id=member
        and r.id::text=p_data->>'expectedId') then raise exception '접수가 변경되었습니다.' using errcode='VC001'; end if;
      return jsonb_build_object('status','detail','mail',coalesce((select jsonb_object_agg(v.agenda_id,v.choice)
        from public.mail_election_votes v where v.meeting_id=mid and v.member_id=member),'{}'));
    end if;
    election_mode:=coalesce(p_data->>'electionMode','none');
    if p_action<>'cancel' and (election_mode not in ('none','onsite','mail')
      or (election_mode='onsite' and p_data->>'meetingType' is distinct from 'direct')
      or (election_mode='mail' and p_data->>'meetingType'='direct')
      or length(p_data->>'proxyName')>100) then raise exception '참여 유형이나 대리인 성명을 확인하세요.'; end if;
    if election_mode='mail' then mail:=p_data->'electionVotes'; end if;
    perform votecast_private.apply_admission(p_action,mid,member,p_data->>'meetingType',election_mode<>'none',
      election_mode='onsite' and coalesce((p_data->>'ballotIssued')::boolean,false),
      p_data->>'proxyName',null,mail,p_data->>'expectedId');
    return jsonb_build_object('status','saved');
  end if;
  if p_action<>'read' then return null; end if;
  -- Only the selected meeting's roster and check-in fields. No settings, seals or ballot choices.
  return info || jsonb_build_object('status','active','currentAgendaId',current_id,
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'unit',to_jsonb(m)->'unit',
      'name',m.name,'proxy',to_jsonb(m)->'proxy') order by m.id)
      from public.members m join votecast_private.roster(mid,cfg) r on r.member_id=m.id),'[]'),
    'agendas',(select jsonb_agg(jsonb_build_object('id',g.id,'type',g.type,'title',g.title,
      'quorum_rules',g.quorum_rules,'election_method',to_jsonb(g)->'election_method') order by g.order_index,g.id)
      from public.agendas g where votecast_private.meeting_for(g.id)=mid),
    'attendance',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'member_id',r.member_id,
      'meeting_id',mid,'type',r.type,'proxy_name',r.proxy_name,'has_election',r.has_election,'ballot_issued',r.ballot_issued))
      from public.attendance r join votecast_private.roster(mid,cfg) m on m.member_id=r.member_id where r.meeting_id=mid),'[]'),
    'mailElectionVotes',coalesce((select jsonb_agg(jsonb_build_object('member_id',v.member_id,'agenda_id',v.agenda_id))
      from public.mail_election_votes v join votecast_private.roster(mid,cfg) m on m.member_id=v.member_id
      where v.meeting_id=mid and v.choice in ('yes','no','abstain')),'[]'));
end $$;
notify pgrst,'reload schema';
commit;
