-- Preserve existing published programs and decisions. Apply after meeting_reset_restore.
begin;
set local lock_timeout = '5s';

alter table public.agendas
  add column secret_ballot boolean not null default false,
  add column ballot_sheet jsonb,
  add column correction_reason text,
  add column decision_number integer not null default 0;
update public.agendas set decision_number=1 where vote_snapshot is not null;

alter table public.written_votes drop constraint if exists written_votes_choice_check;
alter table public.written_votes add constraint written_votes_choice_check
  check (choice in ('yes','no','abstain','invalid','hold'));

-- Patch only known fragments of the installed functions, preserving their grants,
-- admission locks, QR session checks and the existing restoration path.
create function pg_temp.vc_extend(fn regprocedure, changes text[][])
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(fn),chr(13),''); pair text[];
begin
  foreach pair slice 1 in array changes loop
    if strpos(definition,pair[1])=0 then raise exception 'Unexpected VoteCast version in %: %',fn,pair[1]; end if;
    definition:=replace(definition,pair[1],pair[2]);
  end loop;
  execute definition;
end $$;

select pg_temp.vc_extend('votecast_private.count_written(integer,jsonb,jsonb,bigint)',array[
  [$a$'yes','no','abstain','clear'$a$, $a$'yes','no','abstain','invalid','hold','clear'$a$],
  ['and a.vote_snapshot is null order by','and not a.secret_ballot and a.vote_snapshot is null order by']
]);
select pg_temp.vc_extend('votecast_private.refresh_vote_counts(integer,bigint[])',array[
  [$a$f.choice = 'abstain'$a$, $a$f.choice in ('abstain','invalid')$a$]
]);

-- Secret voting counts participation, never a member's choice. All anonymous
-- ballots are shuffled and entered together in the previously onsite bucket.
select pg_temp.vc_extend('votecast_private.totals(bigint)',array[
  ['as election, f.id as mid','as election, a.secret_ballot, f.id as mid'],
  [$a$choice in ('yes','no','abstain')$a$,$a$choice in ('yes','no','abstain','invalid')$a$],
  [$a$choice='abstain'$a$,$a$choice in ('abstain','invalid')$a$],
  ['when election then actual','when election and not secret_ballot then actual'],
  ['else proxy+expected end','when election then expected else proxy+expected end'],
  ['expected=actual and unexpected=0','(case when secret_ballot then actual=0 else expected=actual end) and unexpected=0'],
  ['direct + (case when election then 0 else proxy end)','direct + (case when election then 0 else proxy end) + (case when secret_ballot then expected else 0 end)']
]);
select pg_temp.vc_extend('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)',array[
  [$a$select count(*) into wanted from public.agendas a where a.type='election'$a$,
   $a$perform 1 from public.agendas a where a.type='election' and votecast_private.meeting_for(a.id)=mid order by id for update;
        select count(*) filter(where not a.secret_ballot) into wanted from public.agendas a where a.type='election'$a$],
  ['if wanted=0 then', $a$if wanted=0 and not exists(select from public.agendas a where a.type='election' and a.secret_ballot and votecast_private.meeting_for(a.id)=mid) then$a$],
  ['a.id=b.agenda_id and a.type','a.id=b.agenda_id and not a.secret_ballot and a.type']
]);
select pg_temp.vc_extend('desk_private.request(text,text,jsonb)',array[
  [$a$'quorum_rules',g.quorum_rules$a$,$a$'secret_ballot',g.secret_ballot,'quorum_rules',g.quorum_rules$a$]
]);
select pg_temp.vc_extend('votecast_private.guard_decision()',array[
  [$a$'onsite_abstain','declaration'$a$,$a$'onsite_abstain','declaration','correction_reason','ballot_sheet'$a$],
  [$a$or not (stats->>'complete')::boolean$a$,
   $a$or (outcome not in ('WITHDRAWN','ADJOURNED') and not (stats->>'complete')::boolean)
      or (outcome='ADJOURNED' and quorum)$a$]
]);
-- An administrator working at the committee desk hands corrections back to broadcast control.
select pg_temp.vc_extend('votecast_private.publish_corrected_result()',array[
  [$a$if auth.uid() is null$a$, $a$if new.vote_snapshot->>'committeeMode'='true' or auth.uid() is null$a$]
]);

