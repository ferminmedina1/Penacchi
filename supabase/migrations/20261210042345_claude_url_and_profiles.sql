-- =====================================================================
-- 1) "Conectar con Claude" con URL personal
--    Cada usuario genera una URL secreta (…/functions/v1/mcp/k/<token>) que pega en
--    Claude como conector. Se guarda solo el hash SHA-256 del token: si la base se
--    filtra, las URLs no sirven. Un token por usuario; generar uno nuevo revoca el anterior.
-- 2) Mi perfil: nombre y teléfono de cada usuario.
-- =====================================================================

create table public.mcp_tokens (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.mcp_tokens enable row level security;
revoke all on public.mcp_tokens from anon, authenticated;
-- cada uno ve el estado de SU conexión (nunca el hash)
grant select (user_id, created_at, last_used_at) on public.mcp_tokens to authenticated;
create policy mt_select on public.mcp_tokens for select to authenticated
  using (user_id = (select auth.uid()));

-- Genera (o regenera) la URL del usuario actual. Devuelve el token en claro UNA sola vez.
create function public.mcp_token_generate()
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_token text;
begin
  if (select auth.uid()) is null then raise exception 'Sin sesión' using errcode = '42501'; end if;
  if not exists (select 1 from public.memberships where user_id = (select auth.uid())) then
    raise exception 'Tu usuario no tiene acceso a ningún restaurante' using errcode = '42501';
  end if;
  v_token := 'rk_' || translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  insert into public.mcp_tokens (user_id, token_hash)
  values ((select auth.uid()), encode(extensions.digest(v_token, 'sha256'), 'hex'))
  on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_used_at = null;
  return v_token;
end $$;

create function public.mcp_token_revoke()
returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.mcp_tokens where user_id = (select auth.uid());
$$;

-- Solo para el servidor MCP (service_role): resuelve el usuario de un token y marca el uso.
create function public.mcp_token_user(p_token text)
returns table (user_id uuid, email text)
language plpgsql volatile security definer set search_path = '' as $$
begin
  return query
    update public.mcp_tokens t set last_used_at = now()
      from auth.users u
     where t.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and u.id = t.user_id
    returning t.user_id, u.email::text;
end $$;

revoke all on function public.mcp_token_generate(), public.mcp_token_revoke(), public.mcp_token_user(text) from public, anon, authenticated;
grant execute on function public.mcp_token_generate(), public.mcp_token_revoke() to authenticated;
grant execute on function public.mcp_token_user(text) to service_role;

-- ---------------------------------------------------------------------
-- Mi perfil
-- ---------------------------------------------------------------------
create table public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  full_name  text check (char_length(full_name) between 1 and 80),
  phone      text check (char_length(phone) <= 30),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
create policy p_select on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));

-- Guarda el perfil propio y usa el nombre en todos los equipos a los que pertenece
-- (memberships.name solo lo puede tocar el dueño: por eso esta función).
create function public.update_my_profile(p_full_name text, p_phone text default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_name text := nullif(left(trim(p_full_name), 80), '');
begin
  if (select auth.uid()) is null then raise exception 'Sin sesión' using errcode = '42501'; end if;
  if v_name is null then raise exception 'Escribí tu nombre' using errcode = 'P0001'; end if;
  insert into public.profiles (user_id, full_name, phone, updated_at)
  values ((select auth.uid()), v_name, nullif(left(trim(p_phone), 30), ''), now())
  on conflict (user_id) do update set full_name = excluded.full_name, phone = excluded.phone, updated_at = now();
  update public.memberships set name = v_name where user_id = (select auth.uid());
end $$;
revoke all on function public.update_my_profile(text, text) from public, anon;
grant execute on function public.update_my_profile(text, text) to authenticated;
