-- Informational reports live on the meeting, outside all ballot and decision queries.
begin;
set local lock_timeout = '5s';
do $guard$
begin
  if not exists (select from pg_proc where oid='votecast_private.projector()'::regprocedure
                 and md5(replace(prosrc,chr(13),''))='befd17dbe30ef457b66acb941ef2a68a')
     or to_regprocedure('votecast_private.quorum_met(jsonb)') is null then
    raise exception 'Unexpected VoteCast version. Review projector migration.';
  end if;
end $guard$;

alter table public.agendas add column report_items jsonb;

create function votecast_private.check_reports() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare item jsonb; seen text[] := '{}';
begin
  if new.report_items is null then return new; end if;
  if new.type is distinct from 'folder' or jsonb_typeof(new.report_items) <> 'array' then
    raise exception '보고안건은 총회에만 저장할 수 있습니다.';
  end if;
  for item in select value from jsonb_array_elements(new.report_items) loop
    if jsonb_typeof(item) <> 'object'
      or not (item ?& array['id','title','page','done'])
      or (item - array['id','title','page','done']) <> '{}'::jsonb
      or jsonb_typeof(item->'id') <> 'string'
      or item->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or item->>'id' = any(seen)
      or jsonb_typeof(item->'title') <> 'string'
      or length(btrim(item->>'title')) not between 1 and 100
      or jsonb_typeof(item->'done') <> 'boolean'
      or jsonb_typeof(item->'page') not in ('null','number')
      or item->>'page' !~ '^[1-9][0-9]{0,5}$' then
      raise exception '보고안건 제목과 자료 시작 쪽을 확인하세요.';
    end if;
    seen := array_append(seen,item->>'id');
  end loop;
  return new;
end $$;
revoke all on function votecast_private.check_reports() from public,anon,authenticated;
create trigger vc_check_reports before insert or update of report_items,type on public.agendas
for each row execute function votecast_private.check_reports();

-- Report announcements and their PDF use the published meeting's opening rules.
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
        and program->>'id' ~ '^[0-9]+:(open|reports|deliberation|report:[0-9a-f-]+(:pdf)?|[0-9]+:(slides|vote|count))$'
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
notify pgrst, 'reload schema';
commit;