create function votecast_private.reject_secret_choice() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (select secret_ballot from public.agendas where id=new.agenda_id for share) then
    raise exception '비밀 안건은 개인별 선택을 저장할 수 없습니다.';
  end if;
  return new;
end $$;
revoke all on function votecast_private.reject_secret_choice() from public,anon,authenticated;
create trigger vc_secret_written before insert or update on public.written_votes
  for each row execute function votecast_private.reject_secret_choice();
create trigger vc_secret_mail before insert or update on public.mail_election_votes
  for each row execute function votecast_private.reject_secret_choice();

create table votecast_private.decision_log(
  event_id bigint generated always as identity primary key,
  meeting_id bigint not null, agenda_id bigint not null, actor uuid,
  recorded_at timestamptz not null default clock_timestamp(),
  reason text, previous_result jsonb, next_result jsonb
);
revoke all on votecast_private.decision_log from public,anon,authenticated;

-- Run after vc_guard_decision. No client can assign the sequence number.
create function votecast_private.validate_sheet() returns trigger
language plpgsql security invoker set search_path='' as $$
declare sheet jsonb:=new.ballot_sheet; mid bigint:=votecast_private.meeting_for(old.id);
begin
  if new.secret_ballot is distinct from old.secret_ballot then
    if new.type='folder' or old.vote_snapshot is not null or new.vote_snapshot is not null
      or old.decision_number>0 or old.ballot_sheet is not null
      or old.onsite_yes+old.onsite_no+old.onsite_abstain<>0
      or exists(select from public.written_votes where agenda_id=old.id)
      or exists(select from public.mail_election_votes where agenda_id=old.id)
      or exists(select from public.attendance where meeting_id=mid) then
      raise exception '투표 방식은 접수와 개표 전만 변경할 수 있습니다.';
    end if;
  end if;
  if current_user <> 'authenticated' then return new; end if;
  if new.decision_number<>old.decision_number then raise exception '확정 차수를 직접 변경할 수 없습니다.'; end if;
  if old.vote_snapshot is not null and new.ballot_sheet is distinct from old.ballot_sheet then
    raise exception '확정된 검산 기록입니다.';
  end if;
  if new.correction_reason is distinct from old.correction_reason and
    (old.vote_snapshot is null or new.vote_snapshot is not null) then raise exception '확정 취소 시 사유를 남기세요.'; end if;
  if old.vote_snapshot is not null and new.vote_snapshot is null and
    nullif(trim(new.correction_reason),'') is null then raise exception '정정 사유가 필요합니다.'; end if;
  if sheet is not null and (new.type='folder' or jsonb_typeof(sheet)<>'object'
      or not (sheet ?& array['issued','returned','invalid']) or sheet-array['issued','returned','invalid'] <> '{}'
      or exists(select from jsonb_each(sheet) where jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,8}$')
      or (sheet->>'invalid')::int>new.onsite_abstain or (sheet->>'returned')::int>(sheet->>'issued')::int) then
    raise exception '교부·회수·무효 수량을 확인하세요.';
  end if;
  if new.vote_snapshot is not null and old.vote_snapshot is null then
    if new.secret_ballot<>old.secret_ballot or nullif(trim(new.vote_snapshot->>'declaration'),'') is null then
      raise exception '투표 방식과 선포문을 확인하세요.';
    end if;
    if new.vote_snapshot->>'result' not in ('ADJOURNED','WITHDRAWN') and
      (sheet is null or (sheet->>'issued')::int<>(sheet->>'returned')::int
       or (sheet->>'returned')::int<>new.onsite_yes+new.onsite_no+new.onsite_abstain) then
      raise exception '교부·회수·개표 합계가 일치하지 않습니다.';
    end if;
    new.decision_number:=old.decision_number+1;
    new.vote_snapshot:=new.vote_snapshot::jsonb || jsonb_build_object('timestamp',clock_timestamp(),
      'number',new.decision_number,'sheet',sheet,'secret',new.secret_ballot,'title',new.title,
      'correctionReason',new.correction_reason);
  end if;
  return new;
end $$;
revoke all on function votecast_private.validate_sheet() from public,anon,authenticated;
create trigger vc_validate_sheet before update on public.agendas for each row execute function votecast_private.validate_sheet();

create function votecast_private.log_decision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into votecast_private.decision_log(meeting_id,agenda_id,actor,reason,previous_result,next_result)
    values(votecast_private.meeting_for(new.id),new.id,auth.uid(),new.correction_reason,
      old.vote_snapshot,new.vote_snapshot);
  return null;
