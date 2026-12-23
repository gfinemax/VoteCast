-- Allow fresh invitations after closing. Closing an active meeting still
-- revokes its previous invitations and sessions via vc_close_desks.
begin;
set local lock_timeout = '5s';
do $migration$
declare
  manage text := replace(pg_get_functiondef('votecast_private.desks(text,integer,uuid,uuid,jsonb)'::regprocedure),chr(13),'');
  request_body text := replace(pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure),chr(13),'');
  issue_block text := $sql$if cfg->'meetingAdmissionStatus'->>p_mid::text='closed' then raise exception '접수 마감 상태입니다. 접수를 재개한 뒤 발급하세요.'; end if;$sql$;
  closed_block text := $sql$if not found or cfg->'meetingAdmissionStatus'->>mid::text='closed' then return null; end if;$sql$;
  response_start text := $sql$return jsonb_build_object('meetings',coalesce(meetings,'[]')$sql$;
  waiting_gate text := $sql$if active_id is distinct from mid or cfg->'meetingAdmissionStatus'->>mid::text is distinct from 'open' then
    return info || jsonb_build_object('status','waiting');$sql$;
begin
  -- Keep later changes to the ballot fields and the existing function grants.
  if strpos(manage,issue_block)=0 or strpos(manage,response_start)=0
     or strpos(request_body,closed_block)=0 or strpos(request_body,waiting_gate)=0
     or strpos(request_body,waiting_gate) > strpos(request_body, $sql$if is_save or p_action='detail' then$sql$)
     or not exists (select from pg_trigger where tgrelid='public.system_settings'::regclass
                    and tgname='vc_close_desks' and tgenabled in ('O','A')) then
    raise exception 'Unexpected VoteCast desk workflow. Check the desk migration before enabling QR preparation.';
  end if;
  manage := replace(manage, issue_block, '');
  execute replace(manage, response_start,
    $sql$return jsonb_build_object('canPreissue',true,'meetings',coalesce(meetings,'[]')$sql$);
  -- A closed meeting now uses the same waiting response as a not-yet-open
  -- meeting. No roster, details or writes until this exact meeting opens.
  execute replace(request_body, closed_block, 'if not found then return null; end if;');
end $migration$;
notify pgrst,'reload schema';
commit;
