-- Keep live attendance tied to the published meeting or agenda while operators prepare the next one.
begin;
set local lock_timeout = '5s';
do $guard$
begin
  if not exists (select from pg_proc where oid='votecast_private.projector()'::regprocedure
                 and md5(replace(prosrc,chr(13),''))='4f3a8d4a76c0f16e8b4edbff1694d9be')
     or to_regprocedure('votecast_private.quorum_met(jsonb)') is null then
    raise exception 'Unexpected VoteCast version. Review projector migration.';
  end if;
end $guard$;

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
    elsif program->>'kind'='quorum' or (
        program->>'kind' in ('notice','slides')
        and program->>'id' ~ '^[0-9]+:(open|[0-9]+:(slides|vote|count))$'
        and program->>'agendaId' ~ '^[0-9]{1,18}$'
    ) then
      stats_id:=(program->>'agendaId')::bigint;
    end if;
  end if;
  stats:=votecast_private.totals(stats_id);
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
commit;