end $$;
revoke all on function votecast_private.log_decision() from public,anon,authenticated;
create trigger vc_log_decision after update of vote_snapshot on public.agendas
  for each row when (old.vote_snapshot::jsonb is distinct from new.vote_snapshot::jsonb)
  execute function votecast_private.log_decision();

-- Include new operating records in meeting backups; never restore named ballots
-- across a change in secrecy settings.
select pg_temp.vc_extend('votecast_private.meeting_records(integer,jsonb)',array[
 ['onsite_abstain, vote_snapshot','onsite_abstain, ballot_sheet, correction_reason, decision_number, vote_snapshot'],
 [$a$'reviews', v->'electionReviews'$a$,$a$'opening', v->'openingReports'->mid::text, 'reviews', v->'electionReviews'$a$]
]);
select pg_temp.vc_extend('votecast_private.meeting_maintenance(text,integer,text,text,text,uuid)',array[
 [$a$to_jsonb(a)->'meeting_date')$a$, $a$to_jsonb(a)->'meeting_date') || case when a.secret_ballot then '[true]'::jsonb else '[]'::jsonb end$a$],
 ['vote_snapshot=r.vote_snapshot,','ballot_sheet=r.ballot_sheet,correction_reason=r.correction_reason,decision_number=coalesce(r.decision_number,case when r.vote_snapshot is null then 0 else 1 end),vote_snapshot=r.vote_snapshot,'],
 ['declaration=null,is_withdrawn=false','ballot_sheet=null,correction_reason=null,decision_number=0,declaration=null,is_withdrawn=false'],
 [$a$v:=v #- array['meetingStartedAt',mid]$a$, $a$v:=v #- array['openingReports',mid] #- array['meetingStartedAt',mid]$a$],
 [$a$if saved.payload->>'confirmation' is not null then$a$, $a$if saved.payload->>'opening' is not null then
      v:=v || jsonb_build_object('openingReports',coalesce(v->'openingReports','{}') || jsonb_build_object(mid,saved.payload->'opening'));
    end if;
    if saved.payload->>'confirmation' is not null then$a$]
]);

-- A commission may issue a paper-signature copy through the RPC below only.
-- Keep all seal image reads, assignment and other settings writes admin-only.
select pg_temp.vc_extend('votecast_private.guard_seal_references()',array[
  [$a$votecast_private.operator_role() <> 'admin' then$a$,
   $a$(votecast_private.operator_role() <> 'admin' and not (
         votecast_private.operator_role()='commission' and
         current_setting('votecast.paper_certificate',true) is not distinct from md5((v->'tallyConfirmations')::text)
         and v->'tallyConfirmation' is not distinct from prior->'tallyConfirmation'
       )) then$a$]
]);

