-- Instalar uma vez no SQL Editor de um projeto dedicado.
begin;
create schema maps_private;
revoke all on schema maps_private from public, anon, authenticated;
create table maps_private.accounts (
  uid uuid primary key references auth.users(id) on delete cascade,
  kind text not null check (kind in ('owner','worker'))
);
create table maps_private.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references maps_private.accounts(uid) on delete cascade,
  created_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','working','ok','failed')),
  config jsonb not null,
  claimed_by uuid, lease uuid, deadline timestamptz,
  results jsonb
);
create index jobs_owner_date on maps_private.jobs(owner_id,created_at desc);
create index jobs_pending on maps_private.jobs(created_at) where state='pending';
create table maps_private.quota (
  owner_id uuid primary key references maps_private.accounts(uid) on delete cascade,
  started timestamptz not null, n integer not null
);
-- Sem acesso direto, inclusive pela Data API. As rotinas abaixo checam auth.uid().
alter table maps_private.accounts enable row level security;
alter table maps_private.jobs enable row level security;
alter table maps_private.quota enable row level security;
revoke all on all tables in schema maps_private from public, anon, authenticated;

create function public.maps_jobs(action text, job_id uuid default null, params jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  item maps_private.jobs;
  k text;
  output jsonb;
  num integer;
begin
  if not exists(select from maps_private.accounts where uid=actor and kind='owner') then
    raise insufficient_privilege;
  end if;
  if action='session' then return 'true'::jsonb; end if;
  if action='create' then
    if params is null or jsonb_typeof(params)<>'object' or octet_length(params::text)>4096
      or not (params ?& array['name','keywords','lang','lat','lon','zoom','depth','radius','max_time'])
      or params - array['name','keywords','lang','lat','lon','zoom','depth','radius','max_time','email','fast_mode'] <> '{}'::jsonb
      or jsonb_typeof(params->'name')<>'string' or length(trim(params->>'name')) not between 1 and 200
      or jsonb_typeof(params->'keywords')<>'array' or jsonb_array_length(params->'keywords') not between 1 and 3
      or coalesce(params->>'lang','') not in ('pt','en','es')
      or coalesce(params->>'lat','') !~ '^-?[0-9]{1,2}([.][0-9]{1,12})?$'
      or coalesce(params->>'lon','') !~ '^-?[0-9]{1,3}([.][0-9]{1,12})?$'
      or abs((params->>'lat')::numeric)>90 or abs((params->>'lon')::numeric)>180
      or coalesce(params->>'depth','') not in ('1','5','10','20')
      or coalesce((params->>'radius')::int,0) not between 100 and 20000
      or coalesce((params->>'zoom')::int,0) not between 1 and 21
      or coalesce((params->>'max_time')::int,0) not between 120 and 3600
      or coalesce(params->'email','false') <> 'false'::jsonb
      or coalesce(params->'fast_mode','false') <> 'false'::jsonb then
      raise sqlstate 'PT422' using message='invalid';
    end if;
    for k in select jsonb_array_elements_text(params->'keywords') loop
      if k is null or length(trim(k)) not between 2 and 160 or k ~ '[[:cntrl:]]|://|^ *-' then
        raise sqlstate 'PT422' using message='invalid';
      end if;
    end loop;
    if exists(select from jsonb_array_elements(params->'keywords') as t(val) where jsonb_typeof(val)<>'string') then
      raise sqlstate 'PT422' using message='invalid';
    end if;
    -- A cota permanece mesmo após apagar a pesquisa. O upsert serializa envios do mesmo usuário.
    insert into maps_private.quota as q values(actor,now(),1)
    on conflict(owner_id) do update set
      n=case when q.started<=now()-interval '1 hour' then 1 else q.n+1 end,
      started=case when q.started<=now()-interval '1 hour' then now() else q.started end
    returning n into num;
    if num>10 or (select count(*) from maps_private.jobs where owner_id=actor and
      (state='pending' or (state='working' and deadline>now())))>=3 then
      raise sqlstate 'PT429' using message='quota';
    end if;
    insert into maps_private.jobs(owner_id,config) values(actor,params) returning * into item;
    return jsonb_build_object('id',item.id);
  elsif action in ('list','get') then
    select coalesce(jsonb_agg(jsonb_build_object('ID',j.id,'Name',j.config->>'name',
      'Data',j.config,'Date',j.created_at,'Status',case when j.state='working' and j.deadline<=now()
      then 'failed' else j.state end) order by j.created_at desc),'[]'::jsonb)
      into output from maps_private.jobs j where j.owner_id=actor and (action='list' or j.id=job_id);
    if action='list' then return output; end if;
    if jsonb_array_length(output)>0 then return output->0; end if;
  elsif action='download' then
    select results into output from maps_private.jobs where id=job_id and owner_id=actor and state='ok';
    if found then return output; end if;
  elsif action='delete' then
    delete from maps_private.jobs where id=job_id and owner_id=actor;
    if found then return 'true'::jsonb; end if;
  end if;
  raise sqlstate 'PT404' using message='missing';
end $$;

create function public.maps_worker(action text, job_id uuid default null, ticket uuid default null, rows_data jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); item maps_private.jobs;
begin
  if not exists(select from maps_private.accounts where uid=actor and kind='worker') then
    raise insufficient_privilege;
  end if;
  if action='claim' then
    update maps_private.jobs set state='failed',lease=null where state='working' and deadline<=now();
    select * into item from maps_private.jobs where state='pending'
      order by created_at limit 1 for update skip locked;
    if not found then return '{}'::jsonb; end if;
    update maps_private.jobs set state='working',claimed_by=actor,lease=gen_random_uuid(),
      deadline=now()+make_interval(secs=>(config->>'max_time')::int+120)
      where id=item.id returning * into item;
    return jsonb_build_object('id',item.id,'ticket',item.lease,'config',item.config);
  end if;
  if action='finish' and (rows_data is null or jsonb_typeof(rows_data)<>'array'
    or jsonb_array_length(rows_data)>600 or octet_length(rows_data::text)>2000000) then
    raise sqlstate 'PT422' using message='invalid';
  end if;
  if action in ('finish','fail') then
    update maps_private.jobs set state=case when action='finish' then 'ok' else 'failed' end,
      results=case when action='finish' then rows_data end,lease=null
      where id=job_id and state='working' and claimed_by=actor and lease=ticket and deadline>now();
  elsif action='active' then
    perform 1 from maps_private.jobs where id=job_id and state='working' and claimed_by=actor and lease=ticket and deadline>now();
  else
    raise sqlstate 'PT422' using message='invalid';
  end if;
  return to_jsonb(found);
end $$;
revoke all on function public.maps_jobs(text,uuid,jsonb), public.maps_worker(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.maps_jobs(text,uuid,jsonb), public.maps_worker(text,uuid,uuid,jsonb) to authenticated;
commit;
