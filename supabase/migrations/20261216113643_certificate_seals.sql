-- The default belongs to the organization. Certificates retain the version used when saved.
begin;
set local lock_timeout = '5s';
create table votecast_private.certificate_seals (
  id uuid primary key default gen_random_uuid(),
  image text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index vc_one_default_seal on votecast_private.certificate_seals(is_default) where is_default;
alter table votecast_private.certificate_seals enable row level security;
revoke all on votecast_private.certificate_seals from public, anon, authenticated;

-- Deduplicate the two historical formats without altering results, dates or signatories.
do $move$
declare
  v jsonb; previous jsonb; item record; img text; ref uuid; latest uuid;
begin
  select vote_data::jsonb into strict v from public.system_settings where id=1 for update;
  previous:=v;
  for item in
    select path, certificate from (
      select array['tallyConfirmations',key] as path,value as certificate
        from jsonb_each(coalesce(nullif(v->'tallyConfirmations','null'::jsonb),'{}'))
      union all select array['tallyConfirmation'], v->'tallyConfirmation'
    ) as saved where jsonb_typeof(certificate)='object' and certificate ? 'sealImage'
    order by coalesce(certificate->>'confirmedAt',''),path
  loop
    img:=nullif(item.certificate->>'sealImage','');
    ref:=null;
    if img is not null then
      select id into ref from votecast_private.certificate_seals where image=img;
      if ref is null then
        insert into votecast_private.certificate_seals(image) values(img) returning id into ref;
      end if;
      latest:=ref;
    end if;
    v:=jsonb_set(v,item.path,(item.certificate-'sealImage') || jsonb_build_object('sealId',ref));
  end loop;
  if latest is not null then
    update votecast_private.certificate_seals set is_default=true where id=latest;
  end if;
  if v is distinct from previous then
    v:=jsonb_set(v,'{__syncVersion}',to_jsonb(greatest(coalesce((v->>'__syncVersion')::bigint,0)+1,
      floor(extract(epoch from clock_timestamp())*1000)::bigint)));
    update public.system_settings set vote_data=v where id=1;
  end if;
end $move$;

-- Serialize with certificate saves. Unused drafts can be discarded, but archived seals
-- referenced by an existing certificate remain available for reprinting.
create function votecast_private.prune_seals(v jsonb) returns void
language sql security invoker set search_path = ''
as $$
  delete from votecast_private.certificate_seals s
  where not s.is_default and s.id::text is distinct from v#>>'{tallyConfirmation,sealId}'
    and not exists(select from jsonb_each(coalesce(nullif(v->'tallyConfirmations','null'::jsonb),'{}')) c
      where c.value->>'sealId'=s.id::text)
$$;
revoke execute on function votecast_private.prune_seals(jsonb) from public,anon,authenticated;

create function votecast_private.certificate_seal(p_action text,p_expected_id uuid,p_image text,p_saved_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  current_id uuid; current_img text; saved_img text; cfg jsonb; binary_image bytea; mime text;
begin
  if auth.uid() is null or votecast_private.operator_role() <> 'admin' then
    raise exception '관리자만 직인을 관리할 수 있습니다.' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('read','status','save','delete') then
    raise exception '직인 관리 요청을 확인하세요.';
  end if;
  if p_action in ('save','delete') then
    select vote_data::jsonb into strict cfg from public.system_settings where id=1 for update;
  end if;
  select id,image into current_id,current_img from votecast_private.certificate_seals where is_default;
  if p_action='status' then return jsonb_build_object('id',current_id); end if;
  if p_action in ('save','delete') then
    if current_id is distinct from p_expected_id then
      raise exception '다른 창에서 기본 직인이 변경되었습니다. 다시 불러온 후 확인하세요.' using errcode='VC001';
    end if;
    if p_action='save' then
      if p_image is null or length(p_image)>4194350 or p_image !~ '^data:image/(png|jpeg|webp);base64,' then
        raise exception '3MB 이하의 PNG, JPG, WebP 직인을 선택하세요.';
      end if;
      mime:=split_part(p_image,';',1);
      binary_image:=decode(substr(p_image,strpos(p_image,',')+1),'base64');
      if octet_length(binary_image) not between 16 and 3145728 or not (
        (mime='data:image/png' and substr(binary_image,1,8)=decode('89504e470d0a1a0a','hex'))
        or (mime='data:image/jpeg' and substr(binary_image,1,3)=decode('ffd8ff','hex'))
        or (mime='data:image/webp' and substr(binary_image,1,4)=decode('52494646','hex')
          and substr(binary_image,9,4)=decode('57454250','hex'))
      ) then raise exception '직인 이미지 형식을 확인하세요.'; end if;
    end if;
    update votecast_private.certificate_seals set is_default=false where is_default;
    current_id:=null;
    current_img:=null;
    if p_action='save' then
      select id into current_id from votecast_private.certificate_seals where image=p_image;
      if current_id is null then
        insert into votecast_private.certificate_seals(image,is_default) values(p_image,true) returning id into current_id;
      else
        update votecast_private.certificate_seals set is_default=true where id=current_id;
      end if;
      current_img:=p_image;
    end if;
    perform votecast_private.prune_seals(cfg);
  end if;
  if p_saved_id is not null and p_saved_id is distinct from current_id then
    select image into saved_img from votecast_private.certificate_seals where id=p_saved_id;
    if saved_img is null then raise exception '저장된 확인서의 직인을 찾을 수 없습니다. 다시 불러오세요.'; end if;
  end if;
  return jsonb_build_object('id',current_id,'image',current_img,'savedImage',saved_img);
end $$;

create function public.votecast_certificate_seal(p_action text,p_expected_id uuid default null,
  p_image text default null,p_saved_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select votecast_private.certificate_seal(p_action,p_expected_id,p_image,p_saved_id) $$;
revoke execute on function public.votecast_certificate_seal(text,uuid,text,uuid),
  votecast_private.certificate_seal(text,uuid,text,uuid) from public,anon;
grant execute on function public.votecast_certificate_seal(text,uuid,text,uuid),
  votecast_private.certificate_seal(text,uuid,text,uuid) to authenticated;

-- Reject old clients embedding an image in shared settings and stale references.
create function votecast_private.guard_seal_references() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v jsonb:=new.vote_data::jsonb; prior jsonb:=old.vote_data::jsonb; cert jsonb;
begin
  if v->'tallyConfirmations' is not distinct from prior->'tallyConfirmations'
     and v->'tallyConfirmation' is not distinct from prior->'tallyConfirmation' then return new; end if;
  if auth.uid() is null or votecast_private.operator_role() <> 'admin' then
    raise exception '관리자만 확인서를 저장할 수 있습니다.' using errcode='42501';
  end if;
  for cert in select value from jsonb_each(coalesce(nullif(v->'tallyConfirmations','null'::jsonb),'{}'))
    union all select v->'tallyConfirmation'
  loop
    if cert ? 'sealImage' or (cert->>'sealId' is not null and not exists(
      select from votecast_private.certificate_seals where id::text=cert->>'sealId'
    )) then raise exception '직인 설정이 변경되었습니다. 새로고침 후 다시 저장하세요.'; end if;
  end loop;
  perform votecast_private.prune_seals(v);
  return new;
end $$;
revoke execute on function votecast_private.guard_seal_references() from public,anon,authenticated;
create trigger vc_guard_seal_references before update of vote_data on public.system_settings
  for each row execute function votecast_private.guard_seal_references();
notify pgrst, 'reload schema';
commit;
