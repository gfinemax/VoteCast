begin;
set local lock_timeout = '5s';

-- Opt in per meeting. Signatory names on a printed form never grant access.
create table votecast_private.count_panels (
  mid integer primary key references public.agendas(id) on delete cascade,
  mode text not null check(mode in ('solo','dual')),
  chair uuid not null, first_clerk uuid, second_clerk uuid,
  generation uuid not null default gen_random_uuid(),
  check ((mode='solo' and first_clerk is null and second_clerk is null)
    or (mode='dual' and first_clerk is not null and second_clerk is not null
      and chair <> first_clerk and chair <> second_clerk and first_clerk <> second_clerk))
);
create table votecast_private.count_events (
  seq bigint generated always as identity primary key,
  mid integer not null, aid integer not null, generation uuid not null, version text not null,
  basis text not null, actor uuid not null, duty text not null, details jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index count_event_lookup on votecast_private.count_events(mid,aid,generation,version,duty,seq desc);
alter table votecast_private.count_panels enable row level security;
alter table votecast_private.count_events enable row level security;
revoke all on votecast_private.count_panels, votecast_private.count_events from public, anon, authenticated;

create function votecast_private.count_staff(ids uuid[]) returns boolean
language sql stable set search_path='' as $$
  select count(*)=cardinality(ids) from auth.users where id=any(ids)
    and email_confirmed_at is not null and deleted_at is null
    and (banned_until is null or banned_until<=now())
    and raw_app_meta_data->>'votecast_role'='commission'
$$;

-- Solo submissions remain pending until the chair attests to this exact revision.
-- Dual submissions stay blind until the two latest entries agree.
create function votecast_private.count_row(p votecast_private.count_panels, a public.agendas, v text, viewer text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  stats jsonb:=votecast_private.totals(a.id);
  token text:=md5(jsonb_build_array(p.generation,v,a.id,a.vote_revision,stats)::text);
  x votecast_private.count_events; y votecast_private.count_events;
  matched boolean; solo boolean:=p.mode='solo';
begin
  select * into x from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
    and e.generation=p.generation and e.version=v and e.duty=case when solo then 'chair' else 'first' end
    order by seq desc limit 1;
  if not solo then
    select * into y from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
      and e.generation=p.generation and e.version=v and e.duty='second' order by seq desc limit 1;
  end if;
  if x.basis is distinct from token then x:=null; end if;
  if y.basis is distinct from token then y:=null; end if;
  matched:=x.seq is not null and y.seq is not null and x.details=y.details;
  return jsonb_build_object('basis',token,'revision',a.vote_revision,'stats',stats,
    'quorum',votecast_private.quorum_met(stats),'first',not solo and x.seq is not null,'second',y.seq is not null,
    'chairSubmitted',solo and x.seq is not null,'matched',matched,
    'seq',case when viewer='first' or (solo and viewer='chair') then x.seq when viewer='second' then y.seq end,
    'counts',case when viewer='first' or matched or (solo and viewer='chair') then x.details when viewer='second' then y.details end,
    'published',exists(select from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
      and e.version=v and e.duty='broadcast' and e.basis=a.vote_revision::text));
end $$;

create function votecast_private.count_sheet(p_mid integer,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid(); admin boolean:=votecast_private.operator_role()='admin';
  p votecast_private.count_panels; a public.agendas; v text; duty text; ids uuid[];
  board jsonb:='{}'; r jsonb; entry jsonb; c jsonb; active boolean; n int:=0; chosen text;
begin
  if uid is null or (not admin and votecast_private.operator_role()<>'commission') then
    raise exception '선관위 또는 관리자 권한이 필요합니다.' using errcode='42501';
  end if;
  if p_action in ('assign','submit') then
    perform 1 from public.system_settings where id=1 for update;
    perform 1 from public.agendas where id=p_mid and type='folder' for update;
  end if;
  if not exists(select from public.agendas where id=p_mid and type='folder') then raise exception '총회를 확인하세요.'; end if;
  select coalesce(vote_data#>>array['meetingDataVersions',p_mid::text],'') into strict v from public.system_settings where id=1;
  select * into p from votecast_private.count_panels where mid=p_mid;
  if p_action='assign' then
    if not admin then raise exception '관리자만 배정할 수 있습니다.'; end if;
    if p_data->>'generation' is distinct from p.generation::text then raise exception '담당자가 변경되었습니다.'; end if;
    chosen:=coalesce(p_data->>'mode','dual');
    if chosen='solo' then
      ids:=array[(p_data->>'chair')::uuid];
      if not votecast_private.count_staff(ids) then raise exception '인증된 선관위 계정을 위원장으로 지정하세요.'; end if;
    elsif chosen='dual' then
      ids:=array[(p_data->>'chair')::uuid,(p_data->>'first')::uuid,(p_data->>'second')::uuid];
      if not votecast_private.count_staff(ids) then raise exception '인증된 서로 다른 선관위 계정 3개를 지정하세요.'; end if;
    else raise exception '집계 방식을 확인하세요.';
    end if;
    insert into votecast_private.count_panels(mid,mode,chair,first_clerk,second_clerk) values(p_mid,chosen,ids[1],ids[2],ids[3])
      on conflict(mid) do update set mode=excluded.mode,chair=excluded.chair,first_clerk=excluded.first_clerk,
        second_clerk=excluded.second_clerk,generation=gen_random_uuid() returning * into p;
    insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
      values(p_mid,p_mid,p.generation,v,'',uid,'assign',jsonb_build_object('mode',p.mode,'staff',ids));
  elsif p_action is null or p_action not in ('read','status','submit','history') then raise exception '지원하지 않는 요청입니다.';
  end if;
  if p.mid is null then
    if p_action not in ('read','status') then raise exception '담당자를 배정하세요.'; end if;
    return jsonb_build_object('enabled',false,'admin',admin);
  end if;
  duty:=case when admin then 'admin' when uid=p.chair then 'chair' when uid=p.first_clerk then 'first'
             when uid=p.second_clerk then 'second' else 'observer' end;
  if p_action='status' then return jsonb_build_object('enabled',true,'duty',duty,'mode',p.mode); end if;
  active:=votecast_private.count_staff(array_remove(array[p.chair,p.first_clerk,p.second_clerk],null));
  if p_action='history' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',e.seq,'duty',e.duty,'at',e.recorded_at,
      'actor',u.email,'details',e.details) order by e.seq desc)
      from votecast_private.count_events e left join auth.users u on u.id=e.actor
      where e.mid=p_mid and e.aid=(p_data->>'id')::int and e.version=v
        and (admin or p.chair=uid or e.actor=uid)),'[]');
  end if;
  if p_action='submit' then
    if not active or (p.mode='dual' and duty not in ('first','second')) or (p.mode='solo' and duty<>'chair') then
      raise exception '배정된 입력 위원만 제출할 수 있습니다.';
    end if;
    if jsonb_typeof(p_data) is distinct from 'object' or p_data='{}' then raise exception '제출할 안건이 없습니다.'; end if;
    perform 1 from public.agendas where p_data ? id::text and votecast_private.meeting_for(id)=p_mid order by id for update;
  end if;
  for a in select * from public.agendas where type<>'folder' and votecast_private.meeting_for(id)=p_mid loop
    r:=votecast_private.count_row(p,a,v,duty);
    if p_action='submit' and p_data ? a.id::text then
      entry:=p_data->a.id::text; c:=entry->'counts';
      if a.vote_snapshot is not null or entry->>'basis' is distinct from r->>'basis'
        or entry->>'seq' is distinct from r->>'seq' then raise exception '안건·출석 또는 제출 기록이 변경되었습니다. 다시 확인하세요.'; end if;
      if jsonb_typeof(c) is distinct from 'object' or not (c ?& array['yes','no','abstain','invalid','issued','returned'])
        or c-array['yes','no','abstain','invalid','issued','returned']<>'{}'
        or exists(select from jsonb_each(c) where jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,8}$')
        or (c->>'invalid')::int>(c->>'abstain')::int or c->'issued'<>c->'returned'
        or c->'returned'<>r#>'{stats,onsite}'
        or (c->>'yes')::int+(c->>'no')::int+(c->>'abstain')::int<>(c->>'returned')::int then
        raise exception '교부·회수·현장 합계 또는 무효 수를 확인하세요.';
      end if;
      insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
        values(p_mid,a.id,p.generation,v,r->>'basis',uid,duty,c);
      n:=n+1;
      r:=votecast_private.count_row(p,a,v,duty);
    end if;
    board:=board || jsonb_build_object(a.id,r);
  end loop;
  if p_action='submit' and n<>(select count(*) from jsonb_object_keys(p_data)) then raise exception '총회 안건을 확인하세요.'; end if;
  return jsonb_build_object('enabled',true,'mode',p.mode,'active',active,'admin',admin,'duty',duty,'user',uid,'version',v,
    'generation',p.generation,'rows',board,'assignment',case when admin then
      jsonb_build_object('chair',p.chair,'first',p.first_clerk,'second',p.second_clerk) end);
