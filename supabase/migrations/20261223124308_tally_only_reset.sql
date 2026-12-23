-- Use the existing administrator, PIN, preview, lock and full backup protocol.
-- Return before the maintenance path can stop a program, reset a desk or reopen admission.
begin;
set local lock_timeout='5s';

do $migration$
declare
  fn regprocedure := 'votecast_private.meeting_maintenance(text,integer,text,text,text,uuid)'::regprocedure;
  body text := replace(pg_get_functiondef(fn),chr(13),'');
  edit text[];
begin
  if strpos(body,'reset_scope')=0 or strpos(body,'tally_only')>0 then
    raise exception 'Apply meeting_reset_scopes once before tally_only_reset.';
  end if;
  foreach edit slice 1 in array array[
    [$a$restoring boolean := p_action='restore';$a$,
     $a$restoring boolean := p_action='restore';
  tally_only boolean := p_action in ('tally_all','tally_onsite','tally_decisions');
  tally_block text;
  original_settings jsonb;
  sheet_column boolean;$a$],
    [$a$'reset_results','reset_progress')$a$,
     $a$'reset_results','reset_progress','tally_all','tally_onsite','tally_decisions')$a$],
    [$a$case when restoring then '복원 ' else '초기화 ' end$a$,
     $a$case when restoring then '복원 ' when tally_only then '집계 ' else '초기화 ' end$a$],
    [$a$if p_action='preview' then$a$,
     $a$if stop_live and (s.projector_data#>>'{program,kind}'='result'
        or (s.projector_mode='RESULT' and s.projector_data->'program' is null)) then
    tally_block:='이 총회의 결과가 송출 중입니다. 송출 화면을 다른 자료로 전환한 뒤 다시 열어 주세요.';
  elsif records->>'confirmation' is not null
    or (jsonb_typeof(records->'reviews')='array' and records->'reviews'<>'[]'::jsonb) then
    tally_block:='저장된 확인서나 선거 판정이 있어 결과만 초기화할 수 없습니다.';
  end if;
  if p_action='preview' then$a$],
    [$a$'scoped',true$a$,$a$'scoped',true,'tallyOnly',true,'tallyBlock',tally_block$a$],
    [$a$if p_token is distinct from token then$a$,
     $a$if tally_only and tally_block is not null then raise exception '%',tally_block; end if;
  if p_token is distinct from token then$a$],
    [$a$-- Take the target off air$a$,
     $a$if tally_only then
    original_settings:=to_jsonb(s)-'vote_data';
    update public.agendas set vote_snapshot=null
      where type<>'folder' and votecast_private.meeting_for(id)=p_meeting
        and vote_snapshot is not null and coalesce(vote_snapshot->>'result','')<>'WITHDRAWN';
    if p_action='tally_all' then
      delete from public.written_votes where meeting_id=p_meeting;
      delete from public.mail_election_votes where meeting_id=p_meeting;
      delete from public.attendance where meeting_id=p_meeting;
    end if;
    if p_action<>'tally_decisions' then
      select exists(select from pg_attribute where attrelid='public.agendas'::regclass
        and attname='ballot_sheet' and not attisdropped) into sheet_column;
      if sheet_column then
        update public.agendas set ballot_sheet=null
          where type<>'folder' and votecast_private.meeting_for(id)=p_meeting and ballot_sheet is not null;
      end if;
      update public.agendas set onsite_yes=0,onsite_no=0,onsite_abstain=0
        where type<>'folder' and votecast_private.meeting_for(id)=p_meeting
          and (onsite_yes,onsite_no,onsite_abstain) is distinct from (0,0,0);
      perform votecast_private.refresh_vote_counts(p_meeting,null);
    end if;
    if exists(select from public.agendas where id::text=v->>'resultAgendaId' and votecast_private.meeting_for(id)=p_meeting) then
      v:=v-array['resultAgendaId','resultDeclaration','resultVotesYes','resultVotesNo',
        'resultVotesAbstain','resultTotalAttendance','resultIsPassed'];
    end if;
    if votecast_private.meeting_for(s.current_agenda_id)=p_meeting then
      if p_action='tally_all' then v:=v-array['directAttendance','proxyAttendance','writtenAttendance']; end if;
      if p_action<>'tally_decisions' then v:=v-array['votesYes','votesNo','votesAbstain']; end if;
    end if;
    revision:=greatest(coalesce((v->>'__syncVersion')::bigint,0)+1,
      floor(extract(epoch from clock_timestamp())*1000)::bigint);
    v:=v || jsonb_build_object('__syncVersion',revision,
      'meetingDataVersions',coalesce(v->'meetingDataVersions','{}') || jsonb_build_object(mid,backup_id));
    update public.system_settings set vote_data=v where id=1;
    if not exists(select from public.system_settings x where id=1 and
       (to_jsonb(x)-'vote_data')=original_settings and x.vote_data::jsonb=v) then
      raise exception '진행 또는 송출 정보가 변경되어 작업을 취소했습니다.';
    end if;
    return jsonb_build_object('status','saved','backup',backup_id);
  end if;
  -- Take the target off air$a$]
  ] loop
    if strpos(body,edit[1])=0 then raise exception 'Unexpected meeting maintenance version: %',edit[1]; end if;
    body:=replace(body,edit[1],edit[2]);
  end loop;
  execute body;
end $migration$;
notify pgrst,'reload schema';
commit;
