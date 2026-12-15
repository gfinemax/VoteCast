-- Apply after 20261215135251_protect_votecast.sql. Bootstrap the first admin separately.
begin;

-- The old token must stop authorizing requests as soon as the stored role changes.
create or replace function votecast_private.operator_role() returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select u.raw_app_meta_data->>'votecast_role' from auth.users u
    where u.id = auth.uid() and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and u.raw_app_meta_data->>'votecast_role' = auth.jwt()->'app_metadata'->>'votecast_role'
  ), '')
$$;

-- The original Storage policies check the JWT directly, including for anon.
-- Keep them and require a current admin role for authenticated writes too.
do $$
declare
  guard text := $expr$bucket_id not in ('bgm-files','agenda-materials')
    or (select votecast_private.operator_role()) = 'admin'$expr$;
begin
  if to_regclass('storage.objects') is not null then
    execute format('create policy vc_current_upload on storage.objects as restrictive for insert to authenticated with check (%s)', guard);
    execute format('create policy vc_current_replace on storage.objects as restrictive for update to authenticated using (%s) with check (%s)', guard, guard);
    execute format('create policy vc_current_remove on storage.objects as restrictive for delete to authenticated using (%s)', guard);
  end if;
end $$;

-- List assigned operators, or look up an exact email before granting a role.
create function votecast_private.operators(p_email text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare result jsonb;
begin
  if auth.uid() is null or votecast_private.operator_role() <> 'admin' then
    raise exception '관리자 권한이 필요합니다.' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', u.email, 'role', u.raw_app_meta_data->>'votecast_role',
      'self', u.id = auth.uid(), 'verified', u.email_confirmed_at is not null
    ) order by (u.id = auth.uid()) desc, u.email, u.id), '[]'::jsonb)
  into result
  from auth.users u
  where u.deleted_at is null and (
    (p_email is null and u.raw_app_meta_data->>'votecast_role' is not null)
    or (p_email is not null and lower(u.email) = lower(btrim(p_email)) and btrim(p_email) <> '')
  );
  return result;
end $$;

create function votecast_private.set_operator_role(
  p_id uuid, p_email text, p_expected_role text, p_role text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or votecast_private.operator_role() <> 'admin' then
    raise exception '관리자 권한이 필요합니다.' using errcode='42501';
  end if;
  if actor = p_id then
    raise exception '본인의 관리자 권한은 변경할 수 없습니다.';
  end if;
  if p_role is not null and p_role not in ('admin','commission','checkin','projector') then
    raise exception '지원하지 않는 역할입니다.';
  end if;
  if p_role is not distinct from p_expected_role then
    raise exception '현재와 다른 역할을 선택해 주세요.';
  end if;

  -- Serialize overlapping changes in UUID order. Two admins cannot revoke each other.
  perform 1 from auth.users where id in (actor, p_id) order by id for update;
  if votecast_private.operator_role() <> 'admin' then
    raise exception '관리자 권한이 필요합니다.' using errcode='42501';
  end if;
  update auth.users u
  set raw_app_meta_data = case
        when p_role is null then u.raw_app_meta_data - 'votecast_role'
        else coalesce(u.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('votecast_role', p_role)
      end,
      updated_at = now()
  where u.id = p_id and u.email is not distinct from p_email and u.deleted_at is null
    and (u.raw_app_meta_data->>'votecast_role') is not distinct from p_expected_role
    and (p_role is null or (u.email_confirmed_at is not null and nullif(u.email,'') is not null
      and (u.banned_until is null or u.banned_until <= now())));
  if not found then
    raise exception '계정이나 역할이 변경됐거나 사용할 수 없는 계정입니다. 목록을 새로고침해 주세요.';
  end if;
end $$;

create function public.votecast_operators(p_email text default null) returns jsonb
language sql stable security invoker set search_path = ''
as $$ select votecast_private.operators(p_email) $$;

create function public.votecast_set_operator_role(
  p_id uuid, p_email text, p_expected_role text, p_role text
) returns void
language sql security invoker set search_path = ''
as $$ select votecast_private.set_operator_role(p_id, p_email, p_expected_role, p_role) $$;

revoke execute on function votecast_private.operator_role(), votecast_private.operators(text),
  votecast_private.set_operator_role(uuid,text,text,text), public.votecast_operators(text),
  public.votecast_set_operator_role(uuid,text,text,text) from public, anon;
grant execute on function votecast_private.operator_role(), votecast_private.operators(text),
  votecast_private.set_operator_role(uuid,text,text,text), public.votecast_operators(text),
  public.votecast_set_operator_role(uuid,text,text,text) to authenticated;
commit;
