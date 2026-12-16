-- Apply after commission_written_admission. Existing attendance and ballots stay in place.
begin;
set local lock_timeout = '5s';
do $before$
begin
  if not exists(select from pg_proc where oid=to_regprocedure('votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)')
      and md5(replace(prosrc,chr(13),'')) in ('b810a50d4ec24965f69d3edabe626728','95e62cfbde7933d035e80e55e77358b0'))
     or not exists(select from pg_proc where oid=to_regprocedure('votecast_private.totals(bigint)')
      and md5(replace(prosrc,chr(13),'')) in ('0701b151745381b8a844b3e19a896c59','19c822763e69ab92845719240570cf68')) then
    raise exception 'Unexpected VoteCast function version. Check the earlier migrations.';
  end if;
end $before$;

-- Quorum uses all written attendees. The separate complete flag still checks actual votes.
create or replace function votecast_private.totals(aid bigint)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with target as (
    select a.id, a.type='election' as election, votecast_private.meeting_for(a.id) as mid
    from public.agendas a where a.id=aid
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
    'totalMembers',members,'direct',direct,'proxy',proxy,
    'total',direct + (case when election then actual else proxy+expected end),
    'fixedAttendanceLabel',case when election then '우편투표' else '서면결의서' end,
    'fixedAttendanceCount',case when election then actual else expected end,'complete',expected=actual and unexpected=0 and mid is not null,
    'onsite',direct + (case when election then 0 else proxy end),
    'fixed',jsonb_build_object('yes',y,'no',n,'abstain',ab))
  from counts cross join target
$$;

