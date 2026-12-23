-- A device approval belongs to one meeting. Only admin revocation, replacement
-- or deletion clears it. Invitations and outstanding challenges remain short lived.
begin;
set local lock_timeout = '5s';

-- Use an infinite deadline only for approved devices. NULL still means disconnected.
create function desk_private.clear_unapproved(mid integer)
returns void language sql security invoker set search_path='' as $$
  update desk_private.accounts set invite_hash=null, session_hash=null, challenge=null, device=null,
    expires=null, seen=null, version=gen_random_uuid()
    where meeting=mid and isfinite(expires)
$$;
revoke all on function desk_private.clear_unapproved(integer) from public,anon,authenticated;

do $migration$
declare
  manage text := replace(pg_get_functiondef('votecast_private.desks(text,integer,uuid,uuid,jsonb)'::regprocedure),chr(13),'');
  request_body text := replace(pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure),chr(13),'');
  maintenance text := pg_get_functiondef('votecast_private.meeting_maintenance(text,integer,text,text,text,uuid)'::regprocedure);
  on_close text := pg_get_functiondef('desk_private.on_close()'::regprocedure);
  deadline text := $sql$challenge=null,expires=clock_timestamp()+interval '12 hours'$sql$;
  revoke_device text := $sql$if p_action='logout' then
    perform desk_private.disconnect(mid,a.id);
    return jsonb_build_object('status','ended');
  end if;$sql$;
  waiting_gate text := $sql$if active_id is distinct from mid or cfg->'meetingAdmissionStatus'->>mid::text is distinct from 'open' then
    return info || jsonb_build_object('status','waiting');$sql$;
begin
  if strpos(manage,deadline)=0 or strpos(manage,$sql$'canPreissue',true$sql$)=0
     or strpos(manage,$sql$'expires',d.expires$sql$)=0
     or strpos(request_body,revoke_device)=0 or strpos(request_body,waiting_gate)=0
     or strpos(request_body,waiting_gate)>strpos(request_body,$sql$if is_save or p_action='detail' then$sql$)
     or strpos(on_close,'desk_private.disconnect(old.active_meeting_id::int)')=0
     or strpos(maintenance,'desk_private.disconnect(p_meeting)')=0 then
    raise exception 'Unexpected desk functions. Verify QR preparation and meeting maintenance migrations.';
  end if;

  -- Preserve the one-use claim, the approval challenge, account versions and
  -- admin disconnect/reissue logic. Do not expose Infinity as a JS date.
  manage := replace(manage,deadline,$sql$challenge=null,expires='infinity'::timestamptz$sql$);
  manage := replace(manage,$sql$'expires',d.expires$sql$,$sql$'expires',nullif(d.expires,'infinity'::timestamptz)$sql$);
  execute replace(manage,$sql$'canPreissue',true$sql$,
    $sql$'canPreissue',true,'persistentApproval',true,'activeMeetingId',active_id$sql$);
  request_body := replace(request_body,revoke_device,$sql$if p_action='logout' then return null; end if;$sql$);
  execute replace(request_body,$sql$'expires',a.expires$sql$,$sql$'expires',nullif(a.expires,'infinity'::timestamptz)$sql$);
  execute replace(on_close,'desk_private.disconnect(old.active_meeting_id::int)','desk_private.clear_unapproved(old.active_meeting_id::int)');
  execute replace(maintenance,'desk_private.disconnect(p_meeting)','desk_private.clear_unapproved(p_meeting)');
end $migration$;

-- Serialize migration with admin approval, close and revocation. Never revive a
-- timed-out session, promote a challenge, or change the identity of an approved device.
select 1 from public.system_settings where id=1 for update;
lock table desk_private.accounts in share row exclusive mode;
update desk_private.accounts set expires='infinity'::timestamptz
  where session_hash is not null and invite_hash is null and challenge is null
    and isfinite(expires) and expires>clock_timestamp();
notify pgrst,'reload schema';
commit;
