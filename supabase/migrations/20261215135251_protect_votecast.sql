-- Apply after the split ballot, attendance, presentation and snapshot schema.
begin;
create schema if not exists votecast_private;
revoke all on schema votecast_private from public, anon, authenticated;
grant usage on schema votecast_private to authenticated;

create function votecast_private.operator_role() returns text
language sql stable security invoker set search_path = ''
as $$ select coalesce(auth.jwt()->'app_metadata'->>'votecast_role','') $$;

alter table public.agendas add column if not exists vote_revision bigint not null default 0;
create unique index if not exists votecast_one_admission on public.attendance(meeting_id, member_id);

-- Restrictive policies also constrain any pre-existing permissive policies.
do $$
declare t text; roles text; writers text; cmd text; predicate text;
begin
  foreach t in array array['members','attendance','agendas','written_votes','mail_election_votes','system_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    roles := '(''admin'', ''commission'', ''checkin'')';
    execute format('create policy vc_read on public.%I for select to authenticated using (true)', t);
    execute format('create policy vc_read_limit on public.%I as restrictive for select to authenticated using ((select votecast_private.operator_role()) in %s)', t, roles);
    if t in ('members','agendas','system_settings') then
      foreach cmd in array array['insert','update','delete'] loop
        if t='system_settings' and cmd <> 'update' then continue; end if;
        writers := case when t='agendas' and cmd='update' then '(''admin'',''commission'')' else '(''admin'')' end;
        predicate := '(select votecast_private.operator_role()) in ' || writers;
        execute format('grant %s on public.%I to authenticated',cmd,t);
        execute format('create policy %I on public.%I for %s to authenticated %s (true)', 'vc_'||cmd,t,cmd,case when cmd='insert' then 'with check' else 'using' end);
        execute format('create policy %I on public.%I as restrictive for %s to authenticated %s (%s)', 'vc_limit_'||cmd,t,cmd,case when cmd='insert' then 'with check' else 'using' end,predicate);
      end loop;
    end if;
  end loop;
end $$;

-- Restrict writes on optional media resources without changing public playback.
do $$
declare
  media_guard text := $expr$bucket_id not in ('bgm-files','agenda-materials')
    or coalesce((select auth.jwt()->'app_metadata'->>'votecast_role'),'')='admin'$expr$;
begin
  if to_regclass('public.bgm_tracks') is not null then
    alter table public.bgm_tracks enable row level security;
    revoke all on public.bgm_tracks from public, anon, authenticated;
    grant select,insert,delete on public.bgm_tracks to authenticated;
    create policy vc_audio on public.bgm_tracks as restrictive for all to authenticated
      using ((select votecast_private.operator_role())='admin')
      with check ((select votecast_private.operator_role())='admin');
  end if;
  if to_regclass('storage.objects') is not null then
    execute format('create policy vc_upload on storage.objects as restrictive for insert to anon, authenticated with check (%s)', media_guard);
    execute format('create policy vc_replace on storage.objects as restrictive for update to anon, authenticated using (%s) with check (%s)', media_guard, media_guard);
    execute format('create policy vc_remove on storage.objects as restrictive for delete to anon, authenticated using (%s)', media_guard);
  end if;
end $$;

-- Eligibility is scoped to the meeting folder, including the member's joining order.
create function votecast_private.roster(mid bigint, settings jsonb)
returns table(member_id bigint) language sql stable security invoker set search_path = ''
as $$
  select m.id::bigint from public.members m
  join public.agendas meeting on meeting.id=mid and meeting.type='folder'
  left join public.agendas joined on joined.id::text=settings->'memberJoinedMeetingId'->>m.id::text
      and joined.type='folder'
  where coalesce((to_jsonb(m)->>'is_active')::boolean,true)
    and (joined.id is null or (joined.order_index,joined.id) <= (meeting.order_index,meeting.id))
    and not exists (
      select from jsonb_array_elements_text(coalesce(settings->'inactiveMemberIdsByMeeting'->mid::text,
        settings->'inactiveMemberIds','[]'::jsonb)) excluded(id) where excluded.id=m.id::text)
$$;

create function votecast_private.meeting_for(aid bigint)
returns bigint language sql stable security invoker set search_path = ''
as $$
  select f.id from public.agendas f join public.agendas a on a.id=aid
  where f.type='folder' and (f.order_index,f.id)<=(a.order_index,a.id)
  order by f.order_index desc,f.id desc limit 1
$$;

-- Only aggregate counts are returned. Written and mail votes are never inferred.
create function votecast_private.totals(aid bigint)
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
    'fixedAttendanceCount',actual,'complete',expected=actual and unexpected=0 and mid is not null,
    'onsite',direct + (case when election then 0 else proxy end),
    'fixed',jsonb_build_object('yes',y,'no',n,'abstain',ab))
  from counts cross join target
