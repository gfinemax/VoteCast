-- Only the meeting folder opts in. Secret (mixed-box) and election rows stay unchanged.
begin;
set local lock_timeout = '5s';
alter table public.agendas add column aggregate_written boolean not null default false
  check (not aggregate_written or type='folder');

create function votecast_private.guard_written_mode() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('authenticated','anon') and
    (case when tg_op='INSERT' then new.aggregate_written else new.aggregate_written<>old.aggregate_written end) then
    raise exception '접수·성원에서 서면 개표 방식을 변경하세요.';
  end if;
  return new;
end $$;
revoke all on function votecast_private.guard_written_mode() from public,anon,authenticated;
create trigger vc_written_mode before insert or update on public.agendas
  for each row execute function votecast_private.guard_written_mode();

-- Preserve installed admission history, restoration and quorum extensions.
create function pg_temp.extend_written(fn regprocedure, changes text[][])
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(fn),chr(13),''); pair text[];
begin
  foreach pair slice 1 in array changes loop
    if strpos(definition,pair[1])=0 then raise exception 'Unexpected VoteCast version in %: %',fn,pair[1]; end if;
    definition:=replace(definition,pair[1],pair[2]);
  end loop;
  execute definition;
end $$;

select pg_temp.extend_written('votecast_private.reject_secret_choice()',array[
  [$a$if (select secret_ballot$a$,$a$if tg_table_name='written_votes' and
    (select aggregate_written from public.agendas where id=votecast_private.meeting_for(new.agenda_id) for share) then
    raise exception '무기명 서면 개표는 개인별 선택을 저장할 수 없습니다.';
  end if;
  if (select secret_ballot$a$]
]);

-- Keep the basis independent of either clerk's private submission.
select pg_temp.extend_written('votecast_private.totals(bigint)',array[
  ['as election, a.secret_ballot, f.id as mid',
   $a$as election, a.secret_ballot, f.id as mid,
      f.aggregate_written and not a.secret_ballot and a.type not in ('folder','election') as aggregate_mode$a$],
  ['case when secret_ballot then actual=0',
   $a$case when aggregate_mode then not exists(select from public.written_votes where agenda_id=aid)
          when secret_ballot then actual=0$a$],
  ['from counts cross join target',
   $a$|| case when aggregate_mode then '{"aggregateWritten":true}'::jsonb else '{}'::jsonb end
  from counts cross join target$a$]
]);

select pg_temp.extend_written('votecast_private.count_sheet(integer,text,jsonb)',array[
  [$a$if p_action in ('assign','submit')$a$,$a$if p_action in ('assign','submit','written_mode')$a$],
  [$a$if p_action='assign' then$a$,$a$if p_action='written_mode' then
    if p.mid is null or not (admin or (votecast_private.operator_role()='commission' and uid=p.chair)) then
      raise exception '담당자 배정 후 관리자 또는 위원장만 변경할 수 있습니다.';
    end if;
    if jsonb_typeof(p_data->'aggregate') is distinct from 'boolean'
      or p_data->>'generation' is distinct from p.generation::text
      or p_data->>'version' is distinct from v
      or not exists(select from public.agendas f where f.id=p_mid
        and f.vote_revision::text=p_data->>'revision' and f.aggregate_written<>(p_data->>'aggregate')::boolean)
      then raise exception '설정이 변경되었습니다. 새로고침하세요.'; end if;
    perform 1 from public.agendas where type not in ('folder','election') and not secret_ballot
      and votecast_private.meeting_for(id)=p_mid order by id for update;
    if exists(select from public.written_votes where meeting_id=p_mid)
      or exists(select from public.agendas g where g.type not in ('folder','election') and not g.secret_ballot
        and votecast_private.meeting_for(g.id)=p_mid and
        (g.vote_snapshot is not null or g.ballot_sheet is not null or g.onsite_yes+g.onsite_no+g.onsite_abstain<>0
          or g.written_yes+g.written_no+g.written_abstain<>0
          or exists(select from votecast_private.count_events e where e.mid=p_mid and e.aid=g.id
            and e.version=v and e.duty in ('first','second','chair','confirm')))) then
      raise exception '이미 서면 응답 또는 일반 안건 집계가 있어 방식을 변경할 수 없습니다.';
    end if;
    update public.agendas set aggregate_written=(p_data->>'aggregate')::boolean where id=p_mid;
    insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
      values(p_mid,p_mid,p.generation,v,'',uid,'written_mode',jsonb_build_object('aggregate',p_data->'aggregate'));
  elsif p_action='assign' then$a$],
  [$a$if jsonb_typeof(c) is distinct from 'object'$a$,
   $a$if r#>>'{stats,aggregateWritten}'='true' then
        if jsonb_typeof(c) is distinct from 'object'
          or not (c ?& array['writtenYes','writtenNo','writtenAbstain','writtenInvalid'])
          or exists(select from jsonb_each(c) where jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,8}$')
          or not (r#>>'{stats,complete}')::boolean
          or (c->>'writtenYes')::int+(c->>'writtenNo')::int+(c->>'writtenAbstain')::int+(c->>'writtenInvalid')::int
            <> (r#>>'{stats,fixedAttendanceCount}')::int then
          raise exception '서면결의 합계와 서면 접수 인원을 확인하세요.';
        end if;
        c:=c-array['writtenYes','writtenNo','writtenAbstain','writtenInvalid'];
      end if;
      if jsonb_typeof(c) is distinct from 'object'$a$],
  [$a$r->>'basis',uid,duty,c);$a$,$a$r->>'basis',uid,duty,entry->'counts');$a$]
]);

-- Bind the fixed subtotal to the reviewed submission, never to client-provided totals alone.
select pg_temp.extend_written('votecast_private.check_count_decision()',array[
  [$a$c:=r->'counts';$a$,$a$c:=r->'counts';
  if r#>>'{stats,aggregateWritten}'='true' then
    if s->'fixed' is distinct from jsonb_build_object('yes',c->'writtenYes','no',c->'writtenNo',
          'abstain',(c->>'writtenAbstain')::int+(c->>'writtenInvalid')::int)
      or s->'writtenInvalid' is distinct from c->'writtenInvalid' then
      raise exception '검산한 서면결의 표수와 일치하지 않습니다.';
    end if;
    c:=c-array['writtenYes','writtenNo','writtenAbstain','writtenInvalid'];
  end if;$a$]
]);

-- vc_check_count_decision runs first. Keep all ordinary majority and quorum checks.
select pg_temp.extend_written('votecast_private.guard_decision()',array[
  [$a$eligible:=(stats->>'onsite')::int;$a$,
   $a$if stats->>'aggregateWritten'='true' and new.vote_snapshot is not null then
      if new.vote_snapshot#>>'{stats,aggregateWritten}' is distinct from 'true'
        or new.vote_snapshot->>'countBasis' is null then raise exception '서면결의 검산 기록이 필요합니다.'; end if;
      stats:=jsonb_set(stats,'{fixed}',new.vote_snapshot::jsonb->'fixed');
      new.written_yes:=(stats#>>'{fixed,yes}')::int;
      new.written_no:=(stats#>>'{fixed,no}')::int;
      new.written_abstain:=(stats#>>'{fixed,abstain}')::int;
    end if;
    eligible:=(stats->>'onsite')::int;$a$],
  [$a$if old.vote_snapshot is not null and$a$,
   $a$if old.vote_snapshot#>>'{stats,aggregateWritten}'='true' and new.vote_snapshot is null then
    new.written_yes:=0; new.written_no:=0; new.written_abstain:=0;
    new.votes_yes:=new.onsite_yes; new.votes_no:=new.onsite_no; new.votes_abstain:=new.onsite_abstain;
  end if;
  if old.vote_snapshot is not null and$a$]
]);
select pg_temp.extend_written('votecast_private.refresh_vote_counts(integer,bigint[])',array[
  ['from totals t where a.id = t.id',
   $a$from totals t where a.id = t.id and (a.vote_snapshot#>>'{stats,aggregateWritten}') is distinct from 'true'$a$]
]);
notify pgrst,'reload schema';
commit;
