-- Only the document RPC builds a certificate from the locked agenda snapshots.
-- Keep direct updates, manual adjustments and chair-only decision guards intact.
begin;
set local lock_timeout='5s';
do $migration$
declare
  guard text:=pg_get_functiondef('votecast_private.check_count_settings()'::regprocedure);
  writer text:=pg_get_functiondef('public.votecast_committee_document(integer,text,jsonb)'::regprocedure);
  restriction text:=$match$if p.mode='solo' and not votecast_private.is_panel_chair(p)$match$;
  anchor text:=$match$doc:=doc || jsonb_build_object('documentNumber',revision);$match$;
begin
  -- The dashboard may already have applied this change before migration sync.
  if strpos(guard,$match$tg_argv[0]='document' and auth.uid() is not null$match$)>0
     and strpos(writer,$match$elsif p_data ? 'sealId' then$match$)>0 then
    return;
  end if;
  if strpos(guard,restriction)=0 or strpos(writer,anchor)=0 then
    raise exception 'Unexpected committee workflow version';
  end if;
  execute replace(guard,restriction,restriction || $patch$
          and not (tg_argv[0]='document' and auth.uid() is not null
                   and coalesce(votecast_private.operator_role(),'')='admin')$patch$);
  execute replace(writer,anchor,anchor || $patch$
  if p_action='certificate' and votecast_private.operator_role()='admin'
      and exists(select from votecast_private.count_panels cp where cp.mid=p_mid and cp.mode='solo') then
    -- Keep a previously selected seal. For first issue, verify the default
    -- shown in the admin preview against the current one before attaching it.
    if v#>>array['tallyConfirmations',mid,'confirmedAt'] is not null then
      doc:=doc || jsonb_build_object('sealId',v#>>array['tallyConfirmations',mid,'sealId']);
    elsif p_data ? 'sealId' then
      if p_data->>'sealId' is distinct from
          (select s.id::text from votecast_private.certificate_seals s where s.is_default) then
        raise exception '기본 직인이 변경되었습니다. 직인을 다시 불러오세요.';
      end if;
      doc:=doc || jsonb_build_object('sealId',p_data->>'sealId');
    end if;
    doc:=jsonb_set(doc,'{meetingDetails}',(doc->'meetingDetails') ||
      jsonb_strip_nulls(jsonb_build_object('title',nullif(trim(p_data->>'title'),''),
        'certificateDate',nullif(trim(p_data->>'certificateDate'),''))));
  end if;
  $patch$);
end $migration$;
commit;
