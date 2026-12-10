-- =====================================================================
-- Calendario (interno + público) y Cumpleaños de clientes
--
-- calendar_entries: fechas bloqueadas, fechas especiales (con color) y notas.
--   · is_public = true  → aparece en el calendario de reservas de la web.
--   · kind = 'block'    → SIEMPRE impide reservar ese día (aunque sea interno;
--                         en ese caso la web solo dice "No disponible").
--   · roles             → qué roles del equipo lo ven en el panel (el dueño ve todo).
--   · Dueño/encargado crean cualquier cosa; salón y cocina solo notas internas propias.
--
-- customers: clientes del restaurante (se crean/actualizan solos con cada reserva)
--   con cumpleaños opcional (día + mes, año opcional).
-- birthday_greetings: registro de "ya lo saludamos este año".
--
-- Preferencias en restaurants.settings:
--   settings.calendar.public = { holidays, festive, commercial }  (qué muestra la web)
--   settings.birthdays       = { message, gift }                   (mensaje de WhatsApp)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Calendario
-- ---------------------------------------------------------------------
create table public.calendar_entries (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  kind          text not null check (kind in ('block','special','note')),
  date_from     date not null,
  date_to       date not null,
  title         text not null check (char_length(trim(title)) between 1 and 80),
  message       text check (char_length(message) <= 400),
  color         text check (color ~ '^#[0-9A-Fa-f]{6}$'),
  is_public     boolean not null default false,
  roles         text[] not null default array['owner','admin','staff','kitchen'],
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, id),
  check (date_to >= date_from and date_to - date_from <= 366),
  check (cardinality(roles) >= 1 and roles <@ array['owner','admin','staff','kitchen']),
  check (kind <> 'note' or not is_public)                    -- las notas son siempre internas
);
create index calendar_entries_range_idx on public.calendar_entries (restaurant_id, date_from, date_to);
create trigger calendar_entries_touch before update on public.calendar_entries
for each row execute function private.touch_updated_at();

alter table public.calendar_entries enable row level security;
revoke all on public.calendar_entries from anon, authenticated;
grant select, insert, delete on public.calendar_entries to authenticated;
grant update (kind, date_from, date_to, title, message, color, is_public, roles) on public.calendar_entries to authenticated;

-- Ver: el dueño ve todo; el resto, lo dirigido a su rol o lo que creó.
create policy ce_select on public.calendar_entries for select to authenticated
  using (exists (select 1 from public.memberships m
                  where m.restaurant_id = calendar_entries.restaurant_id
                    and m.user_id = (select auth.uid())
                    and (m.role = 'owner' or m.role = any (calendar_entries.roles)
                         or calendar_entries.created_by = (select auth.uid()))));
-- Crear: dueño/encargado cualquier cosa; salón/cocina solo notas internas a su nombre.
create policy ce_insert on public.calendar_entries for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurants(array['owner','admin']))
    or (restaurant_id in (select private.my_restaurants())
        and kind = 'note' and not is_public and created_by = (select auth.uid())));
create policy ce_update on public.calendar_entries for update to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin']))
         or (restaurant_id in (select private.my_restaurants()) and created_by = (select auth.uid())))
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin']))
         or (restaurant_id in (select private.my_restaurants()) and created_by = (select auth.uid())
             and kind = 'note' and not is_public));
create policy ce_delete on public.calendar_entries for delete to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin']))
         or (restaurant_id in (select private.my_restaurants()) and created_by = (select auth.uid())));

