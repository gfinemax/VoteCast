begin;
set local lock_timeout = '5s';

-- Commission members can reopen a decision but cannot publish arbitrary programs.
-- Replace only that decision's live copy, in the transaction that reopens it.
create or replace function votecast_private.show_result_correction() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or votecast_private.operator_role() not in ('admin', 'commission') then
    raise exception '확정 취소 권한이 없습니다.' using errcode = '42501';
  end if;

  update public.system_settings s
     set projector_mode = 'IDLE',
         projector_data = jsonb_build_object(
           'agendaId', old.id, 'presentationPage', 1,
           'program', jsonb_build_object(
             'id', 'correction:' || old.id, 'kind', 'notice', 'agendaId', old.id,
             'meeting', s.projector_data #>> '{program,meeting}',
             'label', '집계 정정 안내', 'title', '투표 집계 정정 안내',
             'body', E'집계에 오류가 있어 투표 결과를 수정하고 있습니다.\n잠시만 기다려 주세요.',
             'sentAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint
           ))
   where s.id = 1 and (
     (s.projector_data #>> '{program,kind}' = 'result'
      and s.projector_data #>> '{program,agendaId}' = old.id::text)
     or (s.projector_data ->> 'program' is null and s.projector_mode = 'RESULT'
         and s.vote_data ->> 'resultAgendaId' = old.id::text)
   );
  return new;
end $$;

revoke execute on function votecast_private.show_result_correction() from public, anon, authenticated;
create or replace trigger vc_show_result_correction
  after update of vote_snapshot on public.agendas
  for each row when (old.vote_snapshot is not null and new.vote_snapshot is null)
  execute function votecast_private.show_result_correction();
commit;
