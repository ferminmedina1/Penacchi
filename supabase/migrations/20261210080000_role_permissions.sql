create table public.role_module_access (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  role text not null check (role in ('admin','staff','kitchen')),
  permissions jsonb not null check (jsonb_typeof(permissions) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (restaurant_id, role)
);

alter table public.role_module_access enable row level security;
revoke all on public.role_module_access from public, anon, authenticated;

create function private.default_role_permissions(p_role text)
returns jsonb
language sql immutable set search_path = ''
as $$
  select case p_role
    when 'owner' then '{
      "inicio.view":true,
      "mesas.view":true,"mesas.manage":true,
      "salon.view":true,"salon.manage":true,
      "cocina.view":true,"cocina.manage":true,
      "reservas.view":true,"reservas.manage":true,
      "calendario.internal.view":true,"calendario.web.view":true,
      "calendario.internal.manage":true,"calendario.web.manage":true,"calendario.note":true,
      "birthdays.view":true,"birthdays.manage":true,"birthdays.greet":true,
      "carta.view":true,"carta.manage":true,
      "reportes.view":true,
      "correos.view":true,"correos.manage":true,
      "qr.view":true,"qr.manage":true,
      "equipo.view":true,"equipo.manage":true,
      "perfil.view":true
    }'::jsonb
    when 'admin' then '{
      "inicio.view":true,
      "mesas.view":true,"mesas.manage":true,
      "salon.view":true,"salon.manage":true,
      "cocina.view":true,"cocina.manage":true,
      "reservas.view":true,"reservas.manage":true,
      "calendario.internal.view":true,"calendario.web.view":true,
      "calendario.internal.manage":true,"calendario.web.manage":true,"calendario.note":true,
      "birthdays.view":true,"birthdays.manage":true,"birthdays.greet":true,
      "carta.view":true,"carta.manage":true,
      "reportes.view":false,
      "correos.view":true,"correos.manage":true,
      "qr.view":true,"qr.manage":true,
      "equipo.view":true,"equipo.manage":false,
      "perfil.view":true
    }'::jsonb
    when 'staff' then '{
      "inicio.view":true,
      "mesas.view":true,"mesas.manage":true,
      "salon.view":false,"salon.manage":false,
      "cocina.view":true,"cocina.manage":true,
      "reservas.view":true,"reservas.manage":true,
      "calendario.internal.view":true,"calendario.web.view":false,
      "calendario.internal.manage":false,"calendario.web.manage":false,"calendario.note":true,
      "birthdays.view":true,"birthdays.manage":false,"birthdays.greet":true,
      "carta.view":false,"carta.manage":false,
      "reportes.view":false,
      "correos.view":false,"correos.manage":false,
      "qr.view":false,"qr.manage":false,
      "equipo.view":false,"equipo.manage":false,
      "perfil.view":true
    }'::jsonb
    when 'kitchen' then '{
      "inicio.view":true,
      "mesas.view":true,"mesas.manage":false,
      "salon.view":false,"salon.manage":false,
      "cocina.view":true,"cocina.manage":true,
      "reservas.view":false,"reservas.manage":false,
      "calendario.internal.view":true,"calendario.web.view":false,
      "calendario.internal.manage":false,"calendario.web.manage":false,"calendario.note":true,
      "birthdays.view":false,"birthdays.manage":false,"birthdays.greet":false,
      "carta.view":false,"carta.manage":false,
      "reportes.view":false,
      "correos.view":false,"correos.manage":false,
      "qr.view":false,"qr.manage":false,
      "equipo.view":false,"equipo.manage":false,
      "perfil.view":true
    }'::jsonb
    else '{}'::jsonb
  end
$$;

create function private.has_permission(p_restaurant uuid, p_permission text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case when m.role = 'owner' then true
      else coalesce(
        (private.default_role_permissions(m.role) || a.permissions) ->> p_permission,
        private.default_role_permissions(m.role) ->> p_permission,
        'false'
      )::boolean
    end
    from public.memberships m
    left join public.role_module_access a
      on a.restaurant_id = m.restaurant_id and a.role = m.role
    where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid())
  ), false)
