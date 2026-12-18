-- Aplique em um projeto dedicado depois de provisionar o coletor.
begin;
create table maps_private.invites (
  email text primary key check (email = lower(trim(email)) and length(email) between 3 and 254),
  claimed_by uuid unique,
  claimed_at timestamptz
);
alter table maps_private.invites enable row level security;
revoke all on maps_private.invites from public, anon, authenticated;

-- Também protege requisições feitas diretamente à API de autenticação.
create function maps_private.register_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare address text := lower(trim(new.email));
begin
  if tg_op = 'INSERT' then
    if new.email_confirmed_at is not null or not exists(
      select 1 from maps_private.invites where email = address and claimed_by is null
    ) then
      raise exception 'Registration unavailable';
    end if;
    return new;
  end if;

  if lower(trim(old.email)) is distinct from address then
    raise exception 'Contact the administrator to change the account email';
  end if;
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    update maps_private.invites set claimed_by = new.id, claimed_at = now()
      where email = address and claimed_by is null;
    if not found then
      raise exception 'Registration unavailable';
    end if;
    insert into maps_private.accounts(uid, kind) values (new.id, 'owner');
  end if;
  return new;
end $$;
revoke all on function maps_private.register_owner() from public,anon,authenticated;
create trigger maps_registration
after insert or update of email,email_confirmed_at on auth.users
for each row execute function maps_private.register_owner();
commit;
