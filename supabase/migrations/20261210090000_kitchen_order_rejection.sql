alter table public.orders
  add column rejection_item_ids bigint[] not null default '{}',
  add column rejection_note text check (char_length(rejection_note) <= 300);

create or replace function private.guard_kitchen_order_transitions()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated'
     and new.status is distinct from old.status
     and private.has_permission(new.restaurant_id, 'cocina.manage')
     and not private.has_permission(new.restaurant_id, 'mesas.manage')
     and not (
       (old.status = 'nuevo' and new.status = 'preparando')
       or (old.status = 'preparando' and new.status = 'servido')
       or (old.status in ('nuevo', 'preparando') and new.status = 'cancelado')
     ) then
    raise exception 'Cocina solo puede pasar pedidos de nuevo a preparando, de preparando a servido o rechazar pedidos abiertos.'
      using errcode = '42501';
  end if;
  return new;
end
$$;

create or replace function private.guard_order_permissions()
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
            raise exception 'Cocina debe rechazar un pedido abierto e indicar al menos un producto, sin editar sus otros datos.'
              using errcode = '42501';
          end if;
          if exists (
            select 1
              from unnest(new.rejection_item_ids) as selected(item_id)
             where not exists (
               select 1 from public.order_items oi
                where oi.id = selected.item_id
                  and oi.restaurant_id = new.restaurant_id
                  and oi.order_id = new.id
             )
          ) then
            raise exception 'Los productos seleccionados no pertenecen a este pedido.'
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
  return new;
end
$$;