-- ---------------------------------------------------------------------
-- Clientes y cumpleaños
-- ---------------------------------------------------------------------
create table public.customers (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name          text not null check (char_length(trim(name)) between 2 and 80),
  phone         text not null check (char_length(phone) between 6 and 30),
  phone_key     text generated always as (regexp_replace(phone, '\D', '', 'g')) stored,
  email         text check (char_length(email) <= 120),
  birth_day     smallint check (birth_day between 1 and 31),
  birth_month   smallint check (birth_month between 1 and 12),
  birth_year    smallint check (birth_year between 1900 and 2100),
  notes         text check (char_length(notes) <= 500),
  source        text not null default 'web' check (source in ('web','admin')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (restaurant_id, phone_key),
  check ((birth_day is null) = (birth_month is null)),
  check (birth_year is null or birth_day is not null)
);
create index customers_birthday_idx on public.customers (restaurant_id, birth_month, birth_day);
create trigger customers_touch before update on public.customers
for each row execute function private.touch_updated_at();

create table public.birthday_greetings (
  restaurant_id uuid not null,
  customer_id   bigint not null,
  year          smallint not null check (year between 2000 and 2100),
  channel       text not null default 'whatsapp' check (channel in ('whatsapp','email','llamada','en persona')),
  greeted_by    uuid default auth.uid() references auth.users(id) on delete set null,
  greeted_at    timestamptz not null default now(),
  primary key (restaurant_id, customer_id, year),
  foreign key (restaurant_id, customer_id) references public.customers (restaurant_id, id) on delete cascade
);

alter table public.customers enable row level security;
alter table public.birthday_greetings enable row level security;
revoke all on public.customers, public.birthday_greetings from anon, authenticated;
grant select, insert, delete on public.customers, public.birthday_greetings to authenticated;
grant update (name, phone, email, birth_day, birth_month, birth_year, notes) on public.customers to authenticated;

-- Mismo alcance que las reservas: dueño, encargado y salón (cocina no ve datos de clientes).
create policy cu_all on public.customers for all to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])))
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])));
create policy bg_all on public.birthday_greetings for all to authenticated
  using (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])))
  with check (restaurant_id in (select private.my_restaurants(array['owner','admin','staff'])));

-- Cada reserva (web o panel) da de alta o actualiza al cliente por teléfono.
create function private.upsert_customer_from_reservation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if regexp_replace(new.phone, '\D', '', 'g') = '' then return new; end if;
  insert into public.customers (restaurant_id, name, phone, email, source)
  values (new.restaurant_id, new.name, new.phone, new.email, new.source)
  on conflict (restaurant_id, phone_key) do update
     set name  = excluded.name,
         email = coalesce(excluded.email, public.customers.email);
  return new;
end $$;
revoke all on function private.upsert_customer_from_reservation() from public;
create trigger reservations_customer after insert on public.reservations
for each row execute function private.upsert_customer_from_reservation();

-- Clientes que ya reservaron antes de esta migración
insert into public.customers (restaurant_id, name, phone, email, source, created_at)
select distinct on (r.restaurant_id, regexp_replace(r.phone, '\D', '', 'g'))
       r.restaurant_id, r.name, r.phone, r.email, r.source, r.created_at
  from public.reservations r
 where regexp_replace(r.phone, '\D', '', 'g') <> ''
 order by r.restaurant_id, regexp_replace(r.phone, '\D', '', 'g'), r.created_at desc
on conflict (restaurant_id, phone_key) do nothing;

-- ---------------------------------------------------------------------
-- API pública
-- ---------------------------------------------------------------------
-- Calendario público para el selector de fecha de la web.
create function public.public_calendar(p_slug text, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rid uuid := private.restaurant_by_slug(p_slug);
  v_to  date := least(p_to, p_from + 400);
begin
  if v_rid is null then return null; end if;
  return jsonb_build_object(
    'show', coalesce((select settings->'calendar'->'public' from public.restaurants where id = v_rid), '{}'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', e.date_from, 'to', e.date_to, 'kind', e.kind,
               -- un bloqueo interno no revela su motivo
               'title',   case when e.is_public then e.title else 'No disponible' end,
               'message', case when e.is_public then e.message end,
               'color',   case when e.is_public then e.color end)
             order by e.date_from)
        from public.calendar_entries e
       where e.restaurant_id = v_rid
         and (e.is_public or e.kind = 'block')
         and e.kind <> 'note'
         and e.date_to >= p_from and e.date_from <= v_to), '[]'::jsonb));
end $$;

-- Reserva desde la web: ahora rechaza días bloqueados y guarda el cumpleaños.
drop function public.create_reservation(text, text, text, date, time, int, text, text);
create function public.create_reservation(
  p_slug text, p_name text, p_phone text, p_date date, p_time time, p_people int,
  p_email text default null, p_note text default null,
  p_birth_day int default null, p_birth_month int default null, p_birth_year int default null)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_rid uuid := private.restaurant_by_slug(p_slug);
  v_block public.calendar_entries;
begin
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
end $$;

revoke all on function public.public_calendar(text, date, date),
  public.create_reservation(text, text, text, date, time, int, text, text, int, int, int) from public;
grant execute on function public.public_calendar(text, date, date),
  public.create_reservation(text, text, text, date, time, int, text, text, int, int, int) to anon, authenticated;

alter publication supabase_realtime add table public.calendar_entries;