end $$;
create function public.votecast_count_sheet(p_mid integer,p_action text,p_data jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select votecast_private.count_sheet(p_mid,p_action,p_data)
$$;
revoke all on function votecast_private.count_staff(uuid[]),
  votecast_private.count_row(votecast_private.count_panels,public.agendas,text,text),
  votecast_private.count_sheet(integer,text,jsonb),public.votecast_count_sheet(integer,text,jsonb)
  from public,anon,authenticated;
grant execute on function votecast_private.count_sheet(integer,text,jsonb),
  public.votecast_count_sheet(integer,text,jsonb) to authenticated;

-- Reuse guard_decision, validate_sheet and all existing revision/quorum checks.
-- Internal maintenance and source-ballot refreshes run as their function owner.
create function votecast_private.check_count_decision() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  p votecast_private.count_panels; r jsonb; c jsonb; v text; s jsonb:=new.vote_snapshot::jsonb;
  reason text:=to_jsonb(new)->>'correction_reason';
begin
  if old.type='folder' or (
    (old.onsite_yes,old.onsite_no,old.onsite_abstain,old.vote_snapshot::jsonb,to_jsonb(old)->'ballot_sheet')
    is not distinct from
    (new.onsite_yes,new.onsite_no,new.onsite_abstain,s,to_jsonb(new)->'ballot_sheet')
  ) then return new; end if;
  select * into p from votecast_private.count_panels where mid=votecast_private.meeting_for(old.id) for share;
  if not found then return new; end if;
  if p.mode='solo' and (auth.uid() is distinct from p.chair or votecast_private.operator_role()<>'commission') then
    raise exception '단독 입력 총회는 배정된 위원장만 확정·취소할 수 있습니다.';
  end if;
  if not (votecast_private.operator_role()='admin' or
    (votecast_private.operator_role()='commission' and auth.uid()=p.chair)) then
    raise exception '위원장 또는 관리자만 검산 결과를 확정·취소할 수 있습니다.';
  end if;
  select coalesce(vote_data#>>array['meetingDataVersions',p.mid::text],'') into strict v
    from public.system_settings where id=1 for share;
  if old.vote_snapshot is not null and s is null then
    if p.mode='solo' then
      reason:=coalesce(reason,current_setting('votecast.count_reason',true));
      if nullif(btrim(reason),'') is null then raise exception '확정 취소 사유를 입력하세요.'; end if;
    end if;
    insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
      values(p.mid,old.id,p.generation,v,old.vote_revision::text,auth.uid(),'cancel',
        jsonb_build_object('reason',reason,'votes',old.vote_snapshot->'votes'));
    return new;
  end if;
  r:=votecast_private.count_row(p,old,v,'chair');
  c:=r->'counts';
  if p.mode='solo' and (not (r->>'chairSubmitted')::boolean or
    s->'countReview' is distinct from jsonb_build_object('original',true,'witnessed',true,'sequence',r->'seq')) then
    raise exception '최근 제출한 표수의 원본 대조와 현장 검산을 모두 확인하세요.';
  end if;
  if s is null or old.vote_snapshot is not null or (p.mode='dual' and not (r->>'matched')::boolean)
    or not votecast_private.count_staff(array_remove(array[p.chair,p.first_clerk,p.second_clerk],null))
    or s->>'countBasis' is distinct from r->>'basis' or s->'committeeMode' is distinct from 'true'::jsonb
    or coalesce(s->>'result','') not in ('PASSED','FAILED','PENDING')
    or (s->>'result'='PENDING' and (to_jsonb(old)->>'election_method'='approval_majority' or old.title like '%(찬반투표)%'))
    or s->'stats' is distinct from r->'stats' or not (r->>'quorum')::boolean or not (r#>>'{stats,complete}')::boolean
    or jsonb_build_object('yes',new.onsite_yes,'no',new.onsite_no,'abstain',new.onsite_abstain)
       is distinct from c-array['invalid','issued','returned']
    or s->'sheet' is distinct from c-array['yes','no','abstain']
    or (to_jsonb(new) ? 'ballot_sheet' and to_jsonb(new)->'ballot_sheet' is distinct from s->'sheet') then
    raise exception '개표 집계 입력에서 원본·정족수와 검산 결과를 확인하세요.';
  end if;
  new.vote_snapshot:=s || jsonb_build_object('countMode',p.mode);
  insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
    values(p.mid,old.id,p.generation,v,r->>'basis',auth.uid(),'confirm',
      jsonb_build_object('votes',s->'votes','mode',p.mode,'review',case when p.mode='solo' then s->'countReview' end));
  return new;
end $$;
create trigger vc_check_count_decision before update on public.agendas
  for each row when (current_user='authenticated') execute function votecast_private.check_count_decision();

-- Older schemas have no correction_reason column. Keep the same authenticated
-- UPDATE, RLS and trigger checks while supplying a transaction-local reason.
create function public.votecast_count_cancel(p_id bigint,p_revision bigint,p_reason text)
returns setof public.agendas language plpgsql security invoker set search_path='' as $$
begin
  perform set_config('votecast.count_reason',btrim(p_reason),true);
  return query update public.agendas set vote_snapshot=null
    where id=p_id and vote_revision=p_revision and vote_snapshot is not null returning *;
end $$;
revoke all on function public.votecast_count_cancel(bigint,bigint,text) from public,anon;
grant execute on function public.votecast_count_cancel(bigint,bigint,text) to authenticated;

-- Older installations resume a corrected result automatically for admins.
-- Independently checked results always wait for a separate broadcast action.
create or replace trigger vc_publish_corrected_result after update of vote_snapshot on public.agendas
  for each row when (old.vote_snapshot is null and new.vote_snapshot is not null
    and new.vote_snapshot->>'countBasis' is null)
  execute function votecast_private.publish_corrected_result();

create function votecast_private.check_count_settings() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  p votecast_private.count_panels; program jsonb:=new.projector_data::jsonb->'program'; doc jsonb;
begin
  if old.vote_data::jsonb->'tallyConfirmations' is distinct from new.vote_data::jsonb->'tallyConfirmations' then
    for p in select * from votecast_private.count_panels loop
      doc:=new.vote_data::jsonb#>array['tallyConfirmations',p.mid::text];
      if old.vote_data::jsonb#>array['tallyConfirmations',p.mid::text] is distinct from doc then
        if p.mode='solo' and auth.uid() is distinct from p.chair
          and (doc-'sealId') is distinct from ((old.vote_data::jsonb#>array['tallyConfirmations',p.mid::text])-'sealId') then
          raise exception '단독 입력 총회의 확인서는 위원장이 발급합니다.';
        end if;
        if votecast_private.operator_role()<>'admin' and auth.uid() is distinct from p.chair then
          raise exception '위원장 또는 관리자만 확인서를 발급할 수 있습니다.';
        end if;
        if doc is not null and tg_argv[0]='interactive' and exists(
          select from public.agendas a where a.type<>'folder' and votecast_private.meeting_for(a.id)=p.mid
            and (a.vote_snapshot is null or not exists(
              select from jsonb_array_elements(doc->'finalResults') item where item->>'id'=a.id::text
                and item->'snapshot'=a.vote_snapshot::jsonb and item->'final'=a.vote_snapshot::jsonb->'votes'
            ))
        ) then raise exception '모든 안건의 검산·확정 결과와 확인서를 대조하세요.'; end if;
      end if;
    end loop;
  end if;
  if program->>'kind'='result' and program is distinct from old.projector_data::jsonb->'program'
      and program->>'agendaId' ~ '^[0-9]+$' and votecast_private.operator_role()='admin' then
    insert into votecast_private.count_events(mid,aid,generation,version,basis,actor,duty,details)
      select b.mid,a.id,b.generation,coalesce(new.vote_data#>>array['meetingDataVersions',b.mid::text],''),
        a.vote_revision::text,auth.uid(),'broadcast',a.vote_snapshot->'votes'
      from public.agendas a join votecast_private.count_panels b on b.mid=votecast_private.meeting_for(a.id)
      where a.id=(program->>'agendaId')::int and a.vote_snapshot is not null;
  end if;
  return new;
end $$;
create trigger vc_check_count_settings after update on public.system_settings
  for each row when (current_user='authenticated') execute function votecast_private.check_count_settings('interactive');
create trigger vc_check_count_document after update on public.system_settings
  for each row when (current_user<>'authenticated' and current_setting('votecast.paper_certificate',true)<>'')
  execute function votecast_private.check_count_settings('document');
revoke all on function votecast_private.check_count_decision(),votecast_private.check_count_settings()
  from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