$$;

-- Lock the admission state for the duration of the transaction.
create function votecast_private.admit(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  settings jsonb; current_mid bigint; current_id text; wanted integer; actual integer; valid integer;
  is_mail boolean; rows_to_save jsonb; item record; stats jsonb;
begin
  if auth.uid() is null or votecast_private.operator_role() not in ('admin','checkin') then
    raise exception '접수 권한이 없습니다.' using errcode='42501';
  end if;
  select vote_data::jsonb,active_meeting_id into settings,current_mid from public.system_settings where id=1 for update;
  if current_mid is distinct from mid or (settings->'meetingAdmissionStatus'->>mid::text) is distinct from 'open' then
    raise exception '접수가 마감되었거나 진행 중인 총회가 아닙니다.';
  end if;
  -- Each edit replaces the attendance row. An old phone dialog cannot edit or cancel its replacement.
  select a.id::text into current_id from public.attendance a
    where a.meeting_id=mid and a.member_id=member for update;
  if mode not in ('new','edit','cancel') or mode is null
     or (mode='new' and current_id is not null)
     or (mode<>'new' and (current_id is null or expected_id is distinct from current_id)) then
    raise exception '접수 상태가 변경되었습니다. 목록에서 다시 확인하세요.' using errcode='VC001';
  end if;
  if mode <> 'cancel' then
    if not exists(select from votecast_private.roster(mid,settings) r where r.member_id=member)
      or (kind is null and not coalesce(election,false)) or kind not in ('direct','proxy','written') then
      raise exception '총회 명부와 참여 유형을 확인하세요.';
    end if;
    foreach is_mail in array array[false,true] loop
      rows_to_save := coalesce(case when is_mail then mail else written end,'[]'::jsonb);
      select count(*) into wanted from public.agendas a
        where a.type<>'folder' and (a.type='election')=is_mail and votecast_private.meeting_for(a.id)=mid;
      if (case when is_mail then coalesce(election,false) and kind is distinct from 'direct' else kind is not distinct from 'written' end) then
        if wanted=0 then raise exception '접수 가능한 안건이 없습니다.'; end if;
      else wanted:=0; end if;
      select count(*),count(distinct a.id) into actual,valid
        from jsonb_to_recordset(rows_to_save) as b(agenda_id integer, choice text)
        left join public.agendas a on a.id=b.agenda_id and a.type<>'folder' and (a.type='election')=is_mail
          and votecast_private.meeting_for(a.id)=mid and b.choice in ('yes','no','abstain');
      if wanted<>actual or valid<>actual then raise exception '안건별 원본 표가 누락되었거나 잘못되었습니다.'; end if;
    end loop;
  end if;
  if current_id is not null then
    delete from public.written_votes where meeting_id=mid and member_id=member;
    delete from public.mail_election_votes where meeting_id=mid and member_id=member;
    delete from public.attendance where meeting_id=mid and member_id=member;
  end if;
  if mode <> 'cancel' then
    insert into public.attendance(meeting_id,member_id,type,has_election,ballot_issued,proxy_name)
      values(mid,member,kind,coalesce(election,false),coalesce(issued,false),case when kind='proxy' then proxy end);
    insert into public.written_votes(meeting_id,member_id,agenda_id,choice)
      select mid,member,b.agenda_id,b.choice from jsonb_to_recordset(written) b(agenda_id integer,choice text);
    insert into public.mail_election_votes(meeting_id,member_id,agenda_id,choice)
      select mid,member,b.agenda_id,b.choice from jsonb_to_recordset(mail) b(agenda_id integer,choice text);
  end if;
  -- Keep compatibility counters consistent for older reports without modifying frozen snapshots.
  for item in select id from public.agendas a where a.type<>'folder'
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

create function public.votecast_admit(mode text, mid integer, member integer, kind text default null,
    election boolean default false, issued boolean default false, proxy text default null,
    written jsonb default null, mail jsonb default null, expected_id text default null)
returns void language sql security invoker set search_path = ''
as $$ select votecast_private.admit(mode,mid,member,kind,election,issued,proxy,written,mail,expected_id) $$;

create function votecast_private.guard_decision() returns trigger language plpgsql
security invoker set search_path = ''
as $$
declare stats jsonb; snap jsonb; eligible int; actual int; present bigint; members bigint;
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
    quorum:=(case when special then 3*present >= 2*members else 2*present > members end)
      and (old.type<>'election' or 5*(stats->>'direct')::bigint >= members);
    passed:=present>0 and (case when special then 3*new.votes_yes::bigint >= 2*present
      else 2*new.votes_yes::bigint > present end);
    outcome:=coalesce(snap->>'result','');
    if snap is not null and (
        old.type='folder' or new.type is distinct from old.type or not (stats->>'complete')::boolean
        or outcome not in ('WITHDRAWN','ADJOURNED','CONDITIONAL_PASSED','PENDING','PASSED','FAILED')
        or (outcome not in ('WITHDRAWN','ADJOURNED') and (not quorum or actual<>eligible))
        or (outcome in ('WITHDRAWN','CONDITIONAL_PASSED') and coalesce(trim(snap->>'resultReason'),'')='')
        or (outcome='PENDING' and old.type<>'election')
        or (outcome in ('PASSED','FAILED') and (outcome='PASSED')<>passed)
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
create trigger vc_guard_decision before update on public.agendas for each row execute function votecast_private.guard_decision();

create function votecast_private.projector() returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare s record; stats jsonb; items jsonb; published jsonb;
begin
  if auth.uid() is null or votecast_private.operator_role() not in ('admin','projector') then
    raise exception '송출 권한이 없습니다.' using errcode='42501';
  end if;
  select * into strict s from public.system_settings where id=1;
  stats:=votecast_private.totals(s.current_agenda_id);
  select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'type',a.type,
    'presentation_source',a.presentation_source,'start_page',a.start_page,'updated_at',to_jsonb(a)->'updated_at')
    order by a.order_index,a.id) into items from public.agendas a;
  select jsonb_object_agg(key,value) into published from jsonb_each(s.vote_data::jsonb)
    where key in ('__syncVersion','presentationPage','resultAgendaId','resultDeclaration','resultVotesYes',
      'resultVotesNo','resultVotesAbstain','resultTotalAttendance','resultIsPassed');
  return jsonb_build_object('agendas',coalesce(items,'[]'::jsonb),'currentAgendaId',s.current_agenda_id,
    'projectorMode',s.projector_mode,'voteData',coalesce(published,'{}'::jsonb),
    'projectorData',jsonb_build_object('agendaId',s.projector_data::jsonb->'agendaId',
      'presentationPage',s.projector_data::jsonb->'presentationPage'),
    'displayStats',coalesce(stats-'fixed','{"totalMembers":0,"direct":0,"proxy":0,"total":0,"fixedAttendanceCount":0}'::jsonb));
end $$;

create function public.votecast_projector() returns jsonb language sql stable security invoker set search_path = ''
as $$ select votecast_private.projector() $$;

revoke execute on all functions in schema votecast_private from public,anon;
grant execute on all functions in schema votecast_private to authenticated;
revoke execute on function public.votecast_projector(),public.votecast_admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) from public,anon;
grant execute on function public.votecast_projector(),public.votecast_admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) to authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('check_in_member','cancel_check_in_member','replace_check_in_member') loop
    execute format('revoke execute on function %s from public,anon,authenticated',f.signature);
  end loop;
end $$;
commit;
