-- =====================================================================
-- Plataforma de restaurantes — esquema multi-tenant
-- Cada restaurante es un tenant (public.restaurants). Todas las tablas de
-- negocio llevan restaurant_id y las FKs son COMPUESTAS (restaurant_id, id)
-- para que un dato nunca pueda apuntar a otro restaurante.
-- =====================================================================

create schema if not exists private;          -- no expuesto por la Data API
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------
-- Tenants y miembros
-- ---------------------------------------------------------------------
create table public.restaurants (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name       text not null check (char_length(name) between 1 and 120),
  currency   text not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  timezone   text not null default 'America/Argentina/Buenos_Aires',
  address    text,
  phone      text,
  instagram  text,
  settings   jsonb not null default '{}'::jsonb,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.memberships (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null default 'staff' check (role in ('owner','admin','staff','kitchen')),
  name          text,
  created_at    timestamptz not null default now(),
  primary key (restaurant_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

-- Restaurantes del usuario actual (opcionalmente filtrando por rol).
-- SECURITY DEFINER en esquema privado (no expuesto) para que las políticas de
-- memberships puedan consultarse a sí mismas sin recursión. Siempre filtra por auth.uid().
create function private.my_restaurants(roles text[] default null)
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.restaurant_id
    from public.memberships m
   where m.user_id = (select auth.uid())
     and (roles is null or m.role = any (roles));
$$;
revoke all on function private.my_restaurants(text[]) from public;
grant execute on function private.my_restaurants(text[]) to authenticated;

-- Código corto de mesa (sin 0/O/1/I)
create function private.new_table_code()
returns text
language sql volatile security invoker
set search_path = ''
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
    from generate_series(1, 6);
$$;
revoke all on function private.new_table_code() from public;
grant execute on function private.new_table_code() to authenticated;

-- ---------------------------------------------------------------------
-- Operación
-- ---------------------------------------------------------------------
create table public.dining_tables (
  id                bigint generated always as identity primary key,
  restaurant_id     uuid not null references public.restaurants(id) on delete cascade,
  number            int  not null check (number > 0),
  label             text check (char_length(label) <= 60),
  seats             int  not null default 4 check (seats between 1 and 30),
  code              text not null default private.new_table_code() check (code ~ '^[A-Z0-9]{6}$'),
  active            boolean not null default true,
  bill_requested_at timestamptz,
  created_at        timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (restaurant_id, number),
  unique (restaurant_id, code)
);

create table public.dishes (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  category      text not null check (category ~ '^[a-z0-9_-]{2,30}$'),
  name          text not null check (char_length(name) between 1 and 120),
  description   text check (char_length(description) <= 300),
  price         numeric(12,2) not null default 0 check (price >= 0),
  available     boolean not null default true,
  sort          int not null default 0,
  created_at    timestamptz not null default now(),
  unique (restaurant_id, id)
);
create index dishes_restaurant_idx on public.dishes (restaurant_id, category, sort);

create table public.orders (
  id            bigint generated always as identity primary key,
  restaurant_id uuid   not null references public.restaurants(id) on delete cascade,
  table_id      bigint not null,
  status        text not null default 'nuevo' check (status in ('nuevo','preparando','servido','pagado','cancelado')),
  note          text check (char_length(note) <= 300),
  total         numeric(12,2) not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, table_id) references public.dining_tables (restaurant_id, id) on delete restrict
);
create index orders_restaurant_status_idx on public.orders (restaurant_id, status);
create index orders_restaurant_created_idx on public.orders (restaurant_id, created_at);
create index orders_table_idx on public.orders (restaurant_id, table_id);

create table public.order_items (
  id            bigint generated always as identity primary key,
  restaurant_id uuid   not null,
  order_id      bigint not null,
  dish_id       bigint,
  name          text not null,
  category      text,
  unit_price    numeric(12,2) not null,
  qty           int not null check (qty between 1 and 20),
  foreign key (restaurant_id, order_id) references public.orders (restaurant_id, id) on delete cascade,
  foreign key (restaurant_id, dish_id)  references public.dishes (restaurant_id, id) on delete set null (dish_id)
);
create index order_items_order_idx on public.order_items (restaurant_id, order_id);
create index order_items_dish_idx on public.order_items (restaurant_id, dish_id);

create table public.reservations (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 80),
  phone         text not null check (char_length(phone) between 6 and 30),
  email         text check (char_length(email) <= 120),
  date          date not null,
  time          time not null,
  people        int  not null check (people between 1 and 30),
  note          text check (char_length(note) <= 300),
  status        text not null default 'pendiente' check (status in ('pendiente','confirmada','cancelada','asistio')),
  table_id      bigint,
  source        text not null default 'web' check (source in ('web','admin')),
  created_at    timestamptz not null default now(),
  foreign key (restaurant_id, table_id) references public.dining_tables (restaurant_id, id) on delete set null (table_id)
);
create index reservations_restaurant_date_idx on public.reservations (restaurant_id, date);

create table public.subscribers (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  email         text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 120),
  source        text not null default 'web',
  created_at    timestamptz not null default now(),
  unique (restaurant_id, email)
);

