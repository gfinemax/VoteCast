-- Duty labels are presentation metadata. QR access and event ownership still use
-- the existing account id and approval, never the assignment.
begin;
set local lock_timeout = '5s';

alter table desk_private.accounts add column assignment text not null default 'desk'
    check (assignment in ('desk','election','management'));

do $migration$
declare
  manage text := replace(pg_get_functiondef('votecast_private.desks(text,integer,uuid,uuid,jsonb)'::regprocedure),chr(13),'');
  request_body text := pg_get_functiondef('desk_private.request(text,text,jsonb)'::regprocedure);
  original text := $old$if p_action='create' then
    if jsonb_typeof(p_labels) is distinct from 'array' or jsonb_array_length(p_labels) not between 1 and 20 then
      raise exception '한 번에 1~20개의 계정을 등록하세요.';
    end if;
    for item in select value from jsonb_array_elements(p_labels) loop
      label_input:=btrim(item#>>'{}');
      if jsonb_typeof(item)<>'string' or char_length(label_input) not between 1 and 40 then raise exception '계정 이름은 1~40자입니다.'; end if;
      insert into desk_private.accounts(meeting,label) values(p_mid,label_input);
    end loop;$old$;
  updated text := $new$if p_action in ('create','edit') then
    if jsonb_typeof(p_labels) is distinct from 'array' or jsonb_array_length(p_labels) not between 1 and 20
       or (p_action='edit' and jsonb_array_length(p_labels)<>1) then
      raise exception '등록은 1~20개, 수정은 한 계정씩 가능합니다.';
    end if;
    for item in select value from jsonb_array_elements(p_labels) loop
      -- Accept the original string array from open admin tabs.
      if p_action='create' and jsonb_typeof(item)='string' then
        item:=jsonb_build_object('label',item,'assignment','desk');
      end if;
      label_input:=btrim(item->>'label');
      if jsonb_typeof(item->'label') is distinct from 'string' or char_length(label_input) not between 1 and 40
         or label_input !~ '[^[:space:]]' or label_input ~ '[[:cntrl:]]' then
        raise exception '계정 이름은 1~40자입니다.';
      end if;
      if coalesce(item->>'assignment','') not in ('desk','election','management') then
        raise exception '담당을 선택하세요.';
      end if;
      if p_action='create' then
        insert into desk_private.accounts(meeting,label,assignment) values(p_mid,label_input,item->>'assignment');
      else
        update desk_private.accounts set label=label_input,assignment=item->>'assignment',version=gen_random_uuid()
          where meeting=p_mid and id=p_id and version=p_version;
        if not found then raise exception '계정 상태가 변경되었습니다. 최신 목록에서 다시 수정하세요.'; end if;
      end if;
    end loop;$new$;
begin
  if strpos(manage,original)=0 or strpos(manage,$q$'label',d.label$q$)=0
     or strpos(request_body,$q$'label',a.label$q$)=0 then
    raise exception 'Unexpected desk profile functions';
  end if;
  manage:=replace(manage,original,updated);
  execute replace(manage,$q$'label',d.label$q$,$q$'label',d.label,'assignment',d.assignment$q$);
  execute replace(request_body,$q$'label',a.label$q$,$q$'label',a.label,'assignment',a.assignment$q$);
end $migration$;

commit;
