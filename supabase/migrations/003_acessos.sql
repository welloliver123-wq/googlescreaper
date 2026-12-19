-- Depois de 001 e 002. A associação do único administrador é feita pelo operador
-- do banco, fora do repositório. Nenhuma RPC permite conceder esse privilégio.
begin;
create table maps_private.administrator (
  singleton boolean primary key default true check (singleton),
  uid uuid not null unique references maps_private.accounts(uid)
);
alter table maps_private.invites
  add column client_id uuid not null unique default gen_random_uuid(),
  add column display_name text not null default '',
  add column plan_name text not null default 'Mensal',
  add column valid_until date,
  add column suspended boolean not null default false,
  add column created_at timestamptz not null default now(),
  add column revision int not null default 1;
create table maps_private.access_log (
  seq bigint generated always as identity primary key,
  actor uuid not null, client_id uuid not null,
  event text not null, happened_at timestamptz not null default now(),
  valid_until date, plan_name text
);
alter table maps_private.administrator enable row level security;
alter table maps_private.access_log enable row level security;
revoke all on maps_private.administrator, maps_private.access_log from public,anon,authenticated;

create function maps_private.can_search(person uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from maps_private.accounts a
    join auth.users u on u.id=a.uid and u.email_confirmed_at is not null
    where a.uid=person and a.kind='owner' and (
      exists(select from maps_private.administrator where uid=a.uid)
      or exists(select from maps_private.invites i where i.claimed_by=a.uid
        and i.email=lower(u.email) and not i.suspended
        and i.valid_until >= (now() at time zone 'America/Sao_Paulo')::date)
    )
  )
$$;

-- O convite só permite a criação de uma conta de cliente, nunca de um administrador.
create or replace function maps_private.register_owner() returns trigger
language plpgsql security definer set search_path='' as $$
declare address text:=lower(trim(new.email));
begin
  if tg_op='UPDATE' then
    if lower(trim(old.email)) is distinct from address then
      raise exception 'Contact the administrator to change the account email';
    end if;
    if old.email_confirmed_at is not null or new.email_confirmed_at is null then return new; end if;
  end if;
  perform 1 from maps_private.invites i where i.email=address and i.claimed_by is null
    and not i.suspended and i.valid_until >= (now() at time zone 'America/Sao_Paulo')::date
    for update;
  if not found then raise exception 'Registration unavailable'; end if;
  if new.email_confirmed_at is not null then
    update maps_private.invites set claimed_by=new.id,claimed_at=now(),revision=revision+1 where email=address;
    insert into maps_private.accounts(uid,kind) values(new.id,'owner');
  end if;
  return new;
end $$;

