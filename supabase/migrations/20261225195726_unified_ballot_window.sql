begin;
set local lock_timeout='5s';

-- This meeting issues one set per member. No serial numbers or ballot choices.
create table votecast_private.ballot_windows(
  seq bigint generated always as identity primary key, mid integer not null,
  version text not null, revision uuid not null default gen_random_uuid(),
  opened boolean not null, actor uuid, at timestamptz not null default clock_timestamp()
);
alter table votecast_private.ballot_windows enable row level security;
revoke all on votecast_private.ballot_windows from public,anon,authenticated;
alter table votecast_private.admission_events add column ballot_action text,
  add column admission_origin text;

-- A reset or switch must never revive an old open window. Closing attendance
-- alone is allowed: active_meeting_id becomes NULL while issuance stays open.
create function votecast_private.close_ballot_window() returns trigger
language plpgsql security definer set search_path='' as $$
declare v text:=coalesce(old.vote_data#>>'{meetingDataVersions,25}','');
begin
  if (new.active_meeting_id is not null and new.active_meeting_id<>25)
    or coalesce(new.vote_data#>>'{meetingAdmissionStatus,25}','') not in ('open','closed')
    or coalesce(new.vote_data#>>'{meetingDataVersions,25}','')<>v then
    insert into votecast_private.ballot_windows(mid,version,opened,actor)
      select 25,v,false,auth.uid() where (select opened from votecast_private.ballot_windows
        where mid=25 and version=v order by seq desc limit 1);
  end if;
  return new;
end $$;
revoke all on function votecast_private.close_ballot_window() from public,anon,authenticated;
create trigger vc_close_ballot_window after update of vote_data,active_meeting_id on public.system_settings
  for each row when (new.id=1 and (new.active_meeting_id is distinct from old.active_meeting_id
    or (new.vote_data#>>'{meetingDataVersions,25}') is distinct from (old.vote_data#>>'{meetingDataVersions,25}')
    or (new.vote_data#>>'{meetingAdmissionStatus,25}') is distinct from (old.vote_data#>>'{meetingAdmissionStatus,25}'))) execute function votecast_private.close_ballot_window();

-- Account and label are supplied exclusively by the authenticated QR wrapper.
-- All writes use the same settings -> attendance lock order as apply_admission.
create function votecast_private.ballots(p_mid int,p_action text,p_data jsonb,p_account uuid,p_label text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  cfg jsonb; active_id bigint; v text; status_ text; enabled boolean;
  w votecast_private.ballot_windows%rowtype;
  duty_ text:=case when p_account is not null then 'desk' else votecast_private.operator_role() end;
  owner_ uuid:=coalesce(p_account,auth.uid());
  supervisor boolean:=false; manage boolean; issuing boolean;
  m int; old_row public.attendance%rowtype; new_id text; prev votecast_private.admission_events%rowtype;
  result jsonb;
begin
  if p_mid is distinct from 25 or owner_ is null or coalesce(duty_,'') not in ('admin','commission','desk','checkin')
      or (p_account is null and duty_='desk') then
    raise exception '교부 권한이 없습니다.' using errcode='42501';
  end if;
  if p_action='status' then
    select vote_data::jsonb,active_meeting_id into strict cfg,active_id from public.system_settings where id=1;
  else
    select vote_data::jsonb,active_meeting_id into strict cfg,active_id from public.system_settings where id=1 for update;
  end if;
  v:=coalesce(cfg#>>'{meetingDataVersions,25}','');
  status_:=coalesce(cfg#>>'{meetingAdmissionStatus,25}','idle');
  enabled:=(status_='open' and active_id is not distinct from 25)
    or (status_='closed' and (active_id is null or active_id=25));
  select * into w from votecast_private.ballot_windows where mid=25 and version=v order by seq desc limit 1;
  if duty_ in ('admin','commission') then
    supervisor:=duty_='admin' or exists(select from votecast_private.count_panels p
      where p.mid=25 and votecast_private.is_panel_chair(p));
  end if;
  manage:=supervisor and coalesce(p_data->'supervise'='true'::jsonb,false);
  if p_action='status' then
    result:=jsonb_build_object('open',enabled and coalesce(w.opened,false),'revision',coalesce(w.revision::text,'idle'),
      'available',enabled,'supervisor',supervisor,'admission',status_);
    if not enabled then return result; end if;
    return result || jsonb_build_object(
      'mine',coalesce((select jsonb_agg(a.id::text order by a.id) from public.attendance a
        join votecast_private.admission_events e on e.mid=25 and e.version=v and e.member_id=a.member_id
          and e.attendance_id=a.id::text and e.ballot_action='issue'
        where a.meeting_id=25 and a.ballot_issued and e.desk_owner=owner_ and (e.duty='desk')=(p_account is not null)),'[]'),
      'blocked',coalesce((select jsonb_agg(a.id::text order by a.id) from public.attendance a where a.meeting_id=25 and a.type='direct'
        and (a.ballot_issued is null or a.has_election is null or exists(select from public.mail_election_votes mv where mv.meeting_id=25 and mv.member_id=a.member_id)
          or exists(select from public.written_votes wr where wr.meeting_id=25 and wr.member_id=a.member_id))),'[]'),
      'desks',case when supervisor then coalesce((select jsonb_agg(t order by t.label) from (
        select coalesce(e.desk,case when e.actor is not null then
          (case e.duty when 'admin' then '관리자' when 'commission' then '위원장' else '안내데스크' end)||' '||left(e.actor::text,8)
          else '이전 기록' end) as label,count(*) as amount
        from public.attendance a join votecast_private.roster(25,cfg) rr on rr.member_id=a.member_id
        left join votecast_private.admission_events e on e.mid=25 and e.version=v and e.member_id=a.member_id and e.attendance_id=a.id::text
        where a.meeting_id=25 and a.type='direct' and a.ballot_issued group by 1) t),'[]') end);
  end if;
  if not enabled or p_data->>'revision' is distinct from coalesce(w.revision::text,'idle') then
    raise exception '교부 상태가 바뀌었습니다. 다시 확인하세요.' using errcode='VC001';
  end if;
  if p_action in ('open','close') then
    if duty_<>'admin' then raise exception '관리자만 교부를 시작·마감할 수 있습니다.' using errcode='42501'; end if;
    if coalesce(w.opened,false)=(p_action='open') then raise exception '교부 상태를 다시 확인하세요.' using errcode='VC001'; end if;
    if p_action='open' and not exists(select from public.agendas a where a.type='election' and votecast_private.meeting_for(a.id)=25)
      then raise exception '선거 안건을 확인하세요.'; end if;
    insert into votecast_private.ballot_windows(mid,version,opened,actor) values(25,v,p_action='open',auth.uid());
    return jsonb_build_object('status','saved');
  end if;
  if p_action is null or p_action not in ('issue','return') or (not manage and
      (not coalesce(w.opened,false) or duty_='commission')) then
    raise exception '교부가 진행 중이 아니거나 처리 권한이 없습니다.' using errcode='42501';
  end if;
  issuing:=p_action='issue';
  if issuing and not coalesce(w.opened,false) and w.seq is null then
    raise exception '먼저 관리자가 교부를 시작해야 합니다.';
  end if;
  m:=(p_data->>'memberId')::int;
  select * into old_row from public.attendance where meeting_id=25 and member_id=m for update;
  if old_row.id is null or old_row.id::text is distinct from p_data->>'expectedId' then
    raise exception '이미 처리되었거나 출석 정보가 변경되었습니다. 다시 조회하세요.' using errcode='VC001';
  end if;
  if old_row.type is distinct from 'direct' or not exists(select from votecast_private.roster(25,cfg) r where r.member_id=m)
    then raise exception '명부상 직접 참석자만 처리할 수 있습니다.'; end if;
  select * into prev from votecast_private.admission_events where mid=25 and version=v and member_id=m and attendance_id=old_row.id::text order by seq desc limit 1;
  if issuing then
    if p_data->'verified' is distinct from 'true'::jsonb then raise exception '본인과 선거권을 확인하세요.'; end if;
    if old_row.ballot_issued is not false or old_row.has_election is not false
      or exists(select from public.mail_election_votes mv where mv.meeting_id=25 and mv.member_id=m)
      or exists(select from public.written_votes wr where wr.meeting_id=25 and wr.member_id=m)
      or not exists(select from public.agendas a where a.type='election' and votecast_private.meeting_for(a.id)=25)
      then raise exception '기존 참여·교부 기록 또는 선거 안건을 확인하세요. 중복 교부할 수 없습니다.'; end if;
  else
    if old_row.ballot_issued is not true or p_data->'recovered' is distinct from 'true'::jsonb then
      raise exception '교부한 투표용지의 회수를 확인하세요.';
    end if;
    if not manage and (prev.ballot_action is distinct from 'issue' or prev.desk_owner is distinct from owner_
        or (prev.duty='desk') is distinct from (p_account is not null)) then
      raise exception '이 계정에서 교부한 건만 취소할 수 있습니다.' using errcode='42501';
    end if;
  end if;
  -- A new revision also invalidates any open admission/cancellation dialog.
  update public.attendance set id=default,has_election=issuing,ballot_issued=issuing
    where id=old_row.id returning id::text into new_id;
  insert into votecast_private.admission_events(mid,member_id,version,attendance_id,actor,duty,desk,desk_owner,
      ballot_action,admission_origin,before_entry,after_entry)
    values(25,m,v,new_id,case when p_account is null then auth.uid() end,duty_,p_label,owner_,p_action,
      coalesce(prev.admission_origin,old_row.id::text),
      jsonb_build_object('type','direct','has_election',old_row.has_election,'ballot_issued',old_row.ballot_issued),
      jsonb_build_object('type','direct','has_election',issuing,'ballot_issued',issuing,'ballotAction',p_action,'correction',manage));
  return jsonb_build_object('status','saved');
end $$;
revoke all on function votecast_private.ballots(int,text,jsonb,uuid,text) from public,anon,authenticated;

create function votecast_private.signed_ballots(p_mid int,p_action text,p_data jsonb) returns jsonb
language sql security definer set search_path='' as $$
  select votecast_private.ballots(p_mid,p_action,p_data,null,null)
$$;
create function public.votecast_ballots(p_mid int,p_action text,p_data jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$
  select votecast_private.signed_ballots(p_mid,p_action,p_data)
$$;
revoke all on function votecast_private.signed_ballots(int,text,jsonb),public.votecast_ballots(int,text,jsonb) from public,anon;
grant execute on function votecast_private.signed_ballots(int,text,jsonb),public.votecast_ballots(int,text,jsonb) to authenticated;

do $migration$
declare
  desk text:=replace(pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure),chr(13),'');
  core text:=replace(pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure),chr(13),'');
  receipt text:=replace(pg_get_functiondef('votecast_private.desk_receipt(integer,integer,text,uuid)'::regprocedure),chr(13),'');
  gate text:=$s$if active_id is distinct from mid or cfg->'meetingAdmissionStatus'->>mid::text is distinct from 'open' then$s$;
  lock_ text:=$s$is_save boolean:=p_action in ('new','edit','cancel');$s$;
  detail_ text:=$s$if p_action='detail' then$s$;
  guard_ text:=$s$    if mode<>'cancel' then
      if kind='proxy' and$s$;
  last_ text:=$s$      select a.* from votecast_private.admission_events a
      where a.mid=p_mid and a.member_id=p_member$s$;
begin
  if strpos(desk,gate)=0 or strpos(desk,lock_)=0 or strpos(desk,detail_)=0 or strpos(core,guard_)=0
    or strpos(receipt,last_)=0 or strpos(receipt,'e.attendance_id=p_expected')=0 then
    raise exception 'Unexpected admission/desk implementation. Check prior migrations.';
  end if;
  desk:=replace(desk,lock_,$s$is_save boolean:=p_action in ('new','edit','cancel','issue','return');$s$);
  desk:=replace(desk,gate,$s$if mid=25 and p_action='read' then
    info:=info || jsonb_build_object('ballotWindow',votecast_private.ballots(25,'status','{}',a.id,a.label));
  end if;
  if (active_id is distinct from mid or cfg->'meetingAdmissionStatus'->>mid::text is distinct from 'open')
      and not (mid=25 and (p_action in ('issue','return') or (p_action='read'
        and coalesce(info#>>'{ballotWindow,open}','false')='true'))) then$s$);
  desk:=replace(desk,detail_,$s$if p_action in ('issue','return') then
      return votecast_private.ballots(mid,p_action,p_data,a.id,a.label);
    end if;
    if p_action='detail' then$s$);
  execute desk;
  -- The general editor cannot issue or silently remove a set. A supervisor
  -- may confirm recovery as part of a combined admission correction.
  execute replace(core,guard_,$s$    if previous.ballot_issued is true and (field_desk or paper->'recovered' is distinct from 'true'::jsonb) then
      raise exception '교부한 선거용지의 회수 확인이 필요합니다.';
    end if;
    if mode='edit' and issued is true then
      raise exception '선거용지 교부 화면을 이용하세요.';
    end if;
$s$||guard_);
  -- A return restores the original admission operator, not the issue operator.
  receipt:=replace(receipt,last_,$s$      select a.* from votecast_private.admission_events a
      where a.mid=p_mid and a.member_id=p_member
        and a.attendance_id=coalesce((select b.admission_origin from votecast_private.admission_events b
          where b.mid=a.mid and b.member_id=a.member_id and b.version=a.version
          and b.attendance_id=p_expected and b.ballot_action='return' order by b.seq desc limit 1),p_expected)
        and a.ballot_action is null$s$);
  execute replace(receipt,'and e.attendance_id=p_expected','');
end $migration$;
notify pgrst,'reload schema';
commit;
