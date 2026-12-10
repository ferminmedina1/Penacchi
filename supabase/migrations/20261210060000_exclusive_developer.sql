-- Excepcion exclusiva: ferminmedina22@gmail.com tiene acceso total.
-- Developer no es un rol nuevo: se mantiene la membresia tecnica owner y solo
-- esa cuenta recibe la etiqueta Developer en el panel.

create or replace function private.sync_developer_memberships(p_user_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and lower(u.email) = 'ferminmedina22@gmail.com'
  ) then
    insert into public.memberships (restaurant_id, user_id, role, name)
    select r.id, p_user_id, 'owner', 'Fermin Medina'
    from public.restaurants r
    on conflict (restaurant_id, user_id) do update set role = 'owner';
  end if;
end $$;
revoke all on function private.sync_developer_memberships(uuid) from public, anon, authenticated;

create or replace function private.sync_developer_after_restaurant()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid;
begin
  select u.id into v_user
  from auth.users u
  where lower(u.email) = 'ferminmedina22@gmail.com'
  limit 1;
  if v_user is not null then
    insert into public.memberships (restaurant_id, user_id, role, name)
    values (new.id, v_user, 'owner', 'Fermin Medina')
    on conflict (restaurant_id, user_id) do update set role = 'owner';
  end if;
  return new;
end $$;

drop trigger if exists restaurant_sync_exclusive_developer on public.restaurants;
create trigger restaurant_sync_exclusive_developer
after insert on public.restaurants
for each row execute function private.sync_developer_after_restaurant();

create or replace function private.sync_developer_after_auth_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if lower(new.email) = 'ferminmedina22@gmail.com' then
    insert into public.memberships (restaurant_id, user_id, role, name)
    select r.id, new.id, 'owner', 'Fermin Medina'
    from public.restaurants r
    on conflict (restaurant_id, user_id) do update set role = 'owner';
  end if;
  return new;
end $$;

drop trigger if exists auth_user_sync_exclusive_developer on auth.users;
create trigger auth_user_sync_exclusive_developer
after insert or update of email on auth.users
for each row execute function private.sync_developer_after_auth_user();

-- Sincronizar la cuenta existente (si ya fue creada en Authentication).
do $$
declare v_user uuid;
begin
  select id into v_user
  from auth.users
  where lower(email) = 'ferminmedina22@gmail.com'
  limit 1;
  if v_user is not null then
    perform private.sync_developer_memberships(v_user);
  end if;
end $$;

-- Proteger la membresia exclusiva contra cambios directos y via el panel.
drop policy if exists m_insert on public.memberships;
create policy m_insert on public.memberships for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurants(array['owner']))
    and not exists (
      select 1 from auth.users u
      where u.id = user_id
        and lower(u.email) = 'ferminmedina22@gmail.com'
    )
  );

drop policy if exists m_update on public.memberships;
create policy m_update on public.memberships for update to authenticated
  using (
    restaurant_id in (select private.my_restaurants(array['owner']))
    and not exists (
      select 1 from auth.users u
      where u.id = memberships.user_id
        and lower(u.email) = 'ferminmedina22@gmail.com'
    )
  )
  with check (
    restaurant_id in (select private.my_restaurants(array['owner']))
    and not exists (
      select 1 from auth.users u
      where u.id = memberships.user_id
        and lower(u.email) = 'ferminmedina22@gmail.com'
    )
  );

drop policy if exists m_delete on public.memberships;
create policy m_delete on public.memberships for delete to authenticated
  using (
    restaurant_id in (select private.my_restaurants(array['owner']))
    and user_id <> (select auth.uid())
    and not exists (
      select 1 from auth.users u
      where u.id = memberships.user_id
        and lower(u.email) = 'ferminmedina22@gmail.com'
    )
  );

-- Bloquear tambien la suma por RPC.
create or replace function public.team_add(p_restaurant uuid, p_email text, p_role text, p_name text default null)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid;
begin
  if not exists (select 1 from public.memberships m
                  where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Solo el dueño puede sumar personas al equipo' using errcode = '42501';
  end if;
  if lower(trim(p_email)) = 'ferminmedina22@gmail.com' then
    raise exception 'Developer es exclusivo y no puede agregarse como miembro adicional' using errcode = '42501';
  end if;
  if p_role not in ('owner','admin','staff','kitchen') then
    raise exception 'Rol inválido' using errcode = 'P0001';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No existe un usuario con ese correo. Crealo o invitalo primero desde Supabase → Authentication.' using errcode = 'P0001';
  end if;
  insert into public.memberships (restaurant_id, user_id, role, name)
  values (p_restaurant, v_user, p_role, nullif(trim(p_name), ''))
  on conflict (restaurant_id, user_id) do update set role = excluded.role, name = coalesce(excluded.name, public.memberships.name);
  return v_user;
end $$;

revoke all on function public.team_add(uuid, text, text, text) from public, anon;
grant execute on function public.team_add(uuid, text, text, text) to authenticated;