-- Conferir o direito de uso a cada leitura, download ou gravação, mesmo com JWT válido.
alter function public.maps_jobs(text,uuid,jsonb) set schema maps_private;
alter function public.maps_worker(text,uuid,uuid,jsonb) set schema maps_private;
create function public.maps_jobs(action text, job_id uuid default null, params jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare person uuid:=auth.uid();
begin
  if not maps_private.can_search(person) then raise insufficient_privilege; end if;
  if action='profile' then
    return jsonb_build_object('admin',exists(select from maps_private.administrator where uid=person));
  end if;
  return maps_private.maps_jobs(action,job_id,params);
end $$;

create function public.maps_worker(action text, job_id uuid default null, ticket uuid default null, rows_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from maps_private.accounts where uid=auth.uid() and kind='worker') then
    raise insufficient_privilege;
  end if;
  if action in ('claim','active','finish') then
    update maps_private.jobs j set state='failed', lease=null
      where state in ('pending','working') and (action='claim' or j.id=job_id)
        and not maps_private.can_search(j.owner_id);
  end if;
  return maps_private.maps_worker(action,job_id,ticket,rows_data);
end $$;

create function public.maps_admin(action text, params jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  account maps_private.invites;
  today date:=(now() at time zone 'America/Sao_Paulo')::date;
  address text:=lower(trim(params->>'email'));
  label text:=trim(coalesce(params->>'name',''));
  plan text:=trim(coalesce(params->>'plan',''));
  until_date date;
  add_days integer;
  payload jsonb;
begin
  if not exists(select from maps_private.administrator where uid=actor)
     or not maps_private.can_search(actor) then raise insufficient_privilege; end if;
  if action='list' then
    select jsonb_build_object('today',today,'adminEmail',(select email from auth.users where id=actor),
      'clients',coalesce((select jsonb_agg(jsonb_build_object(
        'id',i.client_id,'email',i.email,'name',i.display_name,'plan',i.plan_name,
        'created',i.created_at,'until',i.valid_until,'paused',i.suspended,'revision',i.revision,
        'joined',i.claimed_at,'login',u.last_sign_in_at,'jobs',coalesce(n.jobs,0),
        'status',case when i.suspended then 'paused'
          when i.valid_until is null or i.valid_until<today then 'expired'
          when i.claimed_by is null then 'pending' when u.id is null then 'removed' else 'active' end
        ) order by i.created_at desc,i.client_id)
        from maps_private.invites i left join auth.users u on u.id=i.claimed_by
        left join (select owner_id,count(*) as jobs from maps_private.jobs group by owner_id) n on n.owner_id=i.claimed_by
        where i.claimed_by is distinct from actor),'[]'::jsonb),
      'events',coalesce((select jsonb_agg(item order by seq desc) from (
        select l.seq,jsonb_build_object('email',i.email,'event',l.event,'time',l.happened_at,
          'until',l.valid_until,'plan',l.plan_name) as item
        from maps_private.access_log l join maps_private.invites i on i.client_id=l.client_id
        order by l.seq desc limit 100) recent),'[]'::jsonb)
    ) into payload;
    return payload;
  end if;
  if action in ('create','edit') then
    until_date:=(params->>'until')::date;
    if label='' or length(label)>90 or plan='' or length(plan)>48 or until_date is null
        or not coalesce(params->>'until' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false)
        or until_date>today+3650 or (action='create' and until_date<today) then
      raise sqlstate 'PT422' using message='invalid';
    end if;
  end if;
  if action='create' then
    if address is null or length(address)>254 or address !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
      raise sqlstate 'PT422' using message='email';
    end if;
    if exists(select from auth.users where lower(email)=address) then
      raise sqlstate 'PT409' using message='duplicate';
    end if;
    insert into maps_private.invites(email,display_name,plan_name,valid_until)
      values(address,label,plan,until_date) returning * into account;
  elsif action in ('edit','pause','resume','renew') then
    select * into account from maps_private.invites where client_id=(params->>'id')::uuid
      and claimed_by is distinct from actor for update;
    if not found then raise sqlstate 'PT404' using message='unknown'; end if;
    if account.revision is distinct from (params->>'revision')::int then
      raise sqlstate 'PT409' using message='changed';
    end if;
    if action='renew' then
      add_days:=(params->>'days')::int;
      if add_days is null or add_days not between 1 and 3660 then
        raise sqlstate 'PT422' using message='days';
      end if;
      until_date:=greatest(account.valid_until,today-1)+add_days;
      if until_date>today+3650 then raise sqlstate 'PT422' using message='date'; end if;
    end if;
    update maps_private.invites set
      display_name=case when action='edit' then label else display_name end,
      plan_name=case when action='edit' then plan else plan_name end,
      valid_until=coalesce(until_date,valid_until),
      suspended=case when action='pause' then true when action='resume' then false else suspended end,
      revision=revision+1
      where client_id=account.client_id returning * into account;
    if account.suspended or account.valid_until<today then
      update maps_private.jobs set state='failed',lease=null
        where owner_id=account.claimed_by and state in ('pending','working');
    end if;
  else raise sqlstate 'PT422' using message='invalid';
  end if;
  insert into maps_private.access_log(actor,client_id,event,valid_until,plan_name)
    values(actor,account.client_id,action,account.valid_until,account.plan_name);
  return jsonb_build_object('id',account.client_id);
exception
  when unique_violation then raise sqlstate 'PT409' using message='duplicate';
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    raise sqlstate 'PT422' using message='invalid';
end $$;
revoke all on all functions in schema maps_private from public,anon,authenticated;
revoke all on function public.maps_jobs(text,uuid,jsonb),public.maps_worker(text,uuid,uuid,jsonb),public.maps_admin(text,jsonb) from public,anon,authenticated;
grant execute on function public.maps_jobs(text,uuid,jsonb),public.maps_worker(text,uuid,uuid,jsonb),public.maps_admin(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
