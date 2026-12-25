begin;
set local lock_timeout='5s';

-- Labels are reusable. Never grant a new QR account access to a namesake's history.
alter table votecast_private.admission_events add column desk_owner uuid;

-- Only the two authenticated entry points supply the account. Re-evaluate the
-- same predicate under the admission lock on every edit and cancellation.
create function votecast_private.desk_receipt(p_mid integer,p_member integer,p_expected text,p_account uuid)
returns jsonb language sql stable security invoker set search_path=''
as $$
  select coalesce((
    select jsonb_build_object('canCorrect',true,'at',e.recorded_at)
    from public.system_settings s
    join public.attendance r on r.meeting_id=p_mid and r.member_id=p_member
    cross join lateral (
      select a.* from votecast_private.admission_events a
      where a.mid=p_mid and a.member_id=p_member
        and a.version=coalesce(s.vote_data#>>array['meetingDataVersions',p_mid::text],'')
      order by a.seq desc limit 1
    ) e
    where p_mid=25 and s.id=1 and s.active_meeting_id=p_mid
      and s.vote_data#>>array['meetingAdmissionStatus',p_mid::text]='open'
      and r.id::text=p_expected and e.attendance_id=p_expected
      and r.type in ('direct','proxy') and not coalesce(r.has_election,false)
      and not coalesce(r.ballot_issued,false)
      and ((p_account is not null and e.duty='desk' and e.desk_owner=p_account)
        or (p_account is null and e.actor=auth.uid() and (e.duty='checkin'
          or (e.duty='admin' and e.desk_owner=auth.uid()))))
      and exists(select from votecast_private.roster(p_mid,s.vote_data::jsonb) m where m.member_id=p_member)
      and not exists(select from public.written_votes w where w.meeting_id=p_mid and w.member_id=p_member)
      and not exists(select from public.mail_election_votes v where v.meeting_id=p_mid and v.member_id=p_member)
  ),'{"canCorrect":false}'::jsonb)
$$;
revoke all on function votecast_private.desk_receipt(integer,integer,text,uuid) from public,anon,authenticated;

create function votecast_private.signed_desk_receipt(p_mid integer,p_member integer,p_expected text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or coalesce(votecast_private.operator_role(),'') not in ('admin','checkin') then
    raise exception '안내데스크 권한이 없습니다.' using errcode='42501';
  end if;
  return votecast_private.desk_receipt(p_mid,p_member,p_expected,null);
end $$;
create function public.votecast_desk_receipt(p_mid integer,p_member integer,p_expected text)
returns jsonb language sql stable security invoker set search_path=''
as $$ select votecast_private.signed_desk_receipt(p_mid,p_member,p_expected) $$;
revoke all on function votecast_private.signed_desk_receipt(integer,integer,text),
  public.votecast_desk_receipt(integer,integer,text) from public,anon;
grant execute on function votecast_private.signed_desk_receipt(integer,integer,text),
  public.votecast_desk_receipt(integer,integer,text) to authenticated;

-- Preserve the established role/assigned chair checks in admit(), QR approval,
-- expected ID guard, counting rules, history and locks in apply_admission().
do $migration$
declare
  core text := replace(pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure),chr(13),'');
  desk text := replace(pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure),chr(13),'');
  old_status text := $sql$if current_mid is distinct from mid or (settings->'meetingAdmissionStatus'->>mid::text) is distinct from 'open' then$sql$;
  old_guard text := $sql$    field_desk:=nullif(current_setting('votecast.desk_label',true),'') is not null
      or auth.uid() is null or coalesce(votecast_private.operator_role(),'')='checkin';
    if field_desk and (mode<>'new' or kind is null or kind not in ('direct','proxy')
        or (kind='proxy' and coalesce(election,false))) then
      raise exception '안내데스크는 직접·대리 신규 접수만 가능합니다. 선관위에 요청하세요.';
    end if;$sql$;
  old_detail text := $sql$if mid=25 then raise exception '기존 접수 변경은 선관위에 요청하세요.'; end if;$sql$;
  label text := $sql$perform set_config('votecast.desk_label',a.label,true);$sql$;
  columns_ text := 'actor,duty,desk,before_entry,after_entry)';
  source_ text := 'end,src.label,';
begin
  if strpos(core,old_status)=0 or strpos(core,old_guard)=0 or strpos(core,columns_)=0
      or strpos(core,source_)=0 or strpos(desk,old_detail)=0 or strpos(desk,label)=0
      or strpos(core,'paper:=written') not between 1 and strpos(core,old_status) then
    raise exception 'Unexpected desk or admission function. Verify prior migrations.';
  end if;
  desk:=replace(desk,old_detail,$sql$if mid=25 then
        return jsonb_build_object('status','detail') ||
          votecast_private.desk_receipt(mid,member,p_data->>'expectedId',a.id);
      end if;$sql$);
  execute replace(desk,label,label||$sql$
    perform set_config('votecast.desk_id',a.id::text,true);$sql$);

  core:=replace(core,old_status,$sql$if (current_mid is distinct from mid or (settings->'meetingAdmissionStatus'->>mid::text) is distinct from 'open')
      and not coalesce(mid=25 and mode in ('edit','cancel')
        and settings->'meetingAdmissionStatus'->>mid::text='closed'
        and paper->'committeeCorrection'='true'::jsonb and paper->'fieldDesk' is distinct from 'true'::jsonb
        and nullif(current_setting('votecast.desk_label',true),'') is null
        and auth.uid() is not null and votecast_private.operator_role() in ('admin','commission'),false) then$sql$);
  core:=replace(core,old_guard,$sql$    field_desk:=nullif(current_setting('votecast.desk_label',true),'') is not null
      or auth.uid() is null or coalesce(votecast_private.operator_role(),'')='checkin'
      or coalesce(paper->'fieldDesk'='true'::jsonb,false);
    if field_desk then
      if (mode<>'cancel' and (kind is null or kind not in ('direct','proxy')))
          or coalesce(election,false) or coalesce(issued,false) or coalesce(mail,'[]'::jsonb)<>'[]'::jsonb then
        raise exception '안내데스크는 직접·대리 출석만 처리합니다. 선거용지는 선관위에 문의하세요.';
      end if;
      if mode in ('edit','cancel') and (votecast_private.desk_receipt(mid,member,expected_id,
          case when nullif(current_setting('votecast.desk_label',true),'') is not null
            then nullif(current_setting('votecast.desk_id',true),'')::uuid end)->'canCorrect') is distinct from 'true'::jsonb then
        raise exception '이 데스크에서 처리한 출석만 변경할 수 있습니다. 선관위에 요청하세요.' using errcode='42501';
      end if;
    end if;$sql$);
  core:=replace(core,columns_,'actor,duty,desk,desk_owner,before_entry,after_entry)');
  execute replace(core,source_,source_||$sql$
    case when mid=25 and field_desk then case when src.label is not null
      then nullif(current_setting('votecast.desk_id',true),'')::uuid else auth.uid() end end,$sql$);
end $migration$;
notify pgrst,'reload schema';
commit;