$$;
create function private.has_permission_for_storage(p_restaurant text, p_permission text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case when m.role = 'owner' then true
      else coalesce(
        (private.default_role_permissions(m.role) || a.permissions) ->> p_permission,
        private.default_role_permissions(m.role) ->> p_permission,
        'false'
      )::boolean
    end
    from public.memberships m
    left join public.role_module_access a
      on a.restaurant_id = m.restaurant_id and a.role = m.role
    where m.restaurant_id::text = p_restaurant and m.user_id = (select auth.uid())
  ), false)
$$;
revoke all on function private.default_role_permissions(text),
  private.has_permission(uuid, text), private.has_permission_for_storage(text, text) from public;
grant execute on function private.has_permission(uuid, text) to authenticated;
grant execute on function private.has_permission_for_storage(text, text) to authenticated;

-- admin_save_order is a SECURITY DEFINER RPC kept for manual order entry.
-- Its existing role allow-list must also honor the editable order permission.
create or replace function private.my_restaurants(roles text[] default null)
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.restaurant_id
    from public.memberships m
   where m.user_id = (select auth.uid())
     and (roles is null or m.role = any (roles))
     and (
       roles is distinct from array['owner','admin','staff']::text[]
       or private.has_permission(m.restaurant_id, 'mesas.manage')
     );
$$;
revoke all on function private.my_restaurants(text[]) from public;
grant execute on function private.my_restaurants(text[]) to authenticated;

create function public.my_role_permissions(p_restaurant uuid, p_role text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_role text;
  v_permissions jsonb;
begin
  select m.role into v_role
    from public.memberships m
   where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid());
  if v_role is null then
    raise exception 'No tenés acceso a este restaurante' using errcode = '42501';
  end if;
  if p_role is not null then
    if v_role <> 'owner' or p_role not in ('owner','admin','staff','kitchen') then
      raise exception 'Sin permiso para consultar este rol' using errcode = '42501';
    end if;
    v_role := p_role;
  end if;
  select private.default_role_permissions(v_role) || coalesce(a.permissions, '{}'::jsonb)
    into v_permissions
    from (select 1) x
    left join public.role_module_access a
      on a.restaurant_id = p_restaurant and a.role = v_role;
  return v_permissions;
end
$$;

create function public.role_permissions_list(p_restaurant uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_permissions jsonb;
begin
  if not exists (
    select 1 from public.memberships m
     where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid())
  ) or not private.has_permission(p_restaurant, 'equipo.view') then
    raise exception 'No tenés permiso para consultar los permisos del equipo' using errcode = '42501';
  end if;
  select jsonb_object_agg(r.role, private.default_role_permissions(r.role) || coalesce(a.permissions, '{}'::jsonb))
    into v_permissions
    from (values ('owner'),('admin'),('staff'),('kitchen')) as r(role)
    left join public.role_module_access a
      on a.restaurant_id = p_restaurant and a.role = r.role;
  return v_permissions;
end
$$;

