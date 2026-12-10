alter table public.orders
  add column if not exists preparing_started_at timestamptz;

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders
  add constraint orders_status_check
  check (status in ('nuevo','preparando','listo','servido','pagado','cancelado'));

create or replace function private.guard_kitchen_order_transitions()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated'
     and new.status is distinct from old.status
     and private.has_permission(new.restaurant_id, 'cocina.manage')
     and not private.has_permission(new.restaurant_id, 'mesas.manage') then
    if not (
      (old.status = 'nuevo' and new.status = 'preparando')
      or (old.status = 'preparando' and new.status = 'listo')
      or (old.status = 'listo' and new.status = 'servido')
      or (old.status in ('nuevo', 'preparando') and new.status = 'cancelado')
    ) then
      raise exception 'Cocina solo puede avanzar comandas o rechazar pedidos abiertos.'
        using errcode = '42501';
    end if;
  end if;
  if new.status = 'preparando' and old.status is distinct from 'preparando'
     and new.preparing_started_at is null then
    new.preparing_started_at := now();
  end if;
  return new;
end
$$;

create or replace function private.guard_order_permissions()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated' then
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      if new.status in ('preparando','listo','servido') then
        if not (private.has_permission(new.restaurant_id, 'cocina.manage')
                or private.has_permission(new.restaurant_id, 'mesas.manage')) then
          raise exception 'No tenés permiso para actualizar el estado del pedido' using errcode = '42501';
        end if;
      elsif new.status = 'pagado' then
        if not private.has_permission(new.restaurant_id, 'mesas.manage') then
          raise exception 'No tenés permiso para cobrar pedidos' using errcode = '42501';
        end if;
      elsif new.status = 'cancelado' then
        if not (private.has_permission(new.restaurant_id, 'mesas.manage')
                or private.has_permission(new.restaurant_id, 'cocina.manage')) then
          raise exception 'No tenés permiso para rechazar pedidos' using errcode = '42501';
        end if;
        if private.has_permission(new.restaurant_id, 'cocina.manage')
           and not private.has_permission(new.restaurant_id, 'mesas.manage') then
          if old.status not in ('nuevo', 'preparando')
             or coalesce(array_length(new.rejection_item_ids, 1), 0) = 0
             or new.restaurant_id is distinct from old.restaurant_id
             or new.table_id is distinct from old.table_id
             or new.note is distinct from old.note
             or new.total is distinct from old.total
             or new.created_at is distinct from old.created_at then
            raise exception 'Cocina debe rechazar un pedido abierto e indicar al menos un producto.'
              using errcode = '42501';
          end if;
        end if;
      elsif not (private.has_permission(new.restaurant_id, 'cocina.manage')
                 or private.has_permission(new.restaurant_id, 'mesas.manage')) then
        raise exception 'No tenés permiso para actualizar el pedido' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' and not private.has_permission(new.restaurant_id, 'mesas.manage') then
      raise exception 'No tenés permiso para editar pedidos' using errcode = '42501';
    end if;
  end if;
  if new.status = 'preparando' and old.status is distinct from 'preparando'
     and new.preparing_started_at is null then
    new.preparing_started_at := now();
  end if;
  return new;
end
$$;

drop policy if exists o_select on public.orders;
create policy o_select on public.orders for select to authenticated
  using (
    (
      private.has_permission(restaurant_id, 'reportes.view')
      and exists (
        select 1 from public.memberships m
         where m.restaurant_id = orders.restaurant_id
           and m.user_id = auth.uid()
           and m.role = 'owner'
      )
    )
    or (
      (private.has_permission(restaurant_id, 'mesas.view')
       or private.has_permission(restaurant_id, 'cocina.view')
       or private.has_permission(restaurant_id, 'inicio.view'))
      and (status in ('nuevo','preparando','listo','servido') or created_at >= date_trunc('day', now()))
    )
  );

