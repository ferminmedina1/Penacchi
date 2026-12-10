create or replace function public.admin_transfer_order(
  p_restaurant_id uuid,
  p_order_id bigint,
  p_table_id bigint
)
returns void
language plpgsql
volatile
security definer
set search_path = '' as $$
declare
  v_order public.orders;
  v_table public.dining_tables;
begin
  if not private.has_permission(p_restaurant_id, 'mesas.manage') then
    raise exception 'No tenés permiso para trasladar pedidos.' using errcode = '42501';
  end if;

  select * into v_table
    from public.dining_tables
   where restaurant_id = p_restaurant_id and id = p_table_id and active
   for share;
  if not found then
    raise exception 'La mesa de destino no está disponible.' using errcode = 'P0001';
  end if;

  select * into v_order
    from public.orders
   where restaurant_id = p_restaurant_id and id = p_order_id
   for update;
  if not found or v_order.status not in ('nuevo', 'preparando', 'servido') then
    raise exception 'El pedido ya no está abierto y no se puede trasladar.' using errcode = 'P0001';
  end if;

  if v_order.table_id is distinct from v_table.id then
    update public.orders
       set table_id = v_table.id
     where restaurant_id = p_restaurant_id and id = p_order_id;
  end if;
end
$$;

revoke all on function public.admin_transfer_order(uuid, bigint, bigint) from public, anon;
grant execute on function public.admin_transfer_order(uuid, bigint, bigint) to authenticated;
