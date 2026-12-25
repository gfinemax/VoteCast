begin;
set local lock_timeout='5s';

-- Keep the admission guards and event log, including reasons from older clients.
do $migration$
declare
  core text := replace(pg_get_functiondef('votecast_private.apply_admission(text,integer,integer,text,boolean,boolean,text,jsonb,jsonb,text)'::regprocedure),chr(13),'');
  required_reason text := $old$      if jsonb_typeof(paper->'reason') is distinct from 'string' or (paper->>'reason') !~ '[^[:space:]]' or length(btrim(paper->>'reason')) not between 1 and 200 then
        raise exception '접수 변경·취소 사유를 입력하세요.';
      end if;
      correction:=btrim(paper->>'reason');$old$;
begin
  if strpos(core,required_reason)=0 or strpos(core,'insert into votecast_private.admission_events')=0 then
    raise exception 'Unexpected admission function. Verify attendance_only_desk first.';
  end if;
  execute replace(core,required_reason,$new$      if jsonb_typeof(paper->'reason')='string' and (paper->>'reason') ~ '[^[:space:]]'
          and length(btrim(paper->>'reason')) between 1 and 200 then
        correction:=btrim(paper->>'reason');
      end if;$new$);
end $migration$;
commit;