create function public.role_permissions_save(p_restaurant uuid, p_role text, p_permissions jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_allowed text[] := array[
    'inicio.view','mesas.view','mesas.manage','salon.view','salon.manage',
    'cocina.view','cocina.manage','reservas.view','reservas.manage',
    'calendario.internal.view','calendario.web.view','calendario.internal.manage','calendario.web.manage','calendario.note',
    'birthdays.view','birthdays.manage','birthdays.greet','carta.view','carta.manage',
    'reportes.view','correos.view','correos.manage','qr.view','qr.manage',
    'equipo.view','equipo.manage','perfil.view'
  ];
  v_permissions jsonb;
begin
  if not exists (
    select 1 from public.memberships m
     where m.restaurant_id = p_restaurant and m.user_id = (select auth.uid()) and m.role = 'owner'
  ) then
    raise exception 'Solo el dueño puede administrar los permisos' using errcode = '42501';
  end if;
  if p_role not in ('admin','staff','kitchen')
     or jsonb_typeof(p_permissions) <> 'object'
     or (p_permissions -> 'equipo.manage') = 'true'::jsonb
     or (p_permissions -> 'perfil.view') is distinct from 'true'::jsonb
     or ((p_permissions -> 'mesas.manage') = 'true'::jsonb and (p_permissions -> 'mesas.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'salon.manage') = 'true'::jsonb and (p_permissions -> 'salon.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'cocina.manage') = 'true'::jsonb and (p_permissions -> 'cocina.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'reservas.manage') = 'true'::jsonb and (p_permissions -> 'reservas.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'calendario.internal.manage') = 'true'::jsonb and (p_permissions -> 'calendario.internal.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'calendario.web.manage') = 'true'::jsonb and (p_permissions -> 'calendario.web.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'calendario.note') = 'true'::jsonb and (p_permissions -> 'calendario.internal.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'birthdays.manage') = 'true'::jsonb and (p_permissions -> 'birthdays.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'birthdays.greet') = 'true'::jsonb and (p_permissions -> 'birthdays.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'carta.manage') = 'true'::jsonb and (p_permissions -> 'carta.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'correos.manage') = 'true'::jsonb and (p_permissions -> 'correos.view') is distinct from 'true'::jsonb)
     or ((p_permissions -> 'qr.manage') = 'true'::jsonb and (p_permissions -> 'qr.view') is distinct from 'true'::jsonb)
     or exists (
       select 1 from jsonb_each(p_permissions) entry
        where not (entry.key = any(v_allowed)) or jsonb_typeof(entry.value) <> 'boolean'
     ) then
    raise exception 'Configuración de permisos inválida' using errcode = '22023';
  end if;
  insert into public.role_module_access (restaurant_id, role, permissions, updated_at)
  values (p_restaurant, p_role, private.default_role_permissions(p_role) || p_permissions, now())
  on conflict (restaurant_id, role) do update
    set permissions = excluded.permissions, updated_at = excluded.updated_at;
  select private.default_role_permissions(p_role) || a.permissions
    into v_permissions
    from public.role_module_access a
   where a.restaurant_id = p_restaurant and a.role = p_role;
  return v_permissions;
end
$$;

revoke all on function public.my_role_permissions(uuid, text),
  public.role_permissions_list(uuid), public.role_permissions_save(uuid, text, jsonb) from public, anon;
grant execute on function public.my_role_permissions(uuid, text),
  public.role_permissions_list(uuid), public.role_permissions_save(uuid, text, jsonb) to authenticated;

create or replace function public.team_list(p_restaurant uuid)
returns table (user_id uuid, email text, name text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_restaurant, 'equipo.view') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return query
    select m.user_id, u.email::text, m.name, m.role, m.created_at
      from public.memberships m join auth.users u on u.id = m.user_id
     where m.restaurant_id = p_restaurant
     order by array_position(array['owner','admin','staff','kitchen'], m.role), u.email;
end $$;

drop policy m_select on public.memberships;
create policy m_select on public.memberships for select to authenticated
  using (user_id = (select auth.uid())
      or private.has_permission(restaurant_id, 'equipo.view'));

drop policy r_update on public.restaurants;
create policy r_update on public.restaurants for update to authenticated
  using (private.has_permission(id, 'calendario.web.manage')
      or private.has_permission(id, 'birthdays.manage'))
  with check (private.has_permission(id, 'calendario.web.manage')
      or private.has_permission(id, 'birthdays.manage'));

create function private.guard_restaurant_settings_permissions()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_expected jsonb;
begin
  if current_setting('role', true) = 'authenticated' then
    v_expected := coalesce(old.settings, '{}'::jsonb);
    if (to_jsonb(new) - 'settings') is distinct from (to_jsonb(old) - 'settings') then
      raise exception 'No tenés permiso para modificar la configuración del restaurante' using errcode = '42501';
    end if;
    if private.has_permission(old.id, 'calendario.web.manage')
       and old.settings #> '{calendar,public}' is distinct from new.settings #> '{calendar,public}' then
      v_expected := jsonb_set(v_expected, '{calendar}',
        case when jsonb_typeof(v_expected -> 'calendar') = 'object'
          then v_expected -> 'calendar' else '{}'::jsonb end
          || jsonb_build_object('public', new.settings #> '{calendar,public}'), true);
    elsif old.settings #> '{calendar,public}' is distinct from new.settings #> '{calendar,public}' then
      raise exception 'No tenés permiso para modificar la configuración del calendario web' using errcode = '42501';
    end if;
    if private.has_permission(old.id, 'birthdays.manage')
       and old.settings -> 'birthdays' is distinct from new.settings -> 'birthdays' then
      if new.settings ? 'birthdays' then
        v_expected := jsonb_set(v_expected, '{birthdays}', new.settings -> 'birthdays', true);
      else
        v_expected := v_expected - 'birthdays';
      end if;
    elsif old.settings -> 'birthdays' is distinct from new.settings -> 'birthdays' then
      raise exception 'No tenés permiso para modificar la configuración de cumpleaños' using errcode = '42501';
    end if;
    if coalesce(new.settings, '{}'::jsonb) is distinct from v_expected then
      raise exception 'No tenés permiso para modificar otras configuraciones del restaurante' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
create trigger restaurant_settings_permission_guard before update on public.restaurants
for each row execute function private.guard_restaurant_settings_permissions();

drop policy t_select on public.dining_tables;
create policy t_select on public.dining_tables for select to authenticated
  using (private.has_permission(restaurant_id, 'mesas.view')
      or private.has_permission(restaurant_id, 'salon.view')
      or private.has_permission(restaurant_id, 'cocina.view')
      or private.has_permission(restaurant_id, 'inicio.view')
      or private.has_permission(restaurant_id, 'reservas.view')
      or private.has_permission(restaurant_id, 'qr.view'));
drop policy t_update on public.dining_tables;
create policy t_update on public.dining_tables for update to authenticated
  using (private.has_permission(restaurant_id, 'mesas.manage')
      or private.has_permission(restaurant_id, 'salon.manage')
      or private.has_permission(restaurant_id, 'qr.manage'))
  with check (private.has_permission(restaurant_id, 'mesas.manage')
      or private.has_permission(restaurant_id, 'salon.manage')
      or private.has_permission(restaurant_id, 'qr.manage'));
drop policy t_insert on public.dining_tables;
create policy t_insert on public.dining_tables for insert to authenticated
  with check (private.has_permission(restaurant_id, 'qr.manage')
      or private.has_permission(restaurant_id, 'salon.manage'));
drop policy t_delete on public.dining_tables;
create policy t_delete on public.dining_tables for delete to authenticated
  using (private.has_permission(restaurant_id, 'qr.manage')
      or private.has_permission(restaurant_id, 'salon.manage'));

drop policy d_select on public.dishes;
create policy d_select on public.dishes for select to authenticated
  using (private.has_permission(restaurant_id, 'carta.view')
      or private.has_permission(restaurant_id, 'mesas.view')
      or private.has_permission(restaurant_id, 'cocina.view'));
drop policy d_insert on public.dishes;
create policy d_insert on public.dishes for insert to authenticated
  with check (private.has_permission(restaurant_id, 'carta.manage'));
drop policy d_update on public.dishes;
create policy d_update on public.dishes for update to authenticated
  using (private.has_permission(restaurant_id, 'carta.manage'))
  with check (private.has_permission(restaurant_id, 'carta.manage'));
drop policy d_delete on public.dishes;
create policy d_delete on public.dishes for delete to authenticated
  using (private.has_permission(restaurant_id, 'carta.manage'));

drop policy o_select on public.orders;
create policy o_select on public.orders for select to authenticated
  using (
    (private.has_permission(restaurant_id, 'reportes.view'))
    or (
      (private.has_permission(restaurant_id, 'mesas.view')
       or private.has_permission(restaurant_id, 'cocina.view')
       or private.has_permission(restaurant_id, 'inicio.view'))
      and (status in ('nuevo','preparando','servido') or created_at >= date_trunc('day', now()))
    )
  );
drop policy o_update on public.orders;
create policy o_update on public.orders for update to authenticated
  using (private.has_permission(restaurant_id, 'mesas.manage')
      or private.has_permission(restaurant_id, 'cocina.manage'))
  with check (private.has_permission(restaurant_id, 'mesas.manage')
      or private.has_permission(restaurant_id, 'cocina.manage'));
drop policy oi_select on public.order_items;
create policy oi_select on public.order_items for select to authenticated
  using (
    private.has_permission(restaurant_id, 'reportes.view')
    or exists (
      select 1 from public.orders o
       where o.restaurant_id = order_items.restaurant_id and o.id = order_items.order_id
         and (private.has_permission(o.restaurant_id, 'mesas.view')
              or private.has_permission(o.restaurant_id, 'cocina.view')
              or private.has_permission(o.restaurant_id, 'inicio.view'))
         and (o.status in ('nuevo','preparando','servido') or o.created_at >= date_trunc('day', now()))
    )
  );

drop policy res_all on public.reservations;
create policy res_select on public.reservations for select to authenticated
  using (private.has_permission(restaurant_id, 'reservas.view')
      or private.has_permission(restaurant_id, 'reportes.view'));
create policy res_insert on public.reservations for insert to authenticated
  with check (private.has_permission(restaurant_id, 'reservas.manage'));
create policy res_update on public.reservations for update to authenticated
  using (private.has_permission(restaurant_id, 'reservas.manage'))
  with check (private.has_permission(restaurant_id, 'reservas.manage'));
create policy res_delete on public.reservations for delete to authenticated
  using (private.has_permission(restaurant_id, 'reservas.manage'));

drop policy s_select on public.subscribers;
create policy s_select on public.subscribers for select to authenticated
  using (private.has_permission(restaurant_id, 'correos.view'));
drop policy s_delete on public.subscribers;
create policy s_delete on public.subscribers for delete to authenticated
  using (private.has_permission(restaurant_id, 'correos.manage'));

drop policy ce_select on public.calendar_entries;
create policy ce_select on public.calendar_entries for select to authenticated
  using (
    exists (select 1 from public.memberships m
      where m.restaurant_id = calendar_entries.restaurant_id
        and m.user_id = (select auth.uid())
        and (
          (private.has_permission(calendar_entries.restaurant_id, 'calendario.internal.view')
           and (m.role = 'owner' or m.role = any(calendar_entries.roles)
                or calendar_entries.created_by = (select auth.uid())))
          or (private.has_permission(calendar_entries.restaurant_id, 'calendario.web.view')
              and (calendar_entries.kind = 'block'
                   or (calendar_entries.kind = 'special' and calendar_entries.is_public)))
        )
    )
  );
drop policy ce_insert on public.calendar_entries;
create policy ce_insert on public.calendar_entries for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurants())
    and (
      (kind = 'block' and private.has_permission(restaurant_id, 'calendario.web.manage'))
      or (kind = 'special' and not is_public
          and private.has_permission(restaurant_id, 'calendario.internal.manage'))
      or (kind = 'special' and is_public
          and private.has_permission(restaurant_id, 'calendario.web.manage'))
      or (private.has_permission(restaurant_id, 'calendario.note')
          and kind = 'note' and not is_public and created_by = (select auth.uid()))
    )
  );
drop policy ce_update on public.calendar_entries;
create policy ce_update on public.calendar_entries for update to authenticated
  using (
    (kind = 'note' and private.has_permission(restaurant_id, 'calendario.note')
     and created_by = (select auth.uid()))
    or (kind = 'special' and not is_public
        and private.has_permission(restaurant_id, 'calendario.internal.manage'))
    or ((kind = 'block' or is_public)
        and private.has_permission(restaurant_id, 'calendario.web.manage'))
  )
  with check (
    (kind = 'note' and private.has_permission(restaurant_id, 'calendario.note')
     and created_by = (select auth.uid()) and not is_public)
    or (kind = 'special' and not is_public
        and private.has_permission(restaurant_id, 'calendario.internal.manage'))
    or ((kind = 'block' or is_public)
        and private.has_permission(restaurant_id, 'calendario.web.manage'))
  );
drop policy ce_delete on public.calendar_entries;
create policy ce_delete on public.calendar_entries for delete to authenticated
  using (
    (kind = 'note' and private.has_permission(restaurant_id, 'calendario.note')
     and created_by = (select auth.uid()))
    or (kind = 'special' and not is_public
        and private.has_permission(restaurant_id, 'calendario.internal.manage'))
    or ((kind = 'block' or is_public)
        and private.has_permission(restaurant_id, 'calendario.web.manage'))
  );

drop policy cu_all on public.customers;
create policy cu_select on public.customers for select to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.view'));
create policy cu_insert on public.customers for insert to authenticated
  with check (private.has_permission(restaurant_id, 'birthdays.manage'));
create policy cu_update on public.customers for update to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.manage'))
  with check (private.has_permission(restaurant_id, 'birthdays.manage'));
create policy cu_delete on public.customers for delete to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.manage'));

drop policy bg_all on public.birthday_greetings;
create policy bg_select on public.birthday_greetings for select to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.view'));
create policy bg_insert on public.birthday_greetings for insert to authenticated
  with check (private.has_permission(restaurant_id, 'birthdays.greet'));
grant update on public.birthday_greetings to authenticated;
create policy bg_update on public.birthday_greetings for update to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.greet'))
  with check (private.has_permission(restaurant_id, 'birthdays.greet'));
create policy bg_delete on public.birthday_greetings for delete to authenticated
  using (private.has_permission(restaurant_id, 'birthdays.greet'));

do $$
declare t text;
begin
  foreach t in array array['floors','employees','floor_objects'] loop
    execute format('drop policy fp_select on public.%I', t);
    execute format('create policy fp_select on public.%I for select to authenticated
                    using (private.has_permission(restaurant_id, ''salon.view'')
                        or private.has_permission(restaurant_id, ''salon.manage'')
                        or private.has_permission(restaurant_id, ''mesas.view'')
                        or private.has_permission(restaurant_id, ''cocina.view'')
                        or private.has_permission(restaurant_id, ''reservas.view''))', t);
    execute format('drop policy fp_insert on public.%I', t);
    execute format('create policy fp_insert on public.%I for insert to authenticated
                    with check (private.has_permission(restaurant_id, ''salon.manage''))', t);
    execute format('drop policy fp_update on public.%I', t);
    execute format('create policy fp_update on public.%I for update to authenticated
                    using (private.has_permission(restaurant_id, ''salon.manage''))
                    with check (private.has_permission(restaurant_id, ''salon.manage''))', t);
    execute format('drop policy fp_delete on public.%I', t);
    execute format('create policy fp_delete on public.%I for delete to authenticated
                    using (private.has_permission(restaurant_id, ''salon.manage''))', t);
  end loop;
end $$;

create or replace function private.guard_table_layout()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.floor_id, new.x, new.y, new.w, new.h, new.shape, new.rotation, new.employee_id)
     is distinct from
     (old.floor_id, old.x, old.y, old.w, old.h, old.shape, old.rotation, old.employee_id)
     and current_setting('role', true) = 'authenticated'
     and not private.has_permission(new.restaurant_id, 'salon.manage') then
    raise exception 'No tenés permiso para modificar el plano' using errcode = '42501';
  end if;
  if (new.number, new.seats, new.code, new.active, new.label)
     is distinct from
     (old.number, old.seats, old.code, old.active, old.label)
     and current_setting('role', true) = 'authenticated'
     and not (private.has_permission(new.restaurant_id, 'qr.manage')
              or private.has_permission(new.restaurant_id, 'salon.manage')) then
    raise exception 'No tenés permiso para administrar mesas y códigos QR' using errcode = '42501';
  end if;
  if new.bill_requested_at is distinct from old.bill_requested_at
     and current_setting('role', true) = 'authenticated'
     and not private.has_permission(new.restaurant_id, 'mesas.manage') then
    raise exception 'No tenés permiso para administrar las cuentas de las mesas' using errcode = '42501';
  end if;
  return new;
end
$$;

create function private.guard_order_permissions()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated' then
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      if new.status in ('preparando','servido') then
        if not (private.has_permission(new.restaurant_id, 'cocina.manage')
                or private.has_permission(new.restaurant_id, 'mesas.manage')) then
          raise exception 'No tenés permiso para actualizar el estado del pedido' using errcode = '42501';
        end if;
      elsif new.status = 'pagado' then
        if not private.has_permission(new.restaurant_id, 'mesas.manage') then
          raise exception 'No tenés permiso para cobrar pedidos' using errcode = '42501';
        end if;
      elsif new.status = 'cancelado' then
        if not private.has_permission(new.restaurant_id, 'mesas.manage') then
          raise exception 'No tenés permiso para anular pedidos' using errcode = '42501';
        end if;
      elsif not (private.has_permission(new.restaurant_id, 'cocina.manage')
                 or private.has_permission(new.restaurant_id, 'mesas.manage')) then
        raise exception 'No tenés permiso para actualizar el pedido' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' and not private.has_permission(new.restaurant_id, 'mesas.manage') then
      raise exception 'No tenés permiso para editar pedidos' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;
create trigger orders_permission_guard before insert or update on public.orders
for each row execute function private.guard_order_permissions();

drop policy dish_images_insert on storage.objects;
create policy dish_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dish-images'
      and private.has_permission_for_storage((storage.foldername(name))[1], 'carta.manage'));
drop policy dish_images_update on storage.objects;
create policy dish_images_update on storage.objects for update to authenticated
  using (bucket_id = 'dish-images'
      and private.has_permission_for_storage((storage.foldername(name))[1], 'carta.manage'));
drop policy dish_images_delete on storage.objects;
create policy dish_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'dish-images'
      and private.has_permission_for_storage((storage.foldername(name))[1], 'carta.manage'));