drop policy if exists oi_select on public.order_items;
create policy oi_select on public.order_items for select to authenticated
  using (
    exists (
      select 1 from public.orders o
       where o.restaurant_id = order_items.restaurant_id
         and o.id = order_items.order_id
         and (
           (
             private.has_permission(o.restaurant_id, 'reportes.view')
             and exists (
               select 1 from public.memberships m
                where m.restaurant_id = o.restaurant_id
                  and m.user_id = auth.uid()
                  and m.role = 'owner'
             )
           )
           or (
             (private.has_permission(o.restaurant_id, 'mesas.view')
              or private.has_permission(o.restaurant_id, 'cocina.view')
              or private.has_permission(o.restaurant_id, 'inicio.view'))
             and (o.status in ('nuevo','preparando','listo','servido') or o.created_at >= date_trunc('day', now()))
           )
         )
    )
  );

drop policy if exists m_update on public.memberships;
create policy m_update on public.memberships for update to authenticated
  using (
    private.has_permission(restaurant_id, 'equipo.manage')
    and not exists (
      select 1 from public.memberships own
       where own.restaurant_id = memberships.restaurant_id
         and own.user_id = memberships.user_id
         and own.role = 'owner'
    )
  )
  with check (
    private.has_permission(restaurant_id, 'equipo.manage')
    and role in ('admin','staff','kitchen')
  );

drop policy if exists m_delete on public.memberships;
create policy m_delete on public.memberships for delete to authenticated
  using (
    private.has_permission(restaurant_id, 'equipo.manage')
    and user_id <> auth.uid()
    and not exists (
      select 1 from public.memberships own
       where own.restaurant_id = memberships.restaurant_id
         and own.user_id = memberships.user_id
         and own.role = 'owner'
    )
  );

create or replace function public.team_add(p_restaurant uuid, p_email text, p_role text, p_name text default null)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid;
begin
  if not exists (
    select 1 from public.memberships m
     where m.restaurant_id = p_restaurant
       and m.user_id = auth.uid()
       and m.role = 'owner'
  ) then
    raise exception 'Solo el dueño puede sumar personas al equipo' using errcode = '42501';
  end if;
  if p_role not in ('admin','staff','kitchen') then
    raise exception 'No se puede asignar el rol Dueño desde el panel' using errcode = 'P0001';
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No existe un usuario con ese correo. Crealo o invitalo primero desde Supabase Authentication.'
      using errcode = 'P0001';
  end if;
  insert into public.memberships (restaurant_id, user_id, role, name)
  values (p_restaurant, v_user, p_role, nullif(trim(p_name), ''))
  on conflict (restaurant_id, user_id) do update
    set role = excluded.role,
        name = coalesce(excluded.name, public.memberships.name);
  return v_user;
end $$;

create or replace function private.guard_table_deactivation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.active and new.active is false
     and exists (
       select 1 from public.orders o
        where o.restaurant_id = new.restaurant_id
          and o.table_id = new.id
          and o.status in ('nuevo','preparando','listo','servido')
     ) then
    raise exception 'No se puede desactivar una mesa con pedidos abiertos.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;
drop trigger if exists dining_tables_open_orders_guard on public.dining_tables;
create trigger dining_tables_open_orders_guard
before update on public.dining_tables
for each row execute function private.guard_table_deactivation();

create or replace function private.guard_reservation_overlap()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_minutes int;
begin
  if new.table_id is not null
     and new.status is distinct from 'cancelada'
     and exists (
       select 1
         from public.reservations r
        where r.restaurant_id = new.restaurant_id
          and r.id is distinct from new.id
          and r.table_id = new.table_id
          and r.status is distinct from 'cancelada'
          and r.date = new.date
          and abs(
            extract(hour from r.time)*60 + extract(minute from r.time)
            - extract(hour from new.time)*60 - extract(minute from new.time)
          ) <= 120
     ) then
    raise exception 'La mesa ya está reservada cerca de esa hora.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;
drop trigger if exists reservations_overlap_guard on public.reservations;
create trigger reservations_overlap_guard
before insert or update on public.reservations
for each row execute function private.guard_reservation_overlap();
