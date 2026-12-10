-- Límites anti-abuso para las funciones públicas (sin login): reservas, suscripciones,
-- pedidos de mesa, pedir la cuenta y consulta de mesa. Cuentan intentos por IP y, en
-- reservas/suscripciones, un tope general por restaurante (frena ataques desde muchas IPs).
-- Las funciones públicas se recrean a partir de su versión en producción, agregando solo el límite.

create table if not exists private.rate_hits (
  k  text        not null,
  at timestamptz not null default now()
);
create index if not exists rate_hits_k_at on private.rate_hits (k, at);
alter table private.rate_hits enable row level security;
revoke all on private.rate_hits from public, anon, authenticated;

-- IP del cliente según los encabezados que deja el gateway de Supabase
create or replace function private.client_ip()
returns text
language sql stable
set search_path = ''
as $$
  with h as (select nullif(current_setting('request.headers', true), '')::json as j)
  select nullif(trim(coalesce(j->>'cf-connecting-ip', j->>'x-real-ip',
                              split_part(coalesce(j->>'x-forwarded-for', ''), ',', 1))), '')
    from h
$$;

create or replace function private.throttle(p_key text, p_max int, p_window interval,
  p_msg text default 'Demasiados intentos seguidos. Probá de nuevo en unos minutos.')
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select count(*) from private.rate_hits where k = p_key and at > now() - p_window) >= p_max then
    raise exception '%', p_msg using errcode = 'P0001';
  end if;
  insert into private.rate_hits (k) values (p_key);
  if random() < 0.01 then
    delete from private.rate_hits where at < now() - interval '2 days';
  end if;
end $$;

-- Igual que throttle, pero por IP; si no se conoce la IP no limita (quedan los topes generales)
create or replace function private.throttle_ip(p_action text, p_max int, p_window interval)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v_ip text := private.client_ip();
begin
  if v_ip is null then return; end if;
  perform private.throttle(p_action || ':' || v_ip, p_max, p_window);
end $$;

revoke all on function private.client_ip(), private.throttle(text, int, interval, text),
  private.throttle_ip(text, int, interval) from public, anon, authenticated;

-- create_reservation: versión de producción + límite
CREATE OR REPLACE FUNCTION public.create_reservation(p_slug text, p_name text, p_phone text, p_date date, p_time time without time zone, p_people integer, p_email text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_birth_day integer DEFAULT NULL::integer, p_birth_month integer DEFAULT NULL::integer, p_birth_year integer DEFAULT NULL::integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rid uuid := private.restaurant_by_slug(p_slug);
  v_block public.calendar_entries;
begin
  -- límites anti-abuso: por IP y tope general por restaurante
  perform private.throttle_ip('reserva:h', 5, interval '1 hour');
  perform private.throttle_ip('reserva:d', 12, interval '1 day');
  perform private.throttle('reserva:' || coalesce(v_rid::text, '?'), 40, interval '1 hour', 'Recibimos muchas solicitudes seguidas. Probá de nuevo en un rato, por favor.');
  if v_rid is null then raise exception 'Restaurante inválido' using errcode = 'P0001'; end if;
  if p_date < current_date or p_date > current_date + 180 then
    raise exception 'Elegí una fecha dentro de los próximos 6 meses' using errcode = 'P0001';
  end if;
  select * into v_block from public.calendar_entries
   where restaurant_id = v_rid and kind = 'block' and p_date between date_from and date_to
   limit 1;
  if found then
    raise exception '%', coalesce(case when v_block.is_public then nullif(trim(v_block.message), '') end,
                                  'Ese día no tomamos reservas. Elegí otra fecha, por favor.')
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.reservations
       where restaurant_id = v_rid and phone = trim(p_phone) and created_at > now() - interval '1 day') >= 3 then
    raise exception 'Ya recibimos tus solicitudes. Te vamos a contactar.' using errcode = 'P0001';
  end if;
  if (p_birth_day is null) <> (p_birth_month is null)
     or (p_birth_month is not null and (p_birth_month not between 1 and 12 or p_birth_day not between 1 and 31))
     or (p_birth_year is not null and (p_birth_day is null or p_birth_year not between 1900 and extract(year from current_date)::int)) then
    raise exception 'Revisá la fecha de cumpleaños' using errcode = 'P0001';
  end if;

  insert into public.reservations (restaurant_id, name, phone, email, date, time, people, note, source)
  values (v_rid, trim(p_name), trim(p_phone), nullif(lower(trim(p_email)), ''), p_date, p_time, p_people,
          nullif(trim(p_note), ''), 'web');

  -- el trigger ya creó/actualizó al cliente: se le suma el cumpleaños si lo dejó
  if p_birth_day is not null then
    update public.customers
       set birth_day = p_birth_day, birth_month = p_birth_month,
           birth_year = coalesce(p_birth_year, birth_year)
     where restaurant_id = v_rid and phone_key = regexp_replace(trim(p_phone), '\D', '', 'g');
  end if;
  return true;
end $function$;

-- place_order: versión de producción + límite
CREATE OR REPLACE FUNCTION public.place_order(p_slug text, p_code text, p_items jsonb, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform private.throttle_ip('pedido', 40, interval '10 minutes');  -- alto: todo el salón puede compartir el wifi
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
end $function$;

-- request_bill: versión de producción + límite
CREATE OR REPLACE FUNCTION public.request_bill(p_slug text, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.throttle_ip('cuenta', 30, interval '10 minutes');
  update public.dining_tables set bill_requested_at = coalesce(bill_requested_at, now())
   where restaurant_id = private.restaurant_by_slug(p_slug) and code = upper(trim(p_code)) and active;
  return found;
end $function$;

-- subscribe: versión de producción + límite
CREATE OR REPLACE FUNCTION public.subscribe(p_slug text, p_email text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rid uuid := private.restaurant_by_slug(p_slug);
begin
  perform private.throttle_ip('suscripcion', 5, interval '1 hour');
  perform private.throttle('suscripcion:' || coalesce(v_rid::text, '?'), 100, interval '1 hour', 'Recibimos muchas solicitudes seguidas. Probá de nuevo en un rato, por favor.');
  if v_rid is null then raise exception 'Restaurante inválido' using errcode = 'P0001'; end if;
  insert into public.subscribers (restaurant_id, email) values (v_rid, lower(trim(p_email)))
  on conflict (restaurant_id, email) do nothing;
  return true;
end $function$;

-- table_info: versión de producción + límite
CREATE OR REPLACE FUNCTION public.table_info(p_slug text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rid uuid := private.restaurant_by_slug(p_slug);
  t public.dining_tables;
begin
  perform private.throttle_ip('mesa', 120, interval '10 minutes');  -- frena adivinar códigos de mesa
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
end $function$;
