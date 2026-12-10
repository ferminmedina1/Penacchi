create or replace function public.admin_save_order(
  p_restaurant_id uuid,
  p_order_id bigint,
  p_table_id bigint,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  t public.dining_tables;
  o public.orders;
  d public.dishes;
  old_item public.order_items;
  e jsonb;
  g jsonb;
  v_order_id bigint := p_order_id;
  v_dish_id bigint;
  v_item_id bigint;
  v_qty int;
  v_note text;
  v_sel text[];
  v_known text[];
  v_n int;
  v_extra numeric(12,2);
  v_options jsonb;
  v_total numeric(12,2);
  v_line_id bigint;
  v_lines int := 0;
  v_keep_ids bigint[] := '{}';
begin
  if not exists (
    select 1 from private.my_restaurants(array['owner','admin','staff']) r
    where r = p_restaurant_id
  ) then
    raise exception 'No tenés permiso para crear o editar pedidos.' using errcode = 'P0001';
  end if;

  select * into t from public.dining_tables
   where restaurant_id = p_restaurant_id and id = p_table_id and active;
  if not found then
    raise exception 'La mesa no está disponible.' using errcode = 'P0001';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Agregá al menos un plato.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) not between 1 and 40 then
    raise exception 'El pedido debe tener entre 1 y 40 platos.' using errcode = 'P0001';
  end if;

  if p_order_id is null then
    insert into public.orders (restaurant_id, table_id, note)
    values (p_restaurant_id, t.id, nullif(left(trim(coalesce(p_note, '')), 300), ''))
    returning id into v_order_id;
  else
    select * into o from public.orders
     where restaurant_id = p_restaurant_id and id = p_order_id
     for update;
    if not found or o.status in ('pagado', 'cancelado') then
      raise exception 'Este pedido ya no se puede editar.' using errcode = 'P0001';
    end if;
    update public.orders
       set table_id = t.id, note = nullif(left(trim(coalesce(p_note, '')), 300), '')
     where restaurant_id = p_restaurant_id and id = p_order_id;
  end if;

  for e in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e) is distinct from 'object'
       or coalesce(e->>'qty', '') !~ '^\d{1,2}$'
       or (e->>'qty')::int not between 1 and 20 then
      raise exception 'Revisá la cantidad de cada plato (de 1 a 20).' using errcode = 'P0001';
    end if;
    v_qty := (e->>'qty')::int;
    v_note := nullif(left(trim(coalesce(e->>'note', '')), 140), '');

    if nullif(e->>'dish_id', '') is null then
      v_dish_id := null;
    elsif (e->>'dish_id') ~ '^\d{1,18}$' then
      v_dish_id := (e->>'dish_id')::bigint;
    else
      raise exception 'Hay un plato inválido en el pedido.' using errcode = 'P0001';
    end if;

    if nullif(e->>'item_id', '') is null then
      v_item_id := null;
    elsif (e->>'item_id') ~ '^\d{1,18}$' then
      v_item_id := (e->>'item_id')::bigint;
    else
      raise exception 'Hay una línea inválida en el pedido.' using errcode = 'P0001';
    end if;

    if v_item_id is not null then
      if p_order_id is null or v_item_id = any(v_keep_ids) then
        raise exception 'No se pudo validar una línea del pedido.' using errcode = 'P0001';
      end if;
      select * into old_item from public.order_items
       where restaurant_id = p_restaurant_id and order_id = v_order_id and id = v_item_id
       for update;
      if not found or old_item.dish_id is distinct from v_dish_id then
        raise exception 'Una línea del pedido cambió. Actualizá y volvé a intentar.' using errcode = 'P0001';
      end if;
      update public.order_items
         set qty = v_qty, note = v_note
       where restaurant_id = p_restaurant_id and order_id = v_order_id and id = v_item_id;
      v_keep_ids := array_append(v_keep_ids, v_item_id);
      v_lines := v_lines + 1;
      continue;
    end if;

    if v_dish_id is null then
      raise exception 'Elegí un plato para cada línea nueva.' using errcode = 'P0001';
    end if;
    select * into d from public.dishes
     where restaurant_id = p_restaurant_id and id = v_dish_id and available;
    if not found then
      raise exception 'Uno de los platos ya no está disponible.' using errcode = 'P0001';
    end if;

    if e ? 'opts' and jsonb_typeof(e->'opts') is distinct from 'array' then
      raise exception 'Las opciones de un plato no son válidas.' using errcode = 'P0001';
    end if;
    v_sel := case when jsonb_typeof(e->'opts') = 'array'
                  then array(select distinct x from jsonb_array_elements_text(e->'opts') x limit 60)
                  else '{}' end;
    select coalesce(array_agg(c->>'id'), '{}') into v_known
      from jsonb_array_elements(d.options) g2, jsonb_array_elements(g2->'choices') c;
    if not (v_sel <@ v_known) then
      raise exception 'Las opciones de "%" cambiaron. Volvé a elegirlas.', d.name using errcode = 'P0001';
    end if;

    v_extra := 0;
    v_options := '[]'::jsonb;
    for g in select value from jsonb_array_elements(d.options) loop
      select count(*) into v_n
        from jsonb_array_elements(g->'choices') c where c->>'id' = any(v_sel);
      if v_n < (g->>'min')::int or v_n > (g->>'max')::int then
        raise exception 'Revisá las opciones de "%".', d.name using errcode = 'P0001';
      end if;
      select v_extra + coalesce(sum((c->>'price')::numeric), 0),
             v_options || coalesce(jsonb_agg(jsonb_build_object(
               'group', g->>'name', 'name', c->>'name', 'price', (c->>'price')::numeric
             )), '[]'::jsonb)
        into v_extra, v_options
        from jsonb_array_elements(g->'choices') c where c->>'id' = any(v_sel);
    end loop;

    insert into public.order_items (
      restaurant_id, order_id, dish_id, name, category, unit_price, qty, options, note
    ) values (
      p_restaurant_id, v_order_id, d.id, d.name, d.category, d.price + v_extra, v_qty, v_options,
      case when d.allow_note then v_note end
    ) returning id into v_line_id;
    v_keep_ids := array_append(v_keep_ids, v_line_id);
    v_lines := v_lines + 1;
  end loop;

  if v_lines = 0 then
    raise exception 'Agregá al menos un plato.' using errcode = 'P0001';
  end if;

  delete from public.order_items
   where restaurant_id = p_restaurant_id and order_id = v_order_id
     and not (id = any(v_keep_ids));

  select coalesce(sum(unit_price * qty), 0) into v_total
    from public.order_items where restaurant_id = p_restaurant_id and order_id = v_order_id;
  update public.orders set total = v_total
   where restaurant_id = p_restaurant_id and id = v_order_id;

  return jsonb_build_object('order_id', v_order_id, 'total', v_total, 'table', t.number);
end $$;

revoke all on function public.admin_save_order(uuid, bigint, bigint, jsonb, text) from public, anon;
grant execute on function public.admin_save_order(uuid, bigint, bigint, jsonb, text) to authenticated;
