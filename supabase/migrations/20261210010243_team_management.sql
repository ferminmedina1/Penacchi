-- =====================================================================
-- Gestión del equipo por restaurante.
-- El cliente no puede leer auth.users, así que estas dos funciones lo hacen
-- del lado del servidor, SIEMPRE verificando que quien llama sea dueño/admin
-- (listar) o dueño (agregar) de ESE restaurante. Solo para usuarios logueados.
-- =====================================================================

create function public.team_list(p_restaurant uuid)
returns table (user_id uuid, email text, name text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships m
                  where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid())
                    and m.role in ('owner','admin')) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return query
    select m.user_id, u.email::text, m.name, m.role, m.created_at
      from public.memberships m join auth.users u on u.id = m.user_id
     where m.restaurant_id = p_restaurant
     order by array_position(array['owner','admin','staff','kitchen'], m.role), u.email;
end $$;

create function public.team_add(p_restaurant uuid, p_email text, p_role text, p_name text default null)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid;
begin
  if not exists (select 1 from public.memberships m
                  where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Solo el dueño puede sumar personas al equipo' using errcode = '42501';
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

revoke all on function public.team_list(uuid), public.team_add(uuid, text, text, text) from public, anon;
grant execute on function public.team_list(uuid), public.team_add(uuid, text, text, text) to authenticated;
