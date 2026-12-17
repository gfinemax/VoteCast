-- Keep the backup and the operation that produced it in the same transaction.
begin;
set local lock_timeout = '5s';

alter table public.agendas add column if not exists is_withdrawn boolean default false,
  add column if not exists withdrawal_reason text;

create table votecast_private.meeting_backups (
  id uuid primary key default gen_random_uuid(),
  meeting_id bigint not null,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  transaction_id xid8 not null default pg_current_xact_id(),
  operation text not null check (operation in ('reset','restore')),
  restored_from uuid,
  structure text not null,
  summary jsonb not null,
  payload jsonb not null
);
create index meeting_backup_history on votecast_private.meeting_backups(meeting_id, created_at desc);
alter table votecast_private.meeting_backups enable row level security;
revoke all on votecast_private.meeting_backups from public, anon, authenticated;

-- A replaced seal may still be needed for a backed-up certificate.
create or replace function votecast_private.prune_seals(v jsonb) returns void
language sql security invoker set search_path = ''
as $$
  delete from votecast_private.certificate_seals s
  where not s.is_default and s.id::text is distinct from v#>>'{tallyConfirmation,sealId}'
    and not exists(select from jsonb_each(coalesce(nullif(v->'tallyConfirmations','null'::jsonb),'{}')) c
      where c.value->>'sealId'=s.id::text)
    and not exists(select from votecast_private.meeting_backups b
      where b.payload#>>'{confirmation,sealId}'=s.id::text)
$$;

-- Read only operating records. Folder metadata, candidate settings, files,
-- members, presentation cues and all unrelated meeting data stay in place.
create function votecast_private.meeting_records(mid integer, v jsonb)
returns jsonb language sql stable security invoker set search_path=''
as $$
  select jsonb_build_object(
    'attendance', coalesce((select jsonb_agg(r order by r.id) from public.attendance r where meeting_id=mid),'[]'),
    'written', coalesce((select jsonb_agg(r order by r.id) from public.written_votes r where meeting_id=mid),'[]'),
    'mail', coalesce((select jsonb_agg(r order by r.id) from public.mail_election_votes r where meeting_id=mid),'[]'),
    'agendas', coalesce((select jsonb_agg(r order by r.id) from (
      select id, votes_yes,votes_no,votes_abstain, written_yes,written_no,written_abstain,
        onsite_yes,onsite_no,onsite_abstain, vote_snapshot,declaration,is_withdrawn,withdrawal_reason
      from public.agendas where type<>'folder' and votecast_private.meeting_for(id)=mid
    ) r),'[]'),
    'confirmation', coalesce(nullif(v->'tallyConfirmations'->mid::text,'null'),
      case when v#>>'{tallyConfirmation,meetingId}'=mid::text then v->'tallyConfirmation' end),
    'reviews', v->'electionReviews'->mid::text,
    'status', coalesce(v->'meetingAdmissionStatus'->>mid::text,'idle'),
    'counting', v->'writtenCountingStatus'->mid::text,
    'started', v->'meetingStartedAt'->mid::text
  )
$$;
revoke all on function votecast_private.meeting_records(integer,jsonb) from public,anon,authenticated;

-- A frozen result describes attendance at confirmation. Later check-ins can
-- make it different from a fresh decision made with the same final roster.
-- Only an exact copy from a backup selected in THIS transaction qualifies.
-- Ordinary API edits always run the original decision checks.
create function votecast_private.archived_vote_matches(candidate public.agendas)
returns boolean language plpgsql stable security invoker set search_path=''
as $$
begin
  if current_user in ('anon','authenticated') then return false; end if;
  return exists (
    select from votecast_private.meeting_backups op
    join votecast_private.meeting_backups b on b.id=op.restored_from and b.meeting_id=op.meeting_id
    cross join lateral jsonb_array_elements(b.payload->'agendas') item
    where op.transaction_id=pg_current_xact_id_if_assigned() and op.operation='restore'
      and op.created_by=auth.uid() and b.meeting_id=votecast_private.meeting_for(candidate.id)
      and item->>'id'=candidate.id::text and to_jsonb(candidate) @> item
      and to_jsonb(candidate)->'vote_snapshot'=item->'vote_snapshot'
  );
end $$;
revoke all on function votecast_private.archived_vote_matches(public.agendas) from public,anon;
grant execute on function votecast_private.archived_vote_matches(public.agendas) to authenticated;
create or replace trigger vc_guard_decision before update on public.agendas for each row
  when (new.vote_revision is distinct from old.vote_revision+1 or not votecast_private.archived_vote_matches(new))
  execute function votecast_private.guard_decision();

create function votecast_private.meeting_maintenance(
  p_action text, p_meeting integer, p_token text, p_pin text, p_confirmation text, p_backup uuid
) returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' set lock_timeout='5s'
as $$
declare
  secret votecast_private.deletion_pin%rowtype;
  s public.system_settings%rowtype;
  saved votecast_private.meeting_backups%rowtype;
  mid text := p_meeting::text;
  folder text;
  v jsonb;
  records jsonb;
  summary jsonb;
  shape text;
  token text;
  backup_id uuid;
  live_id text;
  stop_live boolean;
  revision bigint;
  restoring boolean := p_action='restore';
begin
  if auth.uid() is null or votecast_private.operator_role()<>'admin' then
    raise exception '관리자 권한이 필요합니다.' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('preview','reset','restore')
    or (restoring is distinct from (p_backup is not null)) then
    raise exception '작업과 백업을 다시 선택하세요.';
  end if;

  if p_action <> 'preview' then
    if p_confirmation is distinct from (case when restoring then '복원 ' else '초기화 ' end || mid) then
      raise exception '확인 문구가 일치하지 않습니다.';
    end if;
    -- Share the deletion PIN, its attempt counter and its lock with the existing dialog.
    select * into strict secret from votecast_private.deletion_pin where singleton for update;
    if secret.locked_until > clock_timestamp() then return '{"status":"locked"}'; end if;
    if secret.pin_hash is null then return '{"status":"unset"}'; end if;
    if p_pin is null or p_pin !~ '^[0-9]{4}$' then return '{"status":"invalid"}'; end if;
    if extensions.crypt(p_pin,secret.pin_hash) is distinct from secret.pin_hash then
      update votecast_private.deletion_pin set failures=(failures+1)%5,
        locked_until=case when failures>=4 then clock_timestamp()+interval '5 minutes' end where singleton;
      return jsonb_build_object('status',case when secret.failures>=4 then 'locked' else 'incorrect' end);
    end if;
    update votecast_private.deletion_pin set failures=0,locked_until=null where singleton;

    -- Admission and written counting lock settings first. Freeze folder boundaries
    -- and the eligible roster while checking the preview and saving the backup.
    perform 1 from public.system_settings where id=1 for update;
    lock table public.agendas in share row exclusive mode;
    lock table public.members in share mode;
  end if;
  select * into strict s from public.system_settings where id=1;
  v:=coalesce(s.vote_data::jsonb,'{}');
  select title into folder from public.agendas where id=p_meeting and type='folder';
  if not found or votecast_private.meeting_for(p_meeting) is distinct from p_meeting then
    raise exception '총회 폴더를 다시 선택하세요.';
  end if;

  select md5(jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(a.id,a.title,a.type,a.quorum_rules,to_jsonb(a)->'election_method',
       to_jsonb(a)->'meeting_date') order by a.id)
      from public.agendas a where votecast_private.meeting_for(a.id)=p_meeting),
    (select jsonb_agg(jsonb_build_array(r.member_id,m.name,to_jsonb(m)->'unit') order by r.member_id)
       from votecast_private.roster(p_meeting,v) r join public.members m on m.id=r.member_id),
    v->'electionPositions'->mid
  )::text) into shape;
  records:=votecast_private.meeting_records(p_meeting,v);
  live_id:=coalesce(s.projector_data#>>'{program,agendaId}',
    case when s.projector_mode='RESULT' then v->>'resultAgendaId' end,
    s.projector_data->>'agendaId', s.current_agenda_id::text);
  stop_live:=exists(select from public.agendas where id::text=live_id and votecast_private.meeting_for(id)=p_meeting);
  token:=md5(jsonb_build_array(shape,records,v->'meetingDataVersions'->mid,
    s.active_meeting_id=p_meeting,live_id,case when stop_live then s.projector_data end)::text);
  summary:=jsonb_build_object(
    'attendance',jsonb_array_length(records->'attendance'),
    'agendas',jsonb_array_length(records->'agendas'),
    'written',jsonb_array_length(records->'written'),
    'mail',jsonb_array_length(records->'mail'),
    'confirmed',(select count(*) from jsonb_array_elements(records->'agendas') a where a->>'vote_snapshot' is not null),
    'onsite',(select coalesce(sum(a.onsite_yes+a.onsite_no+a.onsite_abstain),0)
      from jsonb_to_recordset(records->'agendas') a(onsite_yes int,onsite_no int,onsite_abstain int)),
    'certificate',records->>'confirmation' is not null
  );
  if p_action='preview' then
    return jsonb_build_object('status','preview','title',folder,'token',token,'summary',summary,
      'pin',votecast_private.agenda_deletion('status',null,null,null,null,null),
      'backups',coalesce((select jsonb_agg(jsonb_build_object(
        'id',b.id,'date',b.created_at,'action',b.operation,'summary',b.summary,'compatible',b.structure=shape
      ) order by b.created_at desc) from votecast_private.meeting_backups b where b.meeting_id=p_meeting),'[]'));
  end if;
  if p_token is distinct from token then return '{"status":"stale"}'; end if;

  if restoring then
    select * into saved from votecast_private.meeting_backups where id=p_backup and meeting_id=p_meeting;
    if not found or saved.structure<>shape then raise exception '백업의 총회, 명부 또는 안건 구성이 현재와 다릅니다.'; end if;
  end if;
  insert into votecast_private.meeting_backups(meeting_id,created_by,operation,restored_from,structure,summary,payload)
    values(p_meeting,auth.uid(),p_action,p_backup,shape,summary,records) returning id into backup_id;

  -- Take the target off air before reopening so correction triggers never
  -- publish an archived result, even transiently.
  if stop_live then
    update public.system_settings set projector_mode='IDLE',projector_data='{}' where id=1;
  end if;
  -- Reopen first. The decision guard rejects edits to locked counts.
  update public.agendas set vote_snapshot=null
    where vote_snapshot is not null and type<>'folder' and votecast_private.meeting_for(id)=p_meeting;
  delete from public.written_votes where meeting_id=p_meeting;
  delete from public.mail_election_votes where meeting_id=p_meeting;
  delete from public.attendance where meeting_id=p_meeting;

  if restoring then
    insert into public.attendance overriding system value
      select * from jsonb_populate_recordset(null::public.attendance,saved.payload->'attendance');
    insert into public.written_votes overriding system value
      select * from jsonb_populate_recordset(null::public.written_votes,saved.payload->'written');
    insert into public.mail_election_votes overriding system value
      select * from jsonb_populate_recordset(null::public.mail_election_votes,saved.payload->'mail');
    update public.agendas a set vote_revision=a.vote_revision+1,
      votes_yes=r.votes_yes,votes_no=r.votes_no,votes_abstain=r.votes_abstain,
      written_yes=r.written_yes,written_no=r.written_no,written_abstain=r.written_abstain,
      onsite_yes=r.onsite_yes,onsite_no=r.onsite_no,onsite_abstain=r.onsite_abstain,
      vote_snapshot=r.vote_snapshot,declaration=r.declaration,
      is_withdrawn=r.is_withdrawn,withdrawal_reason=r.withdrawal_reason
    from jsonb_populate_recordset(null::public.agendas,saved.payload->'agendas') r
    where a.id=r.id and votecast_private.meeting_for(a.id)=p_meeting;
  else
    update public.agendas set votes_yes=0,votes_no=0,votes_abstain=0,
      written_yes=0,written_no=0,written_abstain=0, onsite_yes=0,onsite_no=0,onsite_abstain=0,
      declaration=null,is_withdrawn=false,withdrawal_reason=null
    where type<>'folder' and votecast_private.meeting_for(id)=p_meeting;
  end if;

  -- Do not reopen terminal access or publish old results during a restore.
  v:=v #- array['meetingStartedAt',mid] #- array['writtenCountingStatus',mid]
       #- array['tallyConfirmations',mid] #- array['electionReviews',mid];
  if v#>>'{tallyConfirmation,meetingId}'=mid then v:=v-'tallyConfirmation'; end if;
  if restoring then
    if saved.payload->>'confirmation' is not null then
      v:=v || jsonb_build_object('tallyConfirmations',coalesce(v->'tallyConfirmations','{}')
         || jsonb_build_object(mid,saved.payload->'confirmation'));
    end if;
    if saved.payload->>'reviews' is not null then
      v:=v || jsonb_build_object('electionReviews',coalesce(v->'electionReviews','{}')
         || jsonb_build_object(mid,saved.payload->'reviews'));
    end if;
  end if;
  if exists(select from public.agendas where id::text=v->>'resultAgendaId' and votecast_private.meeting_for(id)=p_meeting) then
    v:=v-array['resultAgendaId','resultDeclaration','resultVotesYes','resultVotesNo',
      'resultVotesAbstain','resultTotalAttendance','resultIsPassed'];
  end if;
  if votecast_private.meeting_for(s.current_agenda_id)=p_meeting then
    v:=v-array['customDeclaration','directAttendance','proxyAttendance','writtenAttendance',
      'votesYes','votesNo','votesAbstain'];
  end if;
  revision:=greatest(coalesce((v->>'__syncVersion')::bigint,0)+1,
    floor(extract(epoch from clock_timestamp())*1000)::bigint);
  v:=v || jsonb_build_object('__syncVersion',revision,
    'meetingDataVersions',coalesce(v->'meetingDataVersions','{}') || jsonb_build_object(mid,backup_id),
    'meetingAdmissionStatus',coalesce(v->'meetingAdmissionStatus','{}') ||
      jsonb_build_object(mid,case when restoring then 'closed' else 'idle' end));
  update public.system_settings set vote_data=v,
    active_meeting_id=case when active_meeting_id=p_meeting then null else active_meeting_id end
    where id=1;
  perform desk_private.disconnect(p_meeting);
  return jsonb_build_object('status','saved','backup',backup_id);
end $$;

create function public.votecast_meeting_maintenance(
  p_action text, p_meeting integer, p_token text default null, p_pin text default null,
  p_confirmation text default null, p_backup uuid default null
) returns jsonb language sql security invoker set search_path=''
as $$ select votecast_private.meeting_maintenance(p_action,p_meeting,p_token,p_pin,p_confirmation,p_backup) $$;

revoke all on function votecast_private.meeting_maintenance(text,integer,text,text,text,uuid),
  public.votecast_meeting_maintenance(text,integer,text,text,text,uuid) from public,anon;
grant execute on function votecast_private.meeting_maintenance(text,integer,text,text,text,uuid),
  public.votecast_meeting_maintenance(text,integer,text,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