-- Only the two document slots of the selected meeting can be written. Never
-- grant the commission UPDATE on settings or access to a seal image.
create function public.votecast_committee_document(p_mid integer, p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v jsonb; doc jsonb; stats jsonb; entry jsonb; item record; saved jsonb; key_name text;
  results jsonb:='[]'; mid text:=p_mid::text; revision bigint; heading text;
begin
  if auth.uid() is null or coalesce(votecast_private.operator_role(),'') not in ('admin','commission') then
    raise exception '선관위 또는 관리자만 사용할 수 있습니다.' using errcode='42501';
  end if;
  if p_action='history' then
    return coalesce((select jsonb_agg(to_jsonb(l) order by event_id desc)
      from votecast_private.decision_log l where meeting_id=p_mid),'[]');
  end if;
  select vote_data::jsonb into strict v from public.system_settings where id=1 for update;
  select title into strict heading from public.agendas where id=p_mid and type='folder' for share;
  if p_data->>'version' is distinct from v->'meetingDataVersions'->>mid then raise exception '총회가 변경되었습니다.'; end if;
  if p_action='opening' then
    key_name:='openingReports';
    stats:=votecast_private.totals(p_mid);
    if p_data->'counts' is distinct from jsonb_build_array(stats->'totalMembers',stats->'direct',stats->'proxy',stats->'fixedAttendanceCount')
       or coalesce(p_data->'rule','null') is distinct from stats->'quorumRule' then
      raise exception '출석 또는 성원 기준이 바뀌었습니다. 다시 확인하세요.';
    end if;
    doc:=jsonb_build_object('title',heading,'stats',stats,'confirmedAt',clock_timestamp());
  elsif p_action='certificate' then
    key_name:='tallyConfirmations';
    if coalesce(v->'electionReviews'->mid,'[]') is distinct from p_data->'reviews' then
      raise exception '선거 판정이 변경되었습니다. 다시 확인하세요.';
    end if;
    saved:=v->'openingReports'->mid;
    if saved is null or p_data->>'opening' is distinct from saved->>'confirmedAt' then raise exception '성원 보고 기록을 확인하세요.'; end if;
    for item in select * from public.agendas where type<>'folder' and votecast_private.meeting_for(id)=p_mid
      order by order_index,id for share loop
      entry:=p_data->'results'->(item.id::text);
      if item.vote_snapshot is null or entry is null or item.vote_snapshot::jsonb is distinct from entry->'snapshot' then
        raise exception '미확정 또는 변경된 안건이 있습니다.';
      end if;
      if item.vote_snapshot->>'result'='PENDING' and not exists(
          select from jsonb_array_elements(v->'electionReviews'->mid) r
          where r->'decisions'->>item.id::text in ('당선','미선출','결선 대상')
          and strpos(r->>'fingerprint',item.vote_snapshot->>'timestamp')>0
      ) then raise exception '최신 선거 판정이 필요합니다.'; end if;
      results:=results || jsonb_build_object('id',item.id,'type',item.type,'title',item.title,'isElection',item.type='election',
        'attendanceCount',item.vote_snapshot#>'{stats,total}','final',item.vote_snapshot->'votes',
        'result',case when item.vote_snapshot->>'result'='PENDING' then (
          select r->'decisions'->>item.id::text from jsonb_array_elements(v->'electionReviews'->mid) r
          where r->'decisions' ? item.id::text and strpos(r->>'fingerprint',item.vote_snapshot->>'timestamp')>0 limit 1
        ) else item.vote_snapshot->>'resultLabel' end,'resultReason',item.vote_snapshot->>'resultReason',
        'thresholdLabel',entry->>'thresholdLabel','isWithdrawn',item.vote_snapshot->>'result'='WITHDRAWN',
        'snapshot',item.vote_snapshot);
    end loop;
    if results='[]' or jsonb_typeof(p_data->'committeeMembers') is distinct from 'array'
      or nullif(trim(p_data#>>'{committeeMembers,0,name}'),'') is null then raise exception '안건과 위원장을 확인하세요.'; end if;
    stats:=saved->'stats';
    doc:=jsonb_build_object('meetingId',p_mid,'sourceType','matrix','meetingDetails',jsonb_build_object(
      'title',heading,'location',p_data->>'location','heldAt',p_data->>'heldAt','certificateDate',to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD')),
      'committeeMembers',p_data->'committeeMembers','confirmedAt',clock_timestamp(),'certificateDate',clock_timestamp(),
      'opening',saved,'finalResults',results,'activeMemberCount',stats->'totalMembers',
      'electionReviews',coalesce(v->'electionReviews'->mid,'[]'),
      'meetingStats',stats || jsonb_build_object('written',stats->'fixedAttendanceCount',
        'election',(select count(*) from public.attendance where meeting_id=p_mid and has_election)),
      'electionMailCount',(select count(*) from public.attendance where meeting_id=p_mid and has_election and type is distinct from 'direct'),
      'sealId',null);
  else raise exception '지원하지 않는 문서입니다.';
  end if;
  if p_data->>'previous' is distinct from v#>>array[key_name,mid,'confirmedAt'] then
    raise exception '다른 단말에서 문서를 변경했습니다. 다시 확인하세요.';
  end if;
  revision:=greatest(coalesce((v->>'__syncVersion')::bigint,0)+1,floor(extract(epoch from clock_timestamp())*1000)::bigint);
  doc:=doc || jsonb_build_object('documentNumber',revision);
  v:=v || jsonb_build_object('__syncVersion',revision,key_name,coalesce(v->key_name,'{}') || jsonb_build_object(mid,doc));
  if p_action='certificate' then
    perform set_config('votecast.paper_certificate',md5((v->'tallyConfirmations')::text),true);
  end if;
  update public.system_settings set vote_data=v where id=1;
  perform set_config('votecast.paper_certificate','',true);
  return doc;
end $$;
revoke all on function public.votecast_committee_document(integer,text,jsonb) from public,anon;
grant execute on function public.votecast_committee_document(integer,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
