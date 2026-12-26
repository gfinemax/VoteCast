begin;
set local lock_timeout='5s';

-- The chair entered the ordinary ballots before meeting 25 acquired its
-- agenda-specific attendance rule. Keep the original receipt only when
-- the full previous count basis still matches. The returned stats and the
-- final review/decision checks always use the current rule.
do $migration$
declare
  definition text := pg_get_functiondef(
    'votecast_private.count_row(votecast_private.count_panels,public.agendas,text,text)'::regprocedure);
  marker text := 'stale:=(x.seq is not null and x.basis is distinct from token)';
begin
  if array_length(string_to_array(definition,marker),1) is distinct from 2
     or position('agendaDirect' in pg_get_functiondef('votecast_private.totals(bigint)'::regprocedure))=0
     or position('legacy_receipt' in definition)>0 then
    raise exception 'Unexpected VoteCast count or quorum version';
  end if;
  execute replace(definition,marker,$change$
  if p.mid=25 and solo and a.id between 27 and 49 and a.id<>31
     and a.type in ('majority','general') and a.vote_snapshot is null
     and x.seq is not null and x.basis is distinct from token
     and stats->'quorumRule'='{"target":"majority","proxy":true,"written":true,"direct":10,"agendaDirect":true}'::jsonb
     and exists(select from public.agendas f where f.id=p.mid and f.quorum_rules is null) then
    declare
      legacy_receipt text:=md5(jsonb_build_array(p.generation,v,a.id,a.vote_revision,
          jsonb_set(stats,'{quorumRule}','null'::jsonb))::text);
    begin
      if x.basis=legacy_receipt then token:=legacy_receipt; end if;
    end;
  end if;
  $change$ || marker);
end $migration$;
commit;