create function private.touch_updated_at()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger orders_touch before update on public.orders
for each row execute function private.touch_updated_at();

-- =====================================================================
-- RLS: todo aislado por restaurant_id
-- =====================================================================
alter table public.restaurants   enable row level security;
alter table public.memberships   enable row level security;
alter table public.dining_tables enable row level security;
alter table public.dishes        enable row level security;
alter table public.orders        enable row level security;
alter table public.order_items   enable row level security;
alter table public.reservations  enable row level security;
alter table public.subscribers   enable row level security;

revoke all on public.restaurants, public.memberships, public.dining_tables, public.dishes,
              public.orders, public.order_items, public.reservations, public.subscribers
  from anon, authenticated;

-- Permisos de tabla/columna (qué se puede tocar). Las filas las decide RLS.
grant select on public.restaurants, public.memberships, public.dining_tables, public.dishes,
                public.orders, public.order_items, public.reservations, public.subscribers to authenticated;
grant update (name, address, phone, instagram, settings, currency, timezone) on public.restaurants to authenticated;
grant insert, delete on public.memberships to authenticated;
grant update (role, name) on public.memberships to authenticated;
grant insert, delete on public.dining_tables to authenticated;
grant update (number, label, seats, code, active, bill_requested_at) on public.dining_tables to authenticated;
grant insert, delete on public.dishes to authenticated;
grant update (category, name, description, price, available, sort) on public.dishes to authenticated;
grant update (status, note) on public.orders to authenticated;
grant insert, delete on public.reservations to authenticated;
grant update (name, phone, email, date, time, people, note, status, table_id) on public.reservations to authenticated;
grant delete on public.subscribers to authenticated;

-- restaurants
create policy r_select on public.restaurants for select to authenticated
  using (id in (select private.my_restaurants()));
create policy r_update on public.restaurants for update to authenticated
  using (id in (select private.my_restaurants(array['owner','admin'])))
  with check (id in (select private.my_restaurants(array['owner','admin'])));

-- memberships: cada uno ve a su equipo; solo el dueño administra el equipo
create policy m_select on public.memberships for select to authenticated
  using (restaurant_id in (select private.my_restaurants()));
create policy m_insert on public.memberships for insert to authenticated
  with check (restaurant_id in (select private.my_restaurants(array['owner'])));
create policy m_update on public.memberships for update to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner'])))
  with check (restaurant_id in (select private.my_restaurants(array['owner'])));
create policy m_delete on public.memberships for delete to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner'])) and user_id <> (select auth.uid()));

-- mesas: todo el equipo las ve y marca "cuenta llevada"; alta/baja solo dueño/admin
create policy t_select on public.dining_tables for select to authenticated
  using (restaurant_id in (select private.my_restaurants()));
create policy t_update on public.dining_tables for update to authenticated
  using (restaurant_id in (select private.my_restaurants()))
  with check (restaurant_id in (select private.my_restaurants()));
create policy t_insert on public.dining_tables for insert to authenticated
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin'])));
create policy t_delete on public.dining_tables for delete to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin'])));

-- carta: la ve el equipo, la edita dueño/admin
create policy d_select on public.dishes for select to authenticated
  using (restaurant_id in (select private.my_restaurants()));
create policy d_insert on public.dishes for insert to authenticated
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin'])));
create policy d_update on public.dishes for update to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin'])))
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin'])));
create policy d_delete on public.dishes for delete to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin'])));

-- pedidos: el equipo los ve y cambia su estado (se crean solo vía place_order)
create policy o_select on public.orders for select to authenticated
  using (restaurant_id in (select private.my_restaurants()));
create policy o_update on public.orders for update to authenticated
  using (restaurant_id in (select private.my_restaurants()))
  with check (restaurant_id in (select private.my_restaurants()));
create policy oi_select on public.order_items for select to authenticated
  using (restaurant_id in (select private.my_restaurants()));

-- reservas: todo el equipo (menos cocina)
create policy res_all on public.reservations for all to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])))
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])));

-- correos: dueño/admin
create policy s_select on public.subscribers for select to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin'])));
create policy s_delete on public.subscribers for delete to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin'])));

