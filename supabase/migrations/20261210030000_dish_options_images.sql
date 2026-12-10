-- =====================================================================
-- Platos con IMAGEN y OPCIONES configurables (tamaño, guarnición, extras,
-- "sin cebolla", término de cocción…) + pedidos que las guardan.
--
-- dishes.options = [
--   { "id": "g1", "name": "Tamaño", "min": 1, "max": 1,
--     "choices": [ {"id": "c1", "name": "Chico", "price": 0}, {"id": "c2", "name": "Grande", "price": 1500} ] },
--   ...
-- ]
--   min = cuántas hay que elegir como mínimo (0 = opcional, 1+ = obligatoria)
--   max = cuántas se pueden elegir como máximo (1 = selección única)
--   price = lo que suma al precio base (0 = sin costo)
-- dishes.allow_note: el cliente puede escribir observaciones para ese plato.
--
-- Los precios (base y de cada opción) se calculan SIEMPRE en el servidor.
-- =====================================================================

-- ---------- Validación de la estructura de opciones ----------
create function private.valid_dish_options(o jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(o) = 'array'
     and jsonb_array_length(o) <= 12
     and coalesce((
       select bool_and(
                jsonb_typeof(g) = 'object'
            and coalesce(g->>'id', '') ~ '^[A-Za-z0-9_-]{1,24}$'
            and char_length(coalesce(trim(g->>'name'), '')) between 1 and 60
            and jsonb_typeof(g->'min') = 'number' and jsonb_typeof(g->'max') = 'number'
            and (g->>'min')::int >= 0 and (g->>'max')::int >= 1 and (g->>'min')::int <= (g->>'max')::int
            and jsonb_typeof(g->'choices') = 'array'
            and jsonb_array_length(g->'choices') between 1 and 30
            and (g->>'max')::int <= jsonb_array_length(g->'choices')
            and (g->>'min')::int <= jsonb_array_length(g->'choices')
            and (select bool_and(
                          coalesce(c->>'id', '') ~ '^[A-Za-z0-9_-]{1,24}$'
                      and char_length(coalesce(trim(c->>'name'), '')) between 1 and 60
                      and jsonb_typeof(c->'price') = 'number' and (c->>'price')::numeric between 0 and 10000000)
                   from jsonb_array_elements(g->'choices') c))
         from jsonb_array_elements(o) g), true)
     -- ids únicos (de grupos y de opciones) dentro del plato
     and (select count(*) = count(distinct x) from (
            select g->>'id' x from jsonb_array_elements(o) g
            union all
            select c->>'id' from jsonb_array_elements(o) g, jsonb_array_elements(g->'choices') c) ids);
$$;

alter table public.dishes
  add column image_url  text check (image_url ~ '^https://' and char_length(image_url) <= 500),
  add column options    jsonb not null default '[]'::jsonb,
  add column allow_note boolean not null default true,
  add constraint dishes_options_valid check (private.valid_dish_options(options));
grant update (image_url, options, allow_note) on public.dishes to authenticated;

alter table public.order_items
  add column options jsonb not null default '[]'::jsonb,   -- snapshot: [{"group","name","price"}]
  add column note    text check (char_length(note) <= 140);

-- ---------- Carta pública: ahora con imagen y opciones (SIN precios) ----------
drop function public.public_menu(text);
create function public.public_menu(p_slug text)
returns table (id bigint, category text, name text, description text, sort int,
               image_url text, options jsonb, allow_note boolean)
language sql stable security definer set search_path = '' as $$
  select d.id, d.category, d.name, d.description, d.sort, d.image_url,
         coalesce((select jsonb_agg(jsonb_build_object(
                    'id', g->>'id', 'name', g->>'name', 'min', (g->>'min')::int, 'max', (g->>'max')::int,
                    'choices', (select jsonb_agg(jsonb_build_object('id', c->>'id', 'name', c->>'name', 'paid', (c->>'price')::numeric > 0))
                                  from jsonb_array_elements(g->'choices') c)))
                    from jsonb_array_elements(d.options) g), '[]'::jsonb),
         d.allow_note
    from public.dishes d
   where d.restaurant_id = private.restaurant_by_slug(p_slug) and d.available
   order by d.sort, d.id;
$$;

-- ---------- Mesa: precios de platos + precios de opciones ----------
create or replace function public.table_info(p_slug text, p_code text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rid uuid := private.restaurant_by_slug(p_slug);
  t public.dining_tables;
begin
  if v_rid is null then return null; end if;
  select * into t from public.dining_tables
   where restaurant_id = v_rid and code = upper(trim(p_code)) and active;
  if not found then return null; end if;
  return jsonb_build_object(
    'number', t.number, 'label', t.label,
    'prices', coalesce((select jsonb_object_agg(d.id, d.price) from public.dishes d
                         where d.restaurant_id = v_rid and d.available), '{}'::jsonb),
    'option_prices', coalesce((select jsonb_object_agg(d.id, (
                                  select coalesce(jsonb_object_agg(c->>'id', (c->>'price')::numeric), '{}'::jsonb)
                                    from jsonb_array_elements(d.options) g, jsonb_array_elements(g->'choices') c))
                                from public.dishes d
                               where d.restaurant_id = v_rid and d.available and d.options <> '[]'::jsonb), '{}'::jsonb));
end $$;

-- ---------- Pedido con opciones ----------
-- p_items = [{"id": 3, "qty": 2, "opts": ["c1","c4"], "note": "sin sal"}, ...]
-- Cada elemento es una línea: el mismo plato con otras opciones va en otra línea.
create or replace function public.place_order(p_slug text, p_code text, p_items jsonb, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rid   uuid := private.restaurant_by_slug(p_slug);
  t       public.dining_tables;
  d       public.dishes;
  v_order bigint;
  v_total numeric(12,2);
  e       jsonb;
  g       jsonb;
  v_sel   text[];
  v_known text[];
  v_n     int;
  v_extra numeric(12,2);
  v_opts  jsonb;
  v_qty   int;
  v_lines int := 0;
begin
  if v_rid is null then raise exception 'Restaurante inválido' using errcode = 'P0001'; end if;
  select * into t from public.dining_tables
   where restaurant_id = v_rid and code = upper(trim(p_code)) and active;
  if not found then raise exception 'Mesa inválida' using errcode = 'P0001'; end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 40 then
    raise exception 'Pedido vacío o demasiado grande' using errcode = 'P0001';
  end if;

  if (select count(*) from public.orders
       where restaurant_id = v_rid and table_id = t.id and created_at > now() - interval '10 minutes') >= 6 then
    raise exception 'Demasiados pedidos seguidos. Llamá al mozo, por favor.' using errcode = 'P0001';
  end if;

  insert into public.orders (restaurant_id, table_id, note)
  values (v_rid, t.id, nullif(left(trim(p_note), 300), ''))
  returning id into v_order;

  for e in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e) <> 'object' or coalesce(e->>'id', '') !~ '^\d{1,18}$' then continue; end if;
    select * into d from public.dishes
     where restaurant_id = v_rid and id = (e->>'id')::bigint and available;
    if not found then continue; end if;   -- plato que ya no está: se ignora

    v_qty := least(greatest(coalesce(case when e->>'qty' ~ '^\d{1,3}$' then (e->>'qty')::int end, 1), 1), 20);
    v_sel := case when jsonb_typeof(e->'opts') = 'array'
                  then array(select distinct x from jsonb_array_elements_text(e->'opts') x limit 60)
                  else '{}' end;

    -- cada opción elegida tiene que existir en ESTE plato
    select coalesce(array_agg(c->>'id'), '{}') into v_known
      from jsonb_array_elements(d.options) g2, jsonb_array_elements(g2->'choices') c;
    if not (v_sel <@ v_known) then
      raise exception 'Las opciones de "%" cambiaron. Volvé a elegirlas, por favor.', d.name using errcode = 'P0001';
    end if;

    v_extra := 0; v_opts := '[]'::jsonb;
    for g in select * from jsonb_array_elements(d.options) loop
      select count(*) into v_n from jsonb_array_elements(g->'choices') c where c->>'id' = any (v_sel);
      if v_n < (g->>'min')::int then
        raise exception 'Falta elegir "%" en %', g->>'name', d.name using errcode = 'P0001';
      end if;
      if v_n > (g->>'max')::int then
        raise exception 'Elegiste demasiadas opciones de "%" en %', g->>'name', d.name using errcode = 'P0001';
      end if;
      select v_extra + coalesce(sum((c->>'price')::numeric), 0),
             v_opts || coalesce(jsonb_agg(jsonb_build_object('group', g->>'name', 'name', c->>'name', 'price', (c->>'price')::numeric)), '[]'::jsonb)
        into v_extra, v_opts
        from jsonb_array_elements(g->'choices') c where c->>'id' = any (v_sel);
    end loop;

    insert into public.order_items (restaurant_id, order_id, dish_id, name, category, unit_price, qty, options, note)
    values (v_rid, v_order, d.id, d.name, d.category, d.price + v_extra, v_qty, v_opts,
            case when d.allow_note then nullif(left(trim(e->>'note'), 140), '') end);
    v_lines := v_lines + 1;
  end loop;

  if v_lines = 0 then raise exception 'Los platos elegidos no están disponibles' using errcode = 'P0001'; end if;

  select coalesce(sum(unit_price * qty), 0) into v_total
    from public.order_items where restaurant_id = v_rid and order_id = v_order;
  update public.orders set total = v_total where id = v_order;

  return jsonb_build_object('order_id', v_order, 'total', v_total, 'table', t.number);
end $$;

revoke all on function public.public_menu(text) from public;
grant execute on function public.public_menu(text) to anon, authenticated;

-- ---------- Fotos de los platos (Storage) ----------
-- Bucket público de lectura. Ruta: <restaurant_id>/<archivo>. Solo dueño/encargado de ESE restaurante sube o borra.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dish-images', 'dish-images', true, 2097152, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

create policy dish_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dish-images'
              and (storage.foldername(name))[1] in (select r::text from private.my_restaurants(array['owner','admin']) r));
create policy dish_images_update on storage.objects for update to authenticated
  using (bucket_id = 'dish-images'
         and (storage.foldername(name))[1] in (select r::text from private.my_restaurants(array['owner','admin']) r));
create policy dish_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'dish-images'
         and (storage.foldername(name))[1] in (select r::text from private.my_restaurants(array['owner','admin']) r));
