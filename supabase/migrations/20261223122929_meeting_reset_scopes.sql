-- Extend both the original reset RPC and the committee-aware version.
-- Keep the existing checks, table locks, complete backup and restore in one transaction.
begin;
set local lock_timeout = '5s';

alter table votecast_private.meeting_backups add column reset_scope text;
do $migration$
declare
  fn regprocedure := 'votecast_private.meeting_maintenance(text,integer,text,text,text,uuid)'::regprocedure;
  body text := replace(pg_get_functiondef(fn),chr(13),'');
  edit text[];
begin
  foreach edit slice 1 in array array[
    [$a$restoring boolean := p_action='restore';$a$,
     $a$restoring boolean := p_action='restore';
  clear_paper boolean := p_action in ('reset','restore','reset_votes','reset_paper');
  clear_onsite boolean := p_action in ('reset','restore','reset_votes','reset_onsite');
  clear_attendance boolean := p_action in ('reset','restore');$a$],
    [$a$not in ('preview','reset','restore')$a$,
     $a$not in ('preview','reset','restore','reset_votes','reset_paper','reset_onsite','reset_results','reset_progress')$a$],
    [$a$'status','preview','title',folder$a$,
     $a$'status','preview','scoped',true,'title',folder$a$],
    [$a$'action',b.operation$a$,$a$'action',b.operation,'scope',b.reset_scope$a$],
    [$a$operation,restored_from,structure,summary,payload)$a$,
     $a$operation,restored_from,structure,summary,payload,reset_scope)$a$],
    [$a$auth.uid(),p_action,p_backup,shape,summary,records)$a$,
     $a$auth.uid(),case when restoring then 'restore' else 'reset' end,p_backup,shape,summary,records,p_action)$a$],
    [$a$update public.agendas set vote_snapshot=null$a$,
     $a$if p_action <> 'reset_progress' then
    update public.agendas set vote_snapshot=null$a$],
    [$a$delete from public.written_votes where meeting_id=p_meeting;
  delete from public.mail_election_votes where meeting_id=p_meeting;
  delete from public.attendance where meeting_id=p_meeting;$a$,
     $a$if clear_paper then
    delete from public.written_votes where meeting_id=p_meeting;
    delete from public.mail_election_votes where meeting_id=p_meeting;
  end if;
  if clear_attendance then
    delete from public.attendance where meeting_id=p_meeting;
  end if;$a$],
    [$a$votes_yes=0,votes_no=0,votes_abstain=0,
      written_yes=0,written_no=0,written_abstain=0, onsite_yes=0,onsite_no=0,onsite_abstain=0,$a$,
     $a$onsite_yes=case when clear_onsite then 0 else onsite_yes end,
      onsite_no=case when clear_onsite then 0 else onsite_no end,
      onsite_abstain=case when clear_onsite then 0 else onsite_abstain end,$a$],
    [$a$-- Do not reopen terminal access$a$,
     $a$if not restoring and (clear_paper or clear_onsite) then
    perform votecast_private.refresh_vote_counts(p_meeting,null);
  end if;

  -- Do not reopen terminal access$a$],
    [$a$if exists(select from public.agendas where id::text=v->>'resultAgendaId'$a$,
     $a$else
    v:=v #- array['writtenCountingStatus',mid] #- array['meetingStartedAt',mid];
  end if;
  if exists(select from public.agendas where id::text=v->>'resultAgendaId'$a$]
  ] loop
    if strpos(body,edit[1])=0 then raise exception 'Unexpected meeting maintenance version: %',edit[1]; end if;
    body:=replace(body,edit[1],edit[2]);
  end loop;
  execute body;
end $migration$;

notify pgrst,'reload schema';
commit;
