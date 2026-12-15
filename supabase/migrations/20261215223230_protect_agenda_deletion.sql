-- Apply after manage_votecast_operators. Only the PIN-checked RPC may delete agendas.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
do $$
begin
  if to_regprocedure('extensions.crypt(text,text)') is null then
    raise exception 'pgcrypto must be installed in the extensions schema.';
  end if;
end $$;

create table votecast_private.deletion_pin (
  singleton boolean primary key default true check (singleton),
  pin_hash text,
  failures integer not null default 0,
  locked_until timestamptz
);
insert into votecast_private.deletion_pin default values;
revoke all on votecast_private.deletion_pin from public, anon, authenticated;
alter table votecast_private.deletion_pin enable row level security;
revoke delete on public.agendas from public, anon, authenticated;
create policy vc_no_direct_delete on public.agendas as restrictive for delete to authenticated using (false);

create function votecast_private.agenda_deletion(
  p_action text, p_pin text, p_new_pin text, p_id bigint, p_revision bigint, p_title text
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  secret votecast_private.deletion_pin%rowtype;
begin
  if auth.uid() is null or votecast_private.operator_role() <> 'admin' then
    raise exception '관리자 권한이 필요합니다.' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('status','setup','change','delete') then
    raise exception '지원하지 않는 작업입니다.';
  end if;

  -- Serialize setup, failed attempts, rotation and deletion across all admin devices.
  select * into strict secret from votecast_private.deletion_pin where singleton for update;
  if secret.locked_until > clock_timestamp() then return 'locked'; end if;
  if p_action = 'status' then
    return case when secret.pin_hash is null then 'unset' else 'ready' end;
  end if;
  if p_action in ('setup','change') and (p_new_pin is null or p_new_pin !~ '^[0-9]{4}$') then
    return 'invalid';
  end if;
  if p_action = 'setup' then
    if secret.pin_hash is not null then return 'already_set'; end if;
  else
    if secret.pin_hash is null then return 'unset'; end if;
    if p_pin is null or p_pin !~ '^[0-9]{4}$' then return 'invalid'; end if;
    if extensions.crypt(p_pin, secret.pin_hash) is distinct from secret.pin_hash then
      -- Return a result rather than raising an exception so the counter is committed.
      update votecast_private.deletion_pin
      set failures = (failures + 1) % 5,
          locked_until = case when failures >= 4 then clock_timestamp() + interval '5 minutes' end
      where singleton;
      return case when secret.failures >= 4 then 'locked' else 'incorrect' end;
    end if;
  end if;

  if p_action in ('setup','change') then
    update votecast_private.deletion_pin
      set pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf', 10)),
          failures = 0, locked_until = null
      where singleton;
    return 'saved';
  end if;

  update votecast_private.deletion_pin set failures = 0, locked_until = null where singleton;
  delete from public.agendas
    where id = p_id and vote_revision = p_revision and title is not distinct from p_title;
  if not found then return 'stale'; end if;
  return 'deleted';
end $$;

create function public.votecast_agenda_deletion(
  p_action text, p_pin text default null, p_new_pin text default null,
  p_id bigint default null, p_revision bigint default null, p_title text default null
) returns text language sql security invoker set search_path = ''
as $$ select votecast_private.agenda_deletion(p_action,p_pin,p_new_pin,p_id,p_revision,p_title) $$;

revoke execute on function votecast_private.agenda_deletion(text,text,text,bigint,bigint,text),
  public.votecast_agenda_deletion(text,text,text,bigint,bigint,text) from public, anon;
grant execute on function votecast_private.agenda_deletion(text,text,text,bigint,bigint,text),
  public.votecast_agenda_deletion(text,text,text,bigint,bigint,text) to authenticated;
commit;
