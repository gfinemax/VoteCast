begin;
set local lock_timeout='5s';

-- This journal contains attendance changes only. Never include individual votes.
create table votecast_private.admission_events (
  seq bigint generated always as identity primary key,
  mid integer not null, member_id integer not null, version text not null,
  attendance_id text, actor uuid, duty text not null, desk text,
  before_entry jsonb, after_entry jsonb, recorded_at timestamptz not null default clock_timestamp()
);
create index admission_events_lookup on votecast_private.admission_events(mid,version,member_id,seq desc);
alter table votecast_private.admission_events enable row level security;
revoke all on votecast_private.admission_events from public, anon, authenticated;

-- Keep the original row locks, revision checks, QR waiting gate and secret ballot rules.
do $migration$
declare
  core text := pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure);
  desk text := pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure);
  sheet text := pg_get_functiondef('votecast_private.count_sheet(integer,text,jsonb)'::regprocedure);
  finish text := 'if not written_only then perform votecast_private.refresh_vote_counts(mid,null); end if;';
  save_call text := 'perform votecast_private.apply_admission(p_action,mid,member';
  read_point text := 'select * into p from votecast_private.count_panels where mid=p_mid;';
begin
  if strpos(core,finish)=0 or strpos(desk,save_call)=0 or strpos(sheet,read_point)=0
    or not exists(select from pg_proc where oid='votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure
      and md5(replace(prosrc,chr(13),''))='bec92df5c6c63f7fff58c5b590ecb7bf') then
    raise exception 'Unexpected admission workflow. Check prior migrations.';
  end if;
  -- Both authorized entry points set this transaction-local label themselves.
  execute replace(desk,save_call,$sql$perform set_config('votecast.desk_label',a.label,true);
    $sql$||save_call);
  execute replace(core,finish,finish||$sql$
  insert into votecast_private.admission_events(mid,member_id,version,attendance_id,actor,duty,desk,before_entry,after_entry)
  select mid,member,coalesce(settings#>>array['meetingDataVersions',mid::text],''),r.id::text,
    case when src.label is null then auth.uid() end,
    case when src.label is not null then 'desk' else votecast_private.operator_role() end,src.label,
    case when previous.id is not null then jsonb_build_object('type',previous.type,'has_election',previous.has_election,
      'proxy_name',case when previous.type='proxy' then previous.proxy_name end,'ballot_issued',previous.ballot_issued) end,
    case when r.id is not null then jsonb_build_object('type',r.type,'has_election',r.has_election,
      'proxy_name',case when r.type='proxy' then r.proxy_name end,'ballot_issued',r.ballot_issued) end
  from (select nullif(current_setting('votecast.desk_label',true),'') as label) src
  left join public.attendance r on r.meeting_id=mid and r.member_id=member;
  $sql$);
  execute replace(sheet,read_point,$sql$
  if p_action='admission_history' then
    if coalesce(votecast_private.operator_role(),'') not in ('admin','commission') then
      raise exception '접수 이력 조회 권한이 없습니다.' using errcode='42501';
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',e.seq,'member',e.member_id,'record',e.attendance_id,
      'at',e.recorded_at,'desk',e.desk,'duty',e.duty,'actor',left(e.actor::text,8),'before',e.before_entry,'after',e.after_entry)
      order by e.seq desc) from votecast_private.admission_events e where e.mid=p_mid and e.version=v),'[]');
  end if;
  $sql$||read_point);
end $migration$;

create or replace function votecast_private.admit(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  written_only boolean := coalesce(mode in ('written_register','written_cancel','written_count'),false);
  operator_role text := coalesce(votecast_private.operator_role(),'');
begin
  if auth.uid() is null or not (operator_role in ('admin','commission')
      or (not written_only and operator_role='checkin')) then
    raise exception '접수 권한이 없습니다.' using errcode='42501';
  end if;
  if operator_role='commission' and not written_only then
    -- Serialize with reassignment (same lock order as count_sheet).
    perform 1 from public.system_settings where id=1 for update;
    if not exists(select from votecast_private.count_panels p where p.mid=$2
        and p.chair=auth.uid() and votecast_private.count_staff(array[p.chair])) then
      raise exception '접수 권한이 없습니다.' using errcode='42501';
    end if;
    if mode<>'cancel' and kind='proxy' and (nullif(trim(proxy),'') is null or length(proxy)>100) then
      raise exception '대리인 성명을 확인하세요.';
    end if;
  end if;
  perform set_config('votecast.desk_label','',true);
  perform votecast_private.apply_admission(mode,mid,member,kind,election,issued,proxy,written,mail,expected_id);
end $$;
notify pgrst,'reload schema';
commit;
