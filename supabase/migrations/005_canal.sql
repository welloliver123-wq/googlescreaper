-- Pareamento entre a conta logada e o conector local. Nenhum QR ou conversa no banco.
begin;
alter table maps_private.leads add column tags text[] not null default '{}';
create table maps_private.channel_keys(
  digest bytea primary key,
  owner_id uuid not null references maps_private.accounts(uid) on delete cascade,
  issued boolean not null,
  expires timestamptz not null
);
create index channel_expiration on maps_private.channel_keys(expires);
create table maps_private.channel_receipts(
  owner_id uuid not null references maps_private.accounts(uid) on delete cascade,
  reference uuid not null,
  primary key(owner_id,reference)
);
alter table maps_private.channel_keys enable row level security;
alter table maps_private.channel_receipts enable row level security;
revoke all on maps_private.channel_keys,maps_private.channel_receipts from public,anon,authenticated;
create function public.maps_channel(action text,params jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  secret text;
  digest_value bytea;
  dest_phone text;
  title text;
  dest text;
  taglist text[];
  target maps_private.leads;
begin
  if jsonb_typeof(params) is distinct from 'object' or octet_length(params::text)>4096 then raise sqlstate 'PT422'; end if;
  if action='issue' then
    actor:=auth.uid();
    if not maps_private.can_search(actor) then raise insufficient_privilege; end if;
    delete from maps_private.channel_keys where expires<now();
    delete from maps_private.channel_keys where owner_id=actor and issued and expires<now()+interval '1 minute';
    if (select count(*) from maps_private.channel_keys where owner_id=actor and issued)>=20 then raise sqlstate 'PT429'; end if;
  else
    if not exists(select from maps_private.accounts where uid=auth.uid() and kind='worker') then
      raise insufficient_privilege;
    end if;
    digest_value:=sha256(convert_to(params->>'key','UTF8'));
    if action='exchange' then
      delete from maps_private.channel_keys where digest=digest_value and issued and expires>now() returning owner_id into actor;
    else
      select owner_id into actor from maps_private.channel_keys where digest=digest_value and not issued and expires>now();
    end if;
    if actor is null or not maps_private.can_search(actor) then raise insufficient_privilege; end if;
  end if;
  if action in ('issue','exchange') then
    secret:=gen_random_uuid()::text||gen_random_uuid()::text;
    insert into maps_private.channel_keys values(sha256(convert_to(secret,'UTF8')),actor,action='issue',
      now()+case when action='issue' then interval '90 seconds' else interval '24 hours' end);
    if action='issue' then return jsonb_build_object('code',secret); end if;
    return jsonb_build_object('user',actor,'key',secret);
  elsif action='check' then return 'true'::jsonb;
  elsif action='revoke' then
    delete from maps_private.channel_keys where digest=digest_value;
    return 'true'::jsonb;
  elsif action='receipt' then
    dest_phone:=params->>'phone';
    title:=left(trim(coalesce(nullif(params->>'name',''),dest_phone)),180);
    dest:=nullif(params->>'stage','');
    if dest_phone is null or dest_phone !~ '^[1-9][0-9]{7,14}$' or coalesce(params->>'ref','')='' or title=''
      or (dest is not null and dest not in ('new','contact','proposal','won','lost'))
      or jsonb_typeof(params->'tags') is distinct from 'array' then raise sqlstate 'PT422'; end if;
    select coalesce(array_agg(distinct left(trim(v),36)),'{}') into taglist
      from jsonb_array_elements_text(params->'tags') t(v) where trim(v)<>'';
    if cardinality(taglist)>10 then raise sqlstate 'PT422'; end if;
    insert into maps_private.channel_receipts values(actor,(params->>'ref')::uuid)
      on conflict do nothing;
    if not found then return 'true'::jsonb; end if;
    select * into target from maps_private.leads l where owner_id=actor and
      (case when nullif(params->>'lead','') is not null then l.id=(params->>'lead')::uuid else
        regexp_replace(l.phone,'[^0-9]','','g') in (dest_phone,case when left(dest_phone,2)='55' then substr(dest_phone,3) else dest_phone end) end)
      order by archived,updated_at desc limit 1 for update;
    if found then
      if target.archived or regexp_replace(target.phone,'[^0-9]','','g') not in
        (dest_phone,case when left(dest_phone,2)='55' then substr(dest_phone,3) else dest_phone end) then return 'true'::jsonb; end if;
      update maps_private.leads l set stage=coalesce(dest,l.stage),
        tags=array(select distinct v from unnest(l.tags||taglist) v order by v limit 50),
        revision=l.revision+1,updated_at=now()
        where id=target.id and owner_id=actor returning * into target;
    elsif params->'create'='true'::jsonb and nullif(params->>'lead','') is null then
      insert into maps_private.leads(owner_id,identity_key,company,phone,stage,tags)
        values(actor,maps_private.crm_key(title,'',dest_phone),title,'+'||dest_phone,coalesce(dest,'contact'),taglist)
        on conflict do nothing returning * into target;
      if not found then return 'true'::jsonb; end if;
    else return 'true'::jsonb;
    end if;
    insert into maps_private.lead_events(lead_id,event,stage,note)
      values(target.id,'whatsapp',target.stage,'Envio pelo WhatsApp · '||left(coalesce(params->>'campaign',''),100));
    return 'true'::jsonb;
  end if;
  raise sqlstate 'PT422';
exception when invalid_text_representation then raise sqlstate 'PT422';
end $$;
revoke all on function public.maps_channel(text,jsonb) from public,anon,authenticated;
grant execute on function public.maps_channel(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