-- Reuse the existing derived totals for older reports without changing snapshots.
create or replace function votecast_private.refresh_vote_counts(mid integer, changed bigint[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare item record; stats jsonb;
begin
  for item in select id from public.agendas a where a.type<>'folder'
    and (changed is null or a.id=any(changed))
    and votecast_private.meeting_for(a.id)=mid order by id for update loop
    stats:=votecast_private.totals(item.id);
    update public.agendas set
      written_yes=case when type='election' then 0 else (stats#>>'{fixed,yes}')::int end,
      written_no=case when type='election' then 0 else (stats#>>'{fixed,no}')::int end,
      written_abstain=case when type='election' then 0 else (stats#>>'{fixed,abstain}')::int end,
      votes_yes=onsite_yes+(stats#>>'{fixed,yes}')::int,
      votes_no=onsite_no+(stats#>>'{fixed,no}')::int,
      votes_abstain=onsite_abstain+(stats#>>'{fixed,abstain}')::int
    where id=item.id;
  end loop;
end $$;
revoke execute on function votecast_private.refresh_vote_counts(integer,bigint[]) from public,anon,authenticated;

-- Only called by admit while holding the settings row lock. One request saves
-- changed cells in a single member row or agenda column, never a whole matrix.
create or replace function votecast_private.count_written(mid integer, entries jsonb, settings jsonb, active_id bigint)
returns bigint[] language plpgsql security invoker set search_path = ''
as $$
declare
  entry record; changed bigint[]; original text; status text; n integer;
begin
  status:=settings->'meetingAdmissionStatus'->>mid::text;
  if coalesce(status,'') not in ('open','closed')
     or (status='open' and active_id is distinct from mid)
     or coalesce(settings->'writtenCountingStatus'->>mid::text,status) <> 'open' then
    raise exception '서면 개표가 열려 있지 않습니다.';
  end if;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries)=0 then
    raise exception '입력할 서면 응답을 확인하세요.';
  end if;
  select array_agg(distinct x.agenda_id),count(distinct (x.agenda_id,x.member_id))
    into changed,n from jsonb_to_recordset(entries) x(agenda_id bigint, member_id bigint);
  if n <> jsonb_array_length(entries) then raise exception '같은 조합원과 안건의 응답이 중복되었습니다.'; end if;

  -- Lock in agenda order before changing any votes, also serializing against confirmation.
  perform a.id from public.agendas a where a.id=any(changed)
    and a.type not in ('folder','election') and votecast_private.meeting_for(a.id)=mid
    and a.vote_snapshot is null order by a.id for update;
  get diagnostics n = row_count;
  if n <> cardinality(changed) then raise exception '다른 총회, 선거 또는 확정된 안건은 개표할 수 없습니다.'; end if;

  for entry in select * from jsonb_to_recordset(entries)
    x(agenda_id integer,member_id integer,attendance_id text,expected_vote text,choice text,agenda_title text)
  loop
    if entry.choice is null or entry.choice not in ('yes','no','abstain','clear') then
      raise exception '찬성, 반대, 기권 또는 입력 취소를 선택하세요.';
    end if;
    if not exists(select from public.attendance a join votecast_private.roster(mid,settings) r
      on r.member_id=a.member_id where a.meeting_id=mid and a.member_id=entry.member_id
      and a.id::text=entry.attendance_id and a.type='written')
      or not exists(select from public.agendas where id=entry.agenda_id and title=entry.agenda_title) then
      raise exception '서면 접수 또는 안건이 변경되었습니다. 다시 확인하세요.' using errcode='VC001';
    end if;
    select id::text into original from public.written_votes
      where meeting_id=mid and member_id=entry.member_id and agenda_id=entry.agenda_id for update;
    if original is distinct from entry.expected_vote or (entry.choice='clear' and original is null) then
      raise exception '다른 단말에서 입력한 표가 있습니다. 다시 확인하세요.' using errcode='VC001';
    end if;
    if original is not null then
      delete from public.written_votes where id::text=original;
    end if;
    if entry.choice <> 'clear' then
      insert into public.written_votes(meeting_id,member_id,agenda_id,choice)
        values(mid,entry.member_id,entry.agenda_id,entry.choice);
    end if;
  end loop;
  return changed;
end $$;
revoke execute on function votecast_private.count_written(integer,jsonb,jsonb,bigint) from public,anon,authenticated;

-- Lock the admission state for the duration of the transaction.
create or replace function votecast_private.admit(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  settings jsonb; current_mid bigint; current_id text; wanted integer; actual integer; valid integer;
  rows_to_save jsonb; changed bigint[];
  written_only boolean := coalesce(mode in ('written_register','written_cancel','written_count'),false);
  operator_role text := votecast_private.operator_role();
  previous public.attendance%rowtype;
begin
  if auth.uid() is null or not (
      operator_role='admin'
      or (written_only and operator_role='commission')
      or (not written_only and operator_role='checkin')
  ) then
    raise exception '접수 권한이 없습니다.' using errcode='42501';
  end if;
  select vote_data::jsonb,active_meeting_id into settings,current_mid from public.system_settings where id=1 for update;
  if mode='written_count' then
    changed:=votecast_private.count_written(mid,written,settings,current_mid);
    perform votecast_private.refresh_vote_counts(mid,changed);
    return;
  end if;
  if written is not null and written <> '[]'::jsonb then
    raise exception '서면 응답은 개표 화면에서 입력하세요. 이전 화면은 새로고침하세요.';
  end if;
  if current_mid is distinct from mid or (settings->'meetingAdmissionStatus'->>mid::text) is distinct from 'open' then
    raise exception '접수가 마감되었거나 진행 중인 총회가 아닙니다.';
  end if;
  -- Each edit replaces the attendance row. An old phone dialog cannot edit or cancel its replacement.
  select a.* into previous from public.attendance a
    where a.meeting_id=mid and a.member_id=member for update;
  current_id:=previous.id::text;
  if written_only then
    mode:=case when mode='written_cancel' then 'cancel'
               when expected_id is null then 'new' else 'edit' end;
  end if;
  if mode not in ('new','edit','cancel') or mode is null
     or (mode='new' and current_id is not null)
     or (mode<>'new' and (current_id is null or expected_id is distinct from current_id)) then
    raise exception '접수 상태가 변경되었습니다. 목록에서 다시 확인하세요.' using errcode='VC001';
  end if;
  if written_only then
    if (mode<>'cancel' and previous.type is not null)
       or (mode='cancel' and previous.type is distinct from 'written') then
      raise exception '기존 접수 유형을 확인하세요. 선관위는 서면결의서만 변경할 수 있습니다.';
    end if;
    -- Derive every non-written field on the server, including mail-only participation.
    kind:='written';
    election:=coalesce(previous.has_election,false);
    issued:=coalesce(previous.ballot_issued,false);
    proxy:=null;
    mail:=null;
  end if;
  if (mode='cancel' or kind is distinct from 'written') and exists(
    select from public.written_votes where meeting_id=mid and member_id=member
  ) then
    raise exception '개표된 서면 응답이 있어 접수를 변경할 수 없습니다. 서면 개표에서 먼저 확인하세요.';
  end if;
  if mode <> 'cancel' then
    if not exists(select from votecast_private.roster(mid,settings) r where r.member_id=member)
      or (kind is null and not coalesce(election,false)) or kind not in ('direct','proxy','written') then
      raise exception '총회 명부와 참여 유형을 확인하세요.';
    end if;
    if kind='written' and not exists(select from public.agendas a where a.type not in ('folder','election')
      and votecast_private.meeting_for(a.id)=mid) then raise exception '서면결의 대상 안건이 없습니다.'; end if;
    if not written_only then
      rows_to_save:=coalesce(mail,'[]'::jsonb);
      wanted:=0;
      if coalesce(election,false) and kind is distinct from 'direct' then
        select count(*) into wanted from public.agendas a where a.type='election' and votecast_private.meeting_for(a.id)=mid;
        if wanted=0 then raise exception '접수 가능한 안건이 없습니다.'; end if;
      end if;
      select count(*),count(distinct a.id) into actual,valid
        from jsonb_to_recordset(rows_to_save) as b(agenda_id integer,choice text)
        left join public.agendas a on a.id=b.agenda_id and a.type='election'
          and votecast_private.meeting_for(a.id)=mid and b.choice in ('yes','no','abstain');
      if wanted<>actual or valid<>actual then raise exception '우편투표 원본 표가 누락되었거나 잘못되었습니다.'; end if;
    end if;
  end if;
  if current_id is not null then
    if not written_only then
      delete from public.mail_election_votes where meeting_id=mid and member_id=member;
    end if;
    delete from public.attendance where meeting_id=mid and member_id=member;
  end if;
  if written_only and mode='cancel' and election then
    insert into public.attendance(meeting_id,member_id,type,has_election,ballot_issued)
      values(mid,member,null,true,issued);
  elsif mode <> 'cancel' then
    insert into public.attendance(meeting_id,member_id,type,has_election,ballot_issued,proxy_name)
      values(mid,member,kind,coalesce(election,false),coalesce(issued,false),case when kind='proxy' then proxy end);
    insert into public.mail_election_votes(meeting_id,member_id,agenda_id,choice)
      select mid,member,b.agenda_id,b.choice from jsonb_to_recordset(mail) b(agenda_id integer,choice text);
  end if;
  -- Written attendance changes do not create, remove or modify any counted choices.
  if not written_only then perform votecast_private.refresh_vote_counts(mid,null); end if;
end $$;

revoke execute on function votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) from public,anon;
grant execute on function votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) to authenticated;
do $verify$
begin
  if exists(select from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
    where ns.nspname='votecast_private' and p.proname in ('count_written','refresh_vote_counts')
    and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))) then
    raise exception 'Internal helper permissions are incorrect';
  end if;
end $verify$;
commit;
