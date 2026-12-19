-- Executar como operador só na instalação, após a 006, usando uma conta NOVA e
-- exclusiva. Substitua os dois valores nulos pelo UUID e pelo e-mail confirmados.
do $$
declare
  target uuid := null;
  expected_email text := null;
begin
  if target is null or expected_email is null or
    not exists(select from auth.users where id=target and lower(email)=lower(expected_email) and email_confirmed_at is not null)
    or exists(select from maps_private.administrator where uid=target)
    or exists(select from maps_private.jobs where owner_id=target)
    or exists(select from maps_private.leads where owner_id=target)
    or exists(select from maps_private.channel_keys where owner_id=target)
    or exists(select from maps_private.channel_host_links where owner_id=target)
  then raise exception 'Confira a conta nova, exclusiva do canal.'; end if;
  update maps_private.accounts set kind='channel' where uid=target and kind='owner';
  if not found then raise exception 'A conta não foi encontrada ou já tem outro papel.'; end if;
  update maps_private.invites set suspended=true,revision=revision+1 where claimed_by=target;
end $$;
