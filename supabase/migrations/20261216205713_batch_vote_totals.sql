begin;
set local lock_timeout = '5s';

-- Do not overwrite changes to the vote rules made outside these migrations.
do $guard$
begin
  if not exists (select from pg_proc where oid='votecast_private.totals(bigint)'::regprocedure
                 and md5(replace(prosrc,chr(13),''))='df3e0989b1f18770e997f0c1f4399fab') then
    raise exception 'Review the installed vote rules before changing the aggregate query.';
  end if;
end $guard$;

-- Compute the fixed columns used by legacy reports in one pass. The decision
-- guard still validates each snapshot against votecast_private.totals.
create or replace function votecast_private.refresh_vote_counts(mid integer, changed bigint[])
returns void language plpgsql security invoker set search_path = ''
as $$
declare targets bigint[];
begin
  -- Keep the same lock order as admission and counting, even for unchanged rows.
  select array_agg(id) into targets from (
    select a.id from public.agendas a
    where a.type <> 'folder' and (changed is null or a.id = any(changed))
      and votecast_private.meeting_for(a.id) = mid
    order by a.id for update
  ) locked;
  if targets is null then return; end if;

  with eligible as materialized (
    select r.member_id, att.type, att.has_election
    from public.system_settings s
    cross join lateral votecast_private.roster(mid, s.vote_data::jsonb) r
    join public.attendance att on att.meeting_id = mid and att.member_id = r.member_id
    where s.id = 1
  ), fixed as (
    select w.agenda_id, false as election, w.choice
    from public.written_votes w join eligible e on e.member_id = w.member_id
    where w.meeting_id = mid and w.agenda_id = any(targets) and e.type = 'written'
    union all
    select v.agenda_id, true, v.choice
    from public.mail_election_votes v join eligible e on e.member_id = v.member_id
    where v.meeting_id = mid and v.agenda_id = any(targets)
      and e.has_election and e.type is distinct from 'direct'
  ), counts as (
    select a.id, a.type = 'election' as election,
      count(*) filter (where f.choice = 'yes')::int as y,
      count(*) filter (where f.choice = 'no')::int as n,
      count(*) filter (where f.choice = 'abstain')::int as ab
    from public.agendas a left join fixed f
      on a.id = f.agenda_id and f.election = (a.type = 'election')
    where a.id = any(targets) group by a.id, a.type
  ), totals as (
    select id, case when election then 0 else y end as wy,
      case when election then 0 else n end as wn,
      case when election then 0 else ab end as wa, y, n, ab
    from counts
  )
  update public.agendas a set written_yes = t.wy, written_no = t.wn, written_abstain = t.wa,
    votes_yes = a.onsite_yes + t.y, votes_no = a.onsite_no + t.n, votes_abstain = a.onsite_abstain + t.ab
  from totals t where a.id = t.id
    and (a.written_yes,a.written_no,a.written_abstain,a.votes_yes,a.votes_no,a.votes_abstain)
    is distinct from (t.wy,t.wn,t.wa,a.onsite_yes+t.y,a.onsite_no+t.n,a.onsite_abstain+t.ab);
end $$;
revoke execute on function votecast_private.refresh_vote_counts(integer,bigint[]) from public,anon,authenticated;
commit;
