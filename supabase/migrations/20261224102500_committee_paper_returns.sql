begin;
set local lock_timeout='4s';

-- A physical inventory, not votes. Each revision retains only aggregate counts.
create table votecast_private.paper_returns (
  seq bigint generated always as identity primary key,
  mid integer not null references public.agendas(id) on delete cascade,
  version text not null,
  basis text not null,
  received jsonb not null,
  actor uuid not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index paper_returns_latest on votecast_private.paper_returns(mid,version,seq desc);
alter table votecast_private.paper_returns enable row level security;
revoke all on votecast_private.paper_returns from public,anon,authenticated;

create function votecast_private.paper_check(p_mid integer,p_save jsonb)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
  uid uuid:=auth.uid();
  duty text:=coalesce(votecast_private.operator_role(),'');
  cfg jsonb; v text; stamp text; totals jsonb; writable boolean;
  prev votecast_private.paper_returns; counts jsonb; field text;
begin
  if p_mid is distinct from 25 or uid is null or duty not in ('admin','commission') then
    raise exception '이 총회의 선관위 또는 관리자만 조회할 수 있습니다.' using errcode='42501';
  end if;
  if p_save is not null then
    perform 1 from public.system_settings where id=1 for update;
    perform 1 from public.agendas where id=p_mid and type='folder' for update;
  end if;
  select vote_data::jsonb into strict cfg from public.system_settings where id=1;
  v:=coalesce(cfg#>>array['meetingDataVersions',p_mid::text],'');
  writable:=duty='admin' or exists(select from votecast_private.count_panels p
      where p.mid=p_mid and p.chair=uid and votecast_private.count_staff(array[p.chair]));
  select jsonb_build_object(
      'election',count(*) filter(where a.type='direct' and a.ballot_issued),
      'electionUnknown',count(*) filter(where a.type='direct' and a.has_election and not coalesce(a.ballot_issued,false)),
      'ratification',count(*) filter(where a.type in ('direct','proxy') and a.ratification_issued),
      'unknown',count(*) filter(where a.type in ('direct','proxy') and a.ratification_issued is null),
      'mail',count(*) filter(where a.type is distinct from 'direct' and a.has_election)),
    md5(jsonb_build_array(v,jsonb_agg(jsonb_build_array(a.id,a.type,a.has_election,a.ballot_issued,a.ratification_issued) order by a.id))::text)
    into totals,stamp
    from public.attendance a join votecast_private.roster(p_mid,cfg) r on r.member_id=a.member_id
    where a.meeting_id=p_mid;
  select * into prev from votecast_private.paper_returns
    where mid=p_mid and version=v order by seq desc limit 1;
  if p_save is not null then
    if not writable then raise exception '관리자 또는 배정된 위원장만 저장할 수 있습니다.' using errcode='42501'; end if;
    if coalesce(cfg#>>array['meetingAdmissionStatus',p_mid::text],'') not in ('open','closed') then
      raise exception '접수 시작 후 회수 수량을 저장하세요.';
    end if;
    if p_save->>'basis' is distinct from stamp or p_save->>'seq' is distinct from coalesce(prev.seq,0)::text then
      raise exception '명부 또는 회수 기록이 바뀌었습니다. 다시 조회해 대조하세요.' using errcode='VC001';
    end if;
    counts:=p_save->'received';
    if jsonb_typeof(counts) is distinct from 'object' or counts-array['election','mail','ratification'] <> '{}'::jsonb then
      raise exception '용지 종류를 확인하세요.';
    end if;
    foreach field in array array['election','mail','ratification'] loop
      if jsonb_typeof(counts->field) is distinct from 'number' or (counts->>field) !~ '^[0-9]{1,6}$' then
        raise exception '회수 수량을 0 이상의 정수로 입력하세요.';
      end if;
    end loop;
    insert into votecast_private.paper_returns(mid,version,basis,received,actor)
      values(p_mid,v,stamp,counts,uid) returning * into prev;
  end if;
  return jsonb_build_object('seq',coalesce(prev.seq,0)::text,'basis',stamp,'totals',totals,'writable',writable,
      'stale',prev.seq is not null and prev.basis<>stamp,'received',prev.received,'at',prev.recorded_at);
end $fn$;

create function public.votecast_paper_check(p_mid integer,p_save jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select votecast_private.paper_check(p_mid,p_save)
$$;
revoke all on function public.votecast_paper_check(integer,jsonb),votecast_private.paper_check(integer,jsonb) from public,anon,authenticated;
grant execute on function public.votecast_paper_check(integer,jsonb),votecast_private.paper_check(integer,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
