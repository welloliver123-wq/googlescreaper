-- Após 005_canal.sql. Vercel Daemon com fila de curta duração e perfis isolados.
begin;
alter table maps_private.accounts drop constraint accounts_kind_check;
alter table maps_private.accounts add constraint accounts_kind_check check (kind in ('owner','worker','channel'));
create unique index wa_one_worker on maps_private.accounts(kind) where kind='channel';
create table maps_private.wa_host(
 singleton boolean primary key default true check(singleton), instance uuid, until_at timestamptz
);
insert into maps_private.wa_host default values;
create table maps_private.wa_jobs(
 who uuid references maps_private.accounts(uid) on delete cascade, id uuid,
 created_at timestamptz not null default now(), payload text not null default '', part int not null default 0,
 ready boolean not null default false, taken uuid, answer text,
 primary key(who,id)
);
create index wa_expiry on maps_private.wa_jobs(created_at);
create table maps_private.wa_data(
 who uuid primary key references maps_private.accounts(uid) on delete cascade,
 content jsonb not null default '{}', revision bigint not null default 0
);
alter table maps_private.wa_host enable row level security;
alter table maps_private.wa_jobs enable row level security;
alter table maps_private.wa_data enable row level security;
revoke all on maps_private.wa_host,maps_private.wa_jobs,maps_private.wa_data from public,anon,authenticated;

-- Um cliente ativo só pode enviar pedidos e recolher as próprias respostas.
create function public.maps_pilot(action text,params jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); ticket uuid; worker uuid; person uuid; job maps_private.wa_jobs;
 n int; piece text; outgoing text; result jsonb; rev bigint;
begin
 if actor is null or jsonb_typeof(params) is distinct from 'object' then raise insufficient_privilege; end if;
 if action in ('push','read','status') then
   if not maps_private.can_search(actor) then raise insufficient_privilege; end if;
   if action='status' then
     return jsonb_build_object('owner',actor,'online',exists(select from maps_private.wa_host where until_at>now()));
   end if;
   ticket:=(params->>'id')::uuid;
   n:=(params->>'part')::int;
   if ticket is null or n is null or n<0 or n>90 then raise sqlstate 'PT422'; end if;
   if action='push' then
     if (params->>'owner')::uuid is distinct from actor then raise insufficient_privilege; end if;
     if not exists(select from maps_private.wa_host where until_at>now()) then raise sqlstate 'PT503'; end if;
     piece:=params->>'text';
     if piece is null or octet_length(piece)>1500000 then raise sqlstate 'PT422'; end if;
     if n=0 then
       perform 1 from maps_private.accounts where uid=actor for update;
       if (select count(*) from maps_private.wa_jobs where who=actor and created_at>now()-interval '65 seconds')>=5 then
         raise sqlstate 'PT429';
       end if;
       insert into maps_private.wa_jobs(who,id) values(actor,ticket);
     end if;
     update maps_private.wa_jobs set payload=payload||piece,part=part+1,ready=coalesce(params->'last'='true'::jsonb,false)
       where who=actor and id=ticket and part=n and not ready and created_at>now()-interval '60 seconds'
       and octet_length(payload)+octet_length(piece)<=15000000 returning * into job;
     if not found then raise sqlstate 'PT409'; end if;
     if job.ready then
       if not coalesce((job.payload::jsonb->>'op') in
        ('status','connect','disconnect','draft','activate','pause','cancel','resume','list','get','lists','contacts','manageList','history','entry'),false)
       then raise sqlstate 'PT422'; end if;
       update maps_private.wa_jobs set created_at=now() where who=actor and id=ticket;
     end if;
     return '{"ok":true}';
   end if;
   select answer into outgoing from maps_private.wa_jobs where who=actor and id=ticket
     and created_at>now()-interval '60 seconds' for update;
   if not found then raise sqlstate 'PT404'; end if;
   if outgoing is null then return '{"waiting":true}'; end if;
   piece:=substr(outgoing,n*350000+1,350000);
   if length(outgoing)<=(n+1)*350000 then
     delete from maps_private.wa_jobs where who=actor and id=ticket;
     return jsonb_build_object('text',piece,'last',true);
   end if;
   return jsonb_build_object('text',piece,'last',false);
 end if;
 if not exists(select from maps_private.accounts where uid=actor and kind='channel') then raise insufficient_privilege; end if;
 worker:=(params->>'instance')::uuid;
 if worker is null then raise insufficient_privilege; end if;
 if action='take' then
   update maps_private.wa_host set instance=worker,until_at=now()+interval '20 seconds'
     where instance=worker or instance is null or until_at<now();
   if not found then return '{"standby":true}'; end if;
   delete from maps_private.wa_jobs where created_at<now()-interval '65 seconds';
   select * into job from maps_private.wa_jobs j where ready and taken is null
     and created_at>now()-interval '18 seconds' and maps_private.can_search(j.who)
     order by created_at for update skip locked limit 1;
   if not found then return '{}'; end if;
   insert into maps_private.wa_data(who) values(job.who) on conflict do nothing;
   update maps_private.wa_jobs set taken=worker,payload='' where who=job.who and id=job.id;
   return jsonb_build_object('id',job.id,'owner',job.who,'request',job.payload::jsonb);
 end if;
 if not exists(select from maps_private.wa_host where instance=worker and until_at>now() for share) then raise insufficient_privilege; end if;
 if action='release' then
   update maps_private.wa_host set until_at=now(),instance=null where instance=worker;
   return 'true';
 end if;
 person:=(params->>'owner')::uuid;
 if action='check' then return to_jsonb(maps_private.can_search(person)); end if;
 if not exists(select from maps_private.wa_data where who=person) then raise insufficient_privilege; end if;
 if action='save' then
   if jsonb_typeof(params->'content') is distinct from 'object' or octet_length((params->'content')::text)>33554432 then raise sqlstate 'PT413'; end if;
   update maps_private.wa_data set content=params->'content',revision=revision+1
     where who=person and revision=(params->>'revision')::bigint returning revision into rev;
   if not found then raise sqlstate 'PT409'; end if;
   return to_jsonb(rev);
 end if;
 if not maps_private.can_search(person) then raise insufficient_privilege; end if;
 if action='load' then
   select jsonb_build_object('revision',revision,'content',content) into result from maps_private.wa_data where who=person;
   return result;
 elsif action='reply' then
   update maps_private.wa_jobs set answer=(params->'answer')::text where who=person and id=(params->>'id')::uuid
     and taken=worker and answer is null and created_at>now()-interval '60 seconds';
   return to_jsonb(found);
 end if;
 raise sqlstate 'PT422';
exception when invalid_text_representation or numeric_value_out_of_range then raise sqlstate 'PT422';
end $$;
revoke all on function public.maps_pilot(text,jsonb) from public,anon,authenticated;
grant execute on function public.maps_pilot(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
