-- Temporary check-in accounts are scoped to one meeting, independent of personal logins.
begin;
set local lock_timeout = '5s';
do $guard$
begin
  if not exists(select from pg_proc where oid=to_regprocedure('votecast_private.admit(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)')
    and md5(replace(prosrc,chr(13),''))='95e62cfbde7933d035e80e55e77358b0') then
    raise exception 'Check the deployed admission function before applying this migration';
  end if;
end $guard$;

-- Share the existing atomic admission logic. Only the two authorized wrappers can call it.
create function votecast_private.apply_admission(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  settings jsonb; current_mid bigint; current_id text; wanted integer; actual integer; valid integer;
  rows_to_save jsonb; changed bigint[];
  written_only boolean := coalesce(mode in ('written_register','written_cancel','written_count'),false);
  previous public.attendance%rowtype;
begin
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
revoke all on function votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text) from public,anon,authenticated;

create or replace function votecast_private.admit(mode text, mid integer, member integer, kind text,
    election boolean, issued boolean, proxy text, written jsonb, mail jsonb, expected_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  written_only boolean := coalesce(mode in ('written_register','written_cancel','written_count'),false);
  operator_role text := votecast_private.operator_role();
begin
  if auth.uid() is null or not (
      operator_role='admin'
      or (written_only and operator_role='commission')
      or (not written_only and operator_role='checkin')
  ) then
    raise exception '접수 권한이 없습니다.' using errcode='42501';
  end if;
  perform votecast_private.apply_admission(mode,mid,member,kind,election,issued,proxy,written,mail,expected_id);
end $$;

create schema desk_private;
revoke all on schema desk_private from public,anon,authenticated;
grant usage on schema desk_private to anon;
create table desk_private.accounts (
  id uuid primary key default gen_random_uuid(),
  meeting integer not null references public.agendas(id) on delete cascade,
  label text not null check(char_length(label) between 1 and 40),
  version uuid not null default gen_random_uuid(),
  invite_hash bytea unique,
  session_hash bytea unique,
  challenge text,
  device text,
  expires timestamptz,
  seen timestamptz,
  unique(meeting,label)
);
alter table desk_private.accounts enable row level security;
revoke all on desk_private.accounts from public,anon,authenticated;

create function desk_private.disconnect(mid integer, account uuid default null)
returns void language sql security invoker set search_path=''
as $$
  update desk_private.accounts set invite_hash=null, session_hash=null, challenge=null, device=null,
    expires=null, seen=null, version=gen_random_uuid()
    where meeting=mid and (account is null or id=account) and expires is not null
$$;
revoke all on function desk_private.disconnect(integer,uuid) from public,anon,authenticated;

-- Closing/switching meetings invalidates sessions permanently, even if later reopened.
create function desk_private.on_close() returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if old.active_meeting_id is not null and (old.active_meeting_id is distinct from new.active_meeting_id
     or (new.vote_data::jsonb->'meetingAdmissionStatus'->>old.active_meeting_id::text) is distinct from 'open') then
    perform desk_private.disconnect(old.active_meeting_id::int);
  end if;
  return new;
end $$;
revoke all on function desk_private.on_close() from public,anon,authenticated;
create trigger vc_close_desks after update of active_meeting_id,vote_data on public.system_settings
for each row execute function desk_private.on_close();

create function votecast_private.desks(p_action text,p_mid integer,p_id uuid,p_version uuid,p_labels jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  a desk_private.accounts%rowtype; cfg jsonb; active_id integer; meetings jsonb; desks jsonb;
  token text; label_input text; item jsonb; selected integer:=p_mid;
begin
  if auth.uid() is null or votecast_private.operator_role() is distinct from 'admin' then
    raise exception '관리자만 임시 계정을 관리할 수 있습니다.' using errcode='42501';
  end if;
  if p_action='list' then
    select vote_data::jsonb,active_meeting_id into strict cfg,active_id from public.system_settings where id=1;
  else
    select vote_data::jsonb,active_meeting_id into strict cfg,active_id from public.system_settings where id=1 for update;
    if not exists(select from public.agendas where id=p_mid and type='folder') then raise exception '총회를 선택하세요.'; end if;
  end if;
  if p_action='create' then
    if jsonb_typeof(p_labels) is distinct from 'array' or jsonb_array_length(p_labels) not between 1 and 20 then
      raise exception '한 번에 1~20개의 계정을 등록하세요.';
    end if;
    for item in select value from jsonb_array_elements(p_labels) loop
      label_input:=btrim(item#>>'{}');
      if jsonb_typeof(item)<>'string' or char_length(label_input) not between 1 and 40 then raise exception '계정 이름은 1~40자입니다.'; end if;
      insert into desk_private.accounts(meeting,label) values(p_mid,label_input);
    end loop;
  elsif p_action='revoke_all' then
    perform desk_private.disconnect(p_mid);
  elsif p_action in ('issue','approve','revoke','delete') then
    select * into a from desk_private.accounts where id=p_id and meeting=p_mid for update;
    if not found or a.version is distinct from p_version then raise exception '계정 상태가 변경되었습니다. 새로고침하세요.'; end if;
    if p_action='issue' then
      if cfg->'meetingAdmissionStatus'->>p_mid::text='closed' then raise exception '접수 마감 상태입니다. 접수를 재개한 뒤 발급하세요.'; end if;
      token:=replace(gen_random_uuid()::text,'-','');
      update desk_private.accounts set version=gen_random_uuid(),invite_hash=sha256(convert_to(token,'UTF8')),
        session_hash=null, challenge=null, device=null, seen=null, expires=clock_timestamp()+interval '5 minutes'
        where id=p_id;
    elsif p_action='approve' then
      if a.challenge is null or a.session_hash is null or a.expires<=clock_timestamp() then raise exception '승인 요청이 만료되었습니다.'; end if;
      update desk_private.accounts set version=gen_random_uuid(),challenge=null,expires=clock_timestamp()+interval '12 hours' where id=p_id;
    elsif p_action='delete' then
      delete from desk_private.accounts where id=p_id;
    else
      perform desk_private.disconnect(p_mid,p_id);
    end if;
  elsif p_action is distinct from 'list' then
    raise exception '지원하지 않는 작업입니다.';
  end if;
  select jsonb_agg(jsonb_build_object('id',id,'title',title,'status',coalesce(cfg->'meetingAdmissionStatus'->>id::text,'idle'))
      order by (id=active_id) desc,order_index desc,id desc) into meetings from public.agendas where type='folder';
  if not exists(select from public.agendas where id=selected and type='folder') then selected:=(meetings->0->>'id')::int; end if;
  select jsonb_agg(jsonb_build_object('id',d.id,'label',d.label,'version',d.version,
    'status',case when d.expires is null then 'ready' when d.expires<=now() then 'expired'
      when d.invite_hash is not null then 'issued' when d.challenge is not null then 'pending'
      when d.seen>now()-interval '30 seconds' then 'online' else 'away' end,
    'challenge',case when d.expires>now() then d.challenge end,'device',d.device,'expires',d.expires)
    order by d.label) into desks from desk_private.accounts d where d.meeting=selected;
  return jsonb_build_object('meetings',coalesce(meetings,'[]'),'mid',selected,'accounts',coalesce(desks,'[]'),'token',token);
exception when unique_violation then raise exception '이 총회에서 이미 사용 중인 계정 이름입니다.';
end $$;
create function public.votecast_desks(p_action text,p_mid integer default null,p_id uuid default null,
  p_version uuid default null,p_labels jsonb default null)
returns jsonb language sql security invoker set search_path=''
as $$ select votecast_private.desks(p_action,p_mid,p_id,p_version,p_labels) $$;
revoke all on function public.votecast_desks(text,integer,uuid,uuid,jsonb),votecast_private.desks(text,integer,uuid,uuid,jsonb) from public,anon;
grant execute on function public.votecast_desks(text,integer,uuid,uuid,jsonb),votecast_private.desks(text,integer,uuid,uuid,jsonb) to authenticated;

-- Only a single-use invite can create a browser session. No table grants or personal logins.
create function desk_private.request(p_action text,p_secret text,p_data jsonb)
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
      'election_method',to_jsonb(g)->'election_method') order by g.order_index,g.id)
      from public.agendas g where votecast_private.meeting_for(g.id)=mid),
    'attendance',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'member_id',r.member_id,
      'meeting_id',mid,'type',r.type,'proxy_name',r.proxy_name,'has_election',r.has_election,'ballot_issued',r.ballot_issued))
      from public.attendance r join votecast_private.roster(mid,cfg) m on m.member_id=r.member_id where r.meeting_id=mid),'[]'),
    'mailElectionVotes',coalesce((select jsonb_agg(jsonb_build_object('member_id',v.member_id,'agenda_id',v.agenda_id))
      from public.mail_election_votes v join votecast_private.roster(mid,cfg) m on m.member_id=v.member_id
      where v.meeting_id=mid and v.choice in ('yes','no','abstain')),'[]'));
end $$;
create function public.votecast_desk_request(p_action text,p_secret text,p_data jsonb default '{}')
returns jsonb language sql security invoker set search_path=''
as $$ select desk_private.request(p_action,p_secret,p_data) $$;
revoke all on function public.votecast_desk_request(text,text,jsonb),desk_private.request(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.votecast_desk_request(text,text,jsonb),desk_private.request(text,text,jsonb) to anon;
notify pgrst,'reload schema';
commit;
