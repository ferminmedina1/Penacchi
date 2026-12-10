create function private.guard_kitchen_order_transitions()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role', true) = 'authenticated'
     and new.status is distinct from old.status
     and private.has_permission(new.restaurant_id, 'cocina.manage')
     and not private.has_permission(new.restaurant_id, 'mesas.manage')
     and not (
       (old.status = 'nuevo' and new.status = 'preparando')
       or (old.status = 'preparando' and new.status = 'servido')
     ) then
    raise exception 'Cocina solo puede pasar pedidos de nuevo a preparando y de preparando a servido.'
      using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger orders_kitchen_transition_guard before update on public.orders
for each row execute function private.guard_kitchen_order_transitions();
