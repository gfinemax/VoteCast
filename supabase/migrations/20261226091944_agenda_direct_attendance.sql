begin;
set local lock_timeout = '5s';

-- Only meeting 25 uses the Dec 26 direct-attendance schedule. The ordinary
-- ballot for agenda 6 and its three candidate records represent the same vote.
-- Do not rewrite rosters, stored meeting settings or confirmed snapshots.
do $migration$
declare
  definition text;
  marker text := $m$'quorumRule',rule,'quorumScope',scope$m$;
begin
  definition := pg_get_functiondef('votecast_private.totals(bigint)'::regprocedure);
  if array_length(string_to_array(definition,marker),1) is distinct from 2 then
    raise exception 'Unexpected agenda quorum query';
  end if;
  definition := replace(definition,marker,$change$
    'quorumRule',case when mid=25 and scope<>'folder' then
      coalesce(rule,jsonb_build_object(
        'target',case when scope in ('twoThirds','special') then 'twoThirds' else 'majority' end,
        'proxy',scope<>'election','written',true))
      || jsonb_build_object('direct',case when aid in (31,50,51,52) then 20 else 10 end,'agendaDirect',true)
    else rule end,'quorumScope',scope$change$);

  marker := 'from counts cross join target';
  if array_length(string_to_array(definition,marker),1) is distinct from 2 then
    raise exception 'Unexpected opening query';
  end if;
  execute replace(definition,marker,$change$|| case when mid=25 and scope='folder'
      then '{"officerRates":true}'::jsonb else '{}'::jsonb end
  from counts cross join target$change$);

  -- Only the effective rule produced above can lift the legacy special-vote
  -- floor. The meeting settings validator rejects extra fields in saved rules.
  definition := pg_get_functiondef('votecast_private.quorum_met(jsonb)'::regprocedure);
  marker := $m$case when scope in ('twoThirds','special','election') then 20 else 10 end$m$;
  if array_length(string_to_array(definition,marker),1) is distinct from 2 then
    raise exception 'Unexpected direct attendance check';
  end if;
  execute replace(definition,marker,$change$case
      when r->'agendaDirect'='true'::jsonb then 10
      when scope in ('twoThirds','special','election') then 20 else 10 end$change$);
end $migration$;
commit;