-- =====================================================================
-- API PÚBLICA (anon). Son las ÚNICAS puertas para el público: el rol anon
-- no tiene acceso a ninguna tabla. SECURITY DEFINER a propósito: validan
-- restaurante + mesa y calculan precios en el servidor.
-- =====================================================================
create function private.restaurant_by_slug(p_slug text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.restaurants where slug = lower(trim(p_slug)) and active;
$$;
revoke all on function private.restaurant_by_slug(text) from public;

-- Carta pública SIN precios
create function public.public_menu(p_slug text)
returns table (id bigint, category text, name text, description text, sort int)
language sql stable security definer set search_path = '' as $$
  select d.id, d.category, d.name, d.description, d.sort
    from public.dishes d
   where d.restaurant_id = private.restaurant_by_slug(p_slug) and d.available
   order by d.sort, d.id;
$$;

-- Mesa + precios (solo con código de mesa válido de ESE restaurante)
create function public.table_info(p_slug text, p_code text)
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
                         where d.restaurant_id = v_rid and d.available), '{}'::jsonb));
end $$;

-- Crear pedido. p_items = [{"id": 3, "qty": 2}, ...]
create function public.place_order(p_slug text, p_code text, p_items jsonb, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rid   uuid := private.restaurant_by_slug(p_slug);
  t       public.dining_tables;
  v_order bigint;
  v_total numeric(12,2);
  v_count int;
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

  insert into public.order_items (restaurant_id, order_id, dish_id, name, category, unit_price, qty)
  select v_rid, v_order, d.id, d.name, d.category, d.price,
         least(greatest(sum(greatest((i->>'qty')::int, 0)), 1), 20)
    from jsonb_array_elements(p_items) i
    join public.dishes d on d.restaurant_id = v_rid and d.id = (i->>'id')::bigint and d.available
   group by d.id, d.name, d.category, d.price;

  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'Los platos elegidos no están disponibles' using errcode = 'P0001'; end if;

  select coalesce(sum(unit_price * qty), 0) into v_total
    from public.order_items where restaurant_id = v_rid and order_id = v_order;
  update public.orders set total = v_total where id = v_order;

  return jsonb_build_object('order_id', v_order, 'total', v_total, 'table', t.number);
end $$;

-- El cliente pide la cuenta
create function public.request_bill(p_slug text, p_code text)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.dining_tables set bill_requested_at = coalesce(bill_requested_at, now())
   where restaurant_id = private.restaurant_by_slug(p_slug) and code = upper(trim(p_code)) and active;
  return found;
end $$;

-- Reserva desde la web
create function public.create_reservation(
  p_slug text, p_name text, p_phone text, p_date date, p_time time, p_people int,
  p_email text default null, p_note text default null)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_rid uuid := private.restaurant_by_slug(p_slug);
begin
  if v_rid is null then raise exception 'Restaurante inválido' using errcode = 'P0001'; end if;
  if p_date < current_date or p_date > current_date + 180 then
    raise exception 'Elegí una fecha dentro de los próximos 6 meses' using errcode = 'P0001';
  end if;
  if (select count(*) from public.reservations
       where restaurant_id = v_rid and phone = trim(p_phone) and created_at > now() - interval '1 day') >= 3 then
    raise exception 'Ya recibimos tus solicitudes. Te vamos a contactar.' using errcode = 'P0001';
  end if;
  insert into public.reservations (restaurant_id, name, phone, email, date, time, people, note, source)
  values (v_rid, trim(p_name), trim(p_phone), nullif(lower(trim(p_email)), ''), p_date, p_time, p_people,
          nullif(trim(p_note), ''), 'web');
  return true;
end $$;

-- "Avisame"
create function public.subscribe(p_slug text, p_email text)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_rid uuid := private.restaurant_by_slug(p_slug);
begin
  if v_rid is null then raise exception 'Restaurante inválido' using errcode = 'P0001'; end if;
  insert into public.subscribers (restaurant_id, email) values (v_rid, lower(trim(p_email)))
  on conflict (restaurant_id, email) do nothing;
  return true;
end $$;

revoke all on function public.public_menu(text), public.table_info(text, text),
  public.place_order(text, text, jsonb, text), public.request_bill(text, text),
  public.create_reservation(text, text, text, date, time, int, text, text),
  public.subscribe(text, text) from public;
grant execute on function public.public_menu(text), public.table_info(text, text),
  public.place_order(text, text, jsonb, text), public.request_bill(text, text),
  public.create_reservation(text, text, text, date, time, int, text, text),
  public.subscribe(text, text) to anon, authenticated;

-- =====================================================================
-- Tiempo real (RLS aplica: cada usuario recibe solo eventos de sus restaurantes)
-- =====================================================================
alter publication supabase_realtime add table public.orders, public.dining_tables, public.reservations;
