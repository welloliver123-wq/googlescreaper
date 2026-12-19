-- Aplicar uma vez, depois de 003. A origem é uma cópia independente da pesquisa.
begin;
create table maps_private.leads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references maps_private.accounts(uid) on delete cascade,
  identity_key text not null,
  company text not null, contact text not null default '',
  phone text not null default '', email text not null default '', website text not null default '',
  address text not null default '', category text not null default '',
  source text not null default '', maps_link text not null default '',
  stage text not null default 'new' check(stage in ('new','contact','proposal','won','lost')),
  amount numeric(14,2) not null default 0 check(amount>=0),
  follow_up date, next_action text not null default '',
  archived boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(owner_id,identity_key)
);
create index leads_cursor on maps_private.leads(owner_id,id);
create table maps_private.lead_events (
  seq bigint generated always as identity primary key,
  lead_id uuid not null references maps_private.leads(id) on delete cascade,
  event text not null, stage text not null, note text not null default '',
  happened_at timestamptz not null default now()
);
create index events_latest on maps_private.lead_events(lead_id,seq desc);
alter table maps_private.leads enable row level security;
alter table maps_private.lead_events enable row level security;
revoke all on maps_private.leads,maps_private.lead_events from public,anon,authenticated;

-- Não unir filiais com o mesmo telefone e endereços diferentes.
create function maps_private.crm_key(company text,address text,phone text) returns text
language sql immutable set search_path='' as $$
  select lower(regexp_replace(trim(company),'[[:space:]]+',' ','g')) || chr(31) ||
    case when trim(address)<>'' then lower(regexp_replace(trim(address),'[[:space:]]+',' ','g'))
    else regexp_replace(phone,'[^0-9]','','g') end
$$;
revoke all on function maps_private.crm_key(text,text,text) from public,anon,authenticated;

