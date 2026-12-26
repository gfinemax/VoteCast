begin;
set local lock_timeout='5s';

-- One shared solo ledger, with the authenticated actor and duty on each event.
-- Preserve existing generations, count bases, review sequence and dual isolation.
do $migration$
declare
  reader text := pg_get_functiondef('votecast_private.count_row(votecast_private.count_panels,public.agendas,text,text)'::regprocedure);
  writer text := pg_get_functiondef('votecast_private.count_sheet(integer,text,jsonb)'::regprocedure);
  decision text := replace(pg_get_functiondef('votecast_private.check_count_decision()'::regprocedure),chr(13),'');
  latest text := $old$e.duty=case when solo then 'chair' else 'first' end$old$;
  visibility text := $old$solo and viewer='chair'$old$;
  submission text := $old$p.mode='solo' and duty<>'chair'$old$;
  mode_lock text := $old$e.duty in ('first','second','chair','confirm')$old$;
  solo_guard text := $old$if p.mode='solo' and (not votecast_private.is_panel_chair(p) or votecast_private.operator_role()<>'commission') then$old$;
begin
  if strpos(reader,latest)=0 or array_length(string_to_array(reader,visibility),1)<>3
     or strpos(writer,submission)=0 or strpos(writer,mode_lock)=0
     or strpos(decision,solo_guard)=0 then
    raise exception 'Unexpected VoteCast count function version';
  end if;
  reader := replace(reader,latest,
    $new$((solo and e.duty in ('chair','admin')) or (not solo and e.duty='first'))$new$);
  execute replace(reader,visibility,$new$solo and viewer in ('chair','admin')$new$);

  writer := replace(writer,submission,$new$p.mode='solo' and duty not in ('chair','admin')$new$);
  writer := replace(writer,mode_lock,$new$e.duty in ('first','second','chair','admin','confirm')$new$);
  execute replace(writer,'배정된 입력 위원만 제출할 수 있습니다.',
    '단독 입력은 위원장 또는 관리자, 이중 검산은 배정된 입력 위원만 제출할 수 있습니다.');

  -- The following role check and all original review and quorum checks still apply.
  decision := replace(decision,solo_guard,
    $new$if p.mode='solo' and votecast_private.operator_role() is distinct from 'admin'
        and not votecast_private.is_panel_chair(p) then$new$);
  execute replace(decision,'단독 입력 총회는 배정된 위원장만 확정·취소할 수 있습니다.',
    '단독 입력 총회는 배정된 위원장 또는 관리자만 확정·취소할 수 있습니다.');
end $migration$;
commit;
