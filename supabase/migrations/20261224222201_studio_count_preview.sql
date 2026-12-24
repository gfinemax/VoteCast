begin;
set local lock_timeout = '5s';

-- Keep the editor's counts and sequence private. Only the admin read model
-- gains a preview, derived from the same current submissions as the decision.
create or replace function votecast_private.count_row(p votecast_private.count_panels, a public.agendas, v text, viewer text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  stats jsonb:=votecast_private.totals(a.id);
  token text:=md5(jsonb_build_array(p.generation,v,a.id,a.vote_revision,stats)::text);
  x votecast_private.count_events; y votecast_private.count_events;
  matched boolean; solo boolean:=p.mode='solo';
  stale boolean;
begin
  select * into x from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
    and e.generation=p.generation and e.version=v and e.duty=case when solo then 'chair' else 'first' end
    order by seq desc limit 1;
  if not solo then
    select * into y from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
      and e.generation=p.generation and e.version=v and e.duty='second' order by seq desc limit 1;
  end if;
  stale:=(x.seq is not null and x.basis is distinct from token)
      or (y.seq is not null and y.basis is distinct from token);
  if x.basis is distinct from token then x:=null; end if;
  if y.basis is distinct from token then y:=null; end if;
  matched:=x.seq is not null and y.seq is not null and x.details=y.details;
  return jsonb_build_object('basis',token,'revision',a.vote_revision,'stats',stats,
    'quorum',votecast_private.quorum_met(stats),'first',not solo and x.seq is not null,'second',y.seq is not null,
    'chairSubmitted',solo and x.seq is not null,'matched',matched,
    'seq',case when viewer='first' or (solo and viewer='chair') then x.seq when viewer='second' then y.seq end,
    'counts',case when viewer='first' or matched or (solo and viewer='chair') then x.details when viewer='second' then y.details end,
    'studio',case when viewer='admin' and a.vote_snapshot is null then jsonb_build_object(
      'needsRecheck',stale,
      'submittedAt',case when solo or matched then greatest(x.recorded_at,y.recorded_at) end,
      'soloCounts',case when solo then x.details end) end,
    'published',exists(select from votecast_private.count_events e where e.mid=p.mid and e.aid=a.id
      and e.version=v and e.duty='broadcast' and e.basis=a.vote_revision::text));
end $$;

-- The authenticated count_sheet RPC determines viewer from the signed-in account.
revoke all on function votecast_private.count_row(votecast_private.count_panels,public.agendas,text,text)
  from public,anon,authenticated;
commit;