create function public.maps_crm(action text,params jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  item maps_private.leads;
  output jsonb;
  rows_data jsonb;
  source_name text;
  event_name text;
  memo text:=trim(coalesce(params->>'note',''));
  old_stage text;
  cursor_id uuid;
  added int;
  total int;
  k text;
begin
  if not maps_private.can_search(actor) then raise insufficient_privilege; end if;
  if params is null or jsonb_typeof(params)<>'object' or octet_length(params::text)>16000 then
    raise sqlstate 'PT422' using message='invalid';
  end if;
  if action='list' then
    cursor_id:=(params->>'after')::uuid;
    select coalesce(jsonb_agg((to_jsonb(l)-'owner_id'-'identity_key') order by l.id),'[]'::jsonb)
      into output from (select * from maps_private.leads where owner_id=actor
        and (cursor_id is null or id>cursor_id) order by id limit 200) l;
    return output;
  end if;
  if action='import' then
    if jsonb_typeof(params->'indexes') is distinct from 'array' then raise sqlstate 'PT422'; end if;
    total:=jsonb_array_length(params->'indexes');
    if total not between 1 and 600 then raise sqlstate 'PT422'; end if;
    select j.results,j.config->>'name' into rows_data,source_name from maps_private.jobs j
      where j.owner_id=actor and j.id=(params->>'job')::uuid and j.state='ok';
    if not found then raise sqlstate 'PT404'; end if;
    if exists(select from jsonb_array_elements_text(params->'indexes') t(i)
      where i is null or i !~ '^[0-9]{1,3}$' or i::int>=jsonb_array_length(rows_data)) then
      raise sqlstate 'PT422';
    end if;
    with chosen as (
      select r from jsonb_array_elements(rows_data) with ordinality as t(r,n)
      where n-1 in (select i::int from jsonb_array_elements_text(params->'indexes') u(i))
    ), normalized as (
      select left(trim(r->>'title'),180) as company, left(trim(coalesce(r->>'address','')),350) as address,
        left(trim(coalesce(r->>'phone','')),45) as phone,left(coalesce(r->>'category',''),100) as category,
        case when r->>'website' ~* '^https?://' then left(r->>'website',500) else '' end as website,
        case when r->>'link' ~* '^https?://' then left(r->>'link',1000) else '' end as maps_link
      from chosen
    ), created as (
      insert into maps_private.leads(owner_id,identity_key,company,address,phone,category,website,maps_link,source)
        select actor,maps_private.crm_key(company,address,phone),company,address,phone,category,website,maps_link,left(source_name,200)
        from normalized where company<>'' order by company,address,phone
        on conflict (owner_id,identity_key) do nothing returning id,stage
    )
    insert into maps_private.lead_events(lead_id,event,stage) select id,'import',stage from created;
    get diagnostics added=row_count;
    return jsonb_build_object('added',added,'skipped',total-added);
  end if;

  if action in ('history','update','move','archive','restore') then
    select * into item from maps_private.leads where owner_id=actor and id=(params->>'id')::uuid for update;
    if not found then raise sqlstate 'PT404'; end if;
    if action='history' then
      select coalesce(jsonb_agg(to_jsonb(e)-'seq' order by e.seq desc),'[]'::jsonb) into output
        from (select seq,event,stage,note,happened_at from maps_private.lead_events
          where lead_id=item.id order by seq desc limit 100) e;
      return output;
    end if;
    if item.revision is distinct from (params->>'revision')::integer
      or item.archived is distinct from (action='restore') then raise sqlstate 'PT409'; end if;
    old_stage:=item.stage;
  elsif action is distinct from 'create' then raise sqlstate 'PT422';
  end if;

  event_name:=action;
  if action in ('create','update','move') then
    if coalesce(params->>'stage','') not in ('new','contact','proposal','won','lost') then raise sqlstate 'PT422'; end if;
    item.stage:=params->>'stage';
    if action='update' and old_stage<>item.stage then event_name:='move'; end if;
  end if;
  if action in ('create','update') then
    foreach k in array array['company','contact','phone','email','website','address','category','next_action','note'] loop
      if params ? k and jsonb_typeof(params->k)<>'string' then raise sqlstate 'PT422'; end if;
    end loop;
    item.company:=trim(coalesce(params->>'company',''));
    item.contact:=trim(coalesce(params->>'contact',''));
    item.phone:=trim(coalesce(params->>'phone',''));
    item.email:=trim(coalesce(params->>'email',''));
    item.website:=trim(coalesce(params->>'website',''));
    item.address:=trim(coalesce(params->>'address',''));
    item.category:=trim(coalesce(params->>'category',''));
    item.next_action:=trim(coalesce(params->>'next_action',''));
    if length(item.company) not between 1 and 180 or length(item.contact)>120 or length(item.phone)>45
      or length(item.email)>254 or (item.email<>'' and item.email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
      or length(item.website)>500 or (item.website<>'' and item.website !~* '^https?://')
      or length(item.address)>350 or length(item.category)>100 or length(item.next_action)>160
      or length(memo)>1500 or coalesce(params->>'amount','0') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
      or coalesce(params->>'follow_up','') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then raise sqlstate 'PT422'; end if;
    item.amount:=coalesce(params->>'amount','0')::numeric;
    item.follow_up:=nullif(params->>'follow_up','')::date;
    if action='create' or item.source='' then
      item.identity_key:=maps_private.crm_key(item.company,item.address,item.phone);
    end if;
  else
    memo:='';
  end if;
  if action='create' then
    insert into maps_private.leads(owner_id,identity_key,company,contact,phone,email,website,address,category,stage,amount,follow_up,next_action)
      values(actor,item.identity_key,item.company,item.contact,item.phone,item.email,item.website,item.address,item.category,item.stage,item.amount,item.follow_up,item.next_action)
      returning * into item;
  else
    update maps_private.leads l set identity_key=item.identity_key,company=item.company,contact=item.contact,
      phone=item.phone,email=item.email,website=item.website,address=item.address,category=item.category,
      stage=item.stage,amount=item.amount,follow_up=item.follow_up,next_action=item.next_action,
      archived=(action='archive'),revision=l.revision+1,updated_at=now()
      where l.owner_id=actor and l.id=item.id returning * into item;
  end if;
  insert into maps_private.lead_events(lead_id,event,stage,note) values(item.id,event_name,item.stage,memo);
  return to_jsonb(item)-'owner_id'-'identity_key';
exception
  when unique_violation then raise sqlstate 'PT409' using message='duplicate';
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    raise sqlstate 'PT422' using message='invalid';
end $$;
revoke all on function public.maps_crm(text,jsonb) from public,anon,authenticated;
grant execute on function public.maps_crm(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
