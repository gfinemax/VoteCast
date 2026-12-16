-- Keep the existing RPC signature and grants. Written-only requests share the admission lock.
begin;
set local lock_timeout = '5s';

-- Lock the admission state for the duration of the transaction.
create or replace function votecast_private.admit(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  settings jsonb; current_mid bigint; current_id text; wanted integer; actual integer; valid integer;
  is_mail boolean; rows_to_save jsonb; item record; stats jsonb;
  written_only boolean := coalesce(mode in ('written_save','written_cancel'),false);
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
    if (previous.type is not null and previous.type <> 'written')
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
  if mode <> 'cancel' then
    if not exists(select from votecast_private.roster(mid,settings) r where r.member_id=member)
      or (kind is null and not coalesce(election,false)) or kind not in ('direct','proxy','written') then
      raise exception '총회 명부와 참여 유형을 확인하세요.';
    end if;
    foreach is_mail in array array[false,true] loop
      continue when written_only and is_mail;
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
    insert into public.written_votes(meeting_id,member_id,agenda_id,choice)
      select mid,member,b.agenda_id,b.choice from jsonb_to_recordset(written) b(agenda_id integer,choice text);
    insert into public.mail_election_votes(meeting_id,member_id,agenda_id,choice)
      select mid,member,b.agenda_id,b.choice from jsonb_to_recordset(mail) b(agenda_id integer,choice text);
  end if;
  -- Keep compatibility counters consistent for older reports without modifying frozen snapshots.
  for item in select id from public.agendas a where a.type<>'folder'
    and (not written_only or a.type <> 'election')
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

revoke execute on function votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) from public,anon;
grant execute on function votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) to authenticated;
commit;
