-- Apply after protect_votecast. Reuse the existing projector JSON and public RPC.
begin;
set local lock_timeout = '5s';

do $prerequisites$
begin
  if to_regprocedure('votecast_private.totals(bigint)') is null
     or to_regprocedure('public.votecast_projector()') is null
     or not exists (select from information_schema.columns
                    where table_schema='public' and table_name='system_settings' and column_name='projector_data') then
    raise exception '배포 가이드 2절의 기본 권한 SQL과 system_settings.projector_data 열을 먼저 확인하세요.';
  end if;
end $prerequisites$;

-- Check the exact confirmed version inside the same transaction that takes it live.
create or replace function votecast_private.guard_program() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare p jsonb := new.projector_data::jsonb->'program'; a record; snap jsonb;
begin
  if p->>'kind' = 'result' and p is distinct from (old.projector_data::jsonb->'program') then
    select title, vote_revision, vote_snapshot::jsonb as snapshot into a
      from public.agendas where id=(p->>'agendaId')::bigint and type <> 'folder' for share;
    snap:=a.snapshot;
    if snap is null or snap->'votes' is null or nullif(snap->>'declaration','') is null
       or snap#>>'{stats,total}' is null
       or a.vote_revision is distinct from (p->>'revision')::bigint
       or a.title is distinct from p->>'title'
       or snap->>'declaration' is distinct from p->>'body'
       or snap#>'{stats,total}' is distinct from p->'total'
       or snap#>'{votes,yes}' is distinct from p->'yes'
       or snap#>'{votes,no}' is distinct from p->'no'
       or snap#>'{votes,abstain}' is distinct from p->'abstain' then
      raise exception '확정 결과가 변경되었습니다. 안건을 다시 확인하세요.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function votecast_private.guard_program() from public,anon,authenticated;
drop trigger if exists vc_guard_program on public.system_settings;
create trigger vc_guard_program before update of projector_data on public.system_settings
  for each row execute function votecast_private.guard_program();

create or replace function votecast_private.projector() returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare s record; stats jsonb; items jsonb; published jsonb; program jsonb; audience jsonb;
        stats_id bigint;
begin
  if auth.uid() is null or votecast_private.operator_role() not in ('admin','projector') then
    raise exception '송출 권한이 없습니다.' using errcode='42501';
  end if;
  select * into strict s from public.system_settings where id=1;
  program:=s.projector_data::jsonb->'program';
  stats_id:=s.current_agenda_id;
  if jsonb_typeof(program) = 'object' then
    -- Only explicitly published fields leave this RPC. Do not expose cues or vote snapshots.
    select jsonb_object_agg(key,value) into audience from jsonb_each(program)
      where key in ('id','kind','meeting','title','body','agendaId','agendaType','src','version','page','sentAt','label');
    if program->>'kind'='result' then
      audience:=audience || jsonb_build_object('yes',program->'yes','no',program->'no',
        'abstain',program->'abstain','total',program->'total');
    elsif program->>'kind'='quorum' then
      stats_id:=(program->>'agendaId')::bigint;
    end if;
  end if;
  stats:=votecast_private.totals(stats_id);
  if program->>'kind'='quorum' and exists(select from public.agendas where id=stats_id and type='folder') then
    -- A meeting folder has attendance records but no per-agenda written ballots.
    stats:=jsonb_set(stats,'{fixedAttendanceCount}',
      to_jsonb((stats->>'total')::int - (stats->>'direct')::int - (stats->>'proxy')::int));
  end if;
  if audience is not null then
    select jsonb_agg(jsonb_build_object('id',a.id,'type',a.type)) into items
      from public.agendas a where a.id=stats_id;
  else
    -- Support existing screens until the first explicit publication.
    select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'type',a.type,
      'presentation_source',a.presentation_source,'start_page',a.start_page,'updated_at',to_jsonb(a)->'updated_at')
      order by a.order_index,a.id) into items from public.agendas a;
    select jsonb_object_agg(key,value) into published from jsonb_each(s.vote_data::jsonb)
      where key in ('__syncVersion','presentationPage','resultAgendaId','resultDeclaration','resultVotesYes',
        'resultVotesNo','resultVotesAbstain','resultTotalAttendance','resultIsPassed');
  end if;
  return jsonb_build_object('broadcastVersion',1,'program',audience,'agendas',coalesce(items,'[]'::jsonb),'currentAgendaId',stats_id,
    'projectorMode',s.projector_mode,'voteData',coalesce(published,'{}'::jsonb),
    'projectorData',jsonb_build_object('agendaId',s.projector_data::jsonb->'agendaId',
      'presentationPage',s.projector_data::jsonb->'presentationPage'),
    'displayStats',coalesce(stats-'fixed','{"totalMembers":0,"direct":0,"proxy":0,"total":0,"fixedAttendanceCount":0}'::jsonb));
end $$;

revoke execute on function votecast_private.projector() from public,anon;
grant execute on function votecast_private.projector() to authenticated;
notify pgrst, 'reload schema';
commit;
