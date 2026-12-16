begin;
set local lock_timeout = '5s';

-- Only an administrator can resume the exact result that was interrupted.
-- Let vc_guard_program validate the new revision and every published field.
create or replace function votecast_private.publish_corrected_result() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if auth.uid() is null or votecast_private.operator_role() <> 'admin' then
    return new;
  end if;

  update public.system_settings s
     set projector_mode = 'RESULT',
         projector_data = jsonb_build_object(
           'agendaId', new.id, 'presentationPage', 1,
           'program', jsonb_build_object(
             'id', m.id || ':' || new.id || ':result', 'kind', 'result',
             'agendaId', new.id, 'meeting', m.title, 'title', new.title,
             'label', '투표 결과', 'revision', new.vote_revision,
             'body', new.vote_snapshot->>'declaration',
             'total', new.vote_snapshot #> '{stats,total}',
             'yes', new.vote_snapshot #> '{votes,yes}',
             'no', new.vote_snapshot #> '{votes,no}',
             'abstain', new.vote_snapshot #> '{votes,abstain}',
             'sentAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint
           ))
    from public.agendas m
   where m.id = votecast_private.meeting_for(new.id)
     and s.id = 1 and s.projector_mode = 'IDLE'
     and s.projector_data #>> '{program,kind}' = 'notice'
     and s.projector_data #>> '{program,id}' = 'correction:' || new.id
     and s.projector_data #>> '{program,agendaId}' = new.id::text;
  return new;
end $$;

revoke execute on function votecast_private.publish_corrected_result() from public, anon, authenticated;
create or replace trigger vc_publish_corrected_result
  after update of vote_snapshot on public.agendas
  for each row when (old.vote_snapshot is null and new.vote_snapshot is not null)
  execute function votecast_private.publish_corrected_result();
commit;
