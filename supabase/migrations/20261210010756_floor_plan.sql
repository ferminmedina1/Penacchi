-- =====================================================================
-- Plano del salón: pisos, mesas posicionadas, objetos y empleados.
-- Unidades del plano: centímetros (un piso de 1200 x 800 = 12 m x 8 m).
-- =====================================================================

create table public.floors (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 40),
  width         int  not null default 1200 check (width between 300 and 6000),
  height        int  not null default 800  check (height between 300 and 6000),
  sort          int  not null default 0,
  created_at    timestamptz not null default now(),
  unique (restaurant_id, id)
);
create index floors_restaurant_idx on public.floors (restaurant_id, sort);

-- Empleados del local (no son usuarios del panel: son las personas que aparecen en el plano)
create table public.employees (
  id            bigint generated always as identity primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 60),
  role          text not null default 'mozo' check (role in ('mozo','bartender','cocina','encargado','caja','recepcion','bacha')),
  color         text not null default '#9A7420' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  phone         text check (char_length(phone) <= 30),
  active        boolean not null default true,
  floor_id      bigint,
  x             int,
  y             int,
  created_at    timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, floor_id) references public.floors (restaurant_id, id) on delete set null (floor_id)
);
create index employees_restaurant_idx on public.employees (restaurant_id);

alter table public.dining_tables
  add column floor_id    bigint,
  add column x           int not null default 40,
  add column y           int not null default 40,
  add column w           int not null default 90  check (w between 40 and 800),
  add column h           int not null default 90  check (h between 40 and 800),
  add column shape       text not null default 'round' check (shape in ('round','square','rect')),
  add column rotation    int not null default 0 check (rotation between -360 and 360),
  add column employee_id bigint,
  add foreign key (restaurant_id, floor_id)    references public.floors (restaurant_id, id)    on delete set null (floor_id),
  add foreign key (restaurant_id, employee_id) references public.employees (restaurant_id, id) on delete set null (employee_id);
create index dining_tables_floor_idx on public.dining_tables (restaurant_id, floor_id);

create table public.floor_objects (
  id            bigint generated always as identity primary key,
  restaurant_id uuid   not null references public.restaurants(id) on delete cascade,
  floor_id      bigint not null,
  kind          text   not null check (kind in ('wall','bar','column','door','window','plant','sofa','stage','kitchen','bathroom','cashier','stairs','label')),
  label         text   check (char_length(label) <= 40),
  x             int    not null default 0,
  y             int    not null default 0,
  w             int    not null default 100 check (w between 10 and 6000),
  h             int    not null default 100 check (h between 10 and 6000),
  rotation      int    not null default 0 check (rotation between -360 and 360),
  created_at    timestamptz not null default now(),
  foreign key (restaurant_id, floor_id) references public.floors (restaurant_id, id) on delete cascade
);
create index floor_objects_floor_idx on public.floor_objects (restaurant_id, floor_id);

-- ---------- Seguridad ----------
alter table public.floors        enable row level security;
alter table public.employees     enable row level security;
alter table public.floor_objects enable row level security;
revoke all on public.floors, public.employees, public.floor_objects from anon, authenticated;

grant select, insert, delete on public.floors, public.employees, public.floor_objects to authenticated;
grant update (name, width, height, sort) on public.floors to authenticated;
grant update (name, role, color, phone, active, floor_id, x, y) on public.employees to authenticated;
grant update (floor_id, kind, label, x, y, w, h, rotation) on public.floor_objects to authenticated;
grant update (floor_id, x, y, w, h, shape, rotation, employee_id) on public.dining_tables to authenticated;

do $$
declare t text;
begin
  foreach t in array array['floors','employees','floor_objects'] loop
    execute format('create policy fp_select on public.%I for select to authenticated
                    using (restaurant_id in (select private.my_restaurants()))', t);
    execute format('create policy fp_insert on public.%I for insert to authenticated
                    with check (restaurant_id in (select private.my_restaurants(array[''owner'',''admin''])))', t);
    execute format('create policy fp_update on public.%I for update to authenticated
                    using (restaurant_id in (select private.my_restaurants(array[''owner'',''admin''])))
                    with check (restaurant_id in (select private.my_restaurants(array[''owner'',''admin''])))', t);
    execute format('create policy fp_delete on public.%I for delete to authenticated
                    using (restaurant_id in (select private.my_restaurants(array[''owner'',''admin''])))', t);
  end loop;
end $$;

-- Mover/redimensionar mesas en el plano: solo dueño/admin.
-- (El equipo sigue pudiendo marcar "cuenta llevada" con la política t_update existente,
--  pero este trigger impide que alguien sin rol de gestión cambie la geometría o el mozo.)
create function private.guard_table_layout()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.floor_id, new.x, new.y, new.w, new.h, new.shape, new.rotation, new.employee_id, new.number, new.seats, new.code, new.active, new.label)
     is distinct from
     (old.floor_id, old.x, old.y, old.w, old.h, old.shape, old.rotation, old.employee_id, old.number, old.seats, old.code, old.active, old.label)
     and current_setting('role', true) = 'authenticated'
     and not exists (select 1 from public.memberships m
                      where m.restaurant_id = new.restaurant_id and m.user_id = (select auth.uid())
                        and m.role in ('owner','admin')) then
    raise exception 'Solo dueño o encargado pueden modificar las mesas' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger dining_tables_layout_guard before update on public.dining_tables
for each row execute function private.guard_table_layout();

-- ---------- Plano inicial para cada restaurante existente ----------
insert into public.floors (restaurant_id, name, sort)
select r.id, 'Planta baja', 0 from public.restaurants r
where not exists (select 1 from public.floors f where f.restaurant_id = r.id);

-- Acomoda las mesas existentes en una grilla prolija dentro del primer piso
with f as (
  select distinct on (restaurant_id) restaurant_id, id from public.floors order by restaurant_id, sort, id
), t as (
  select dt.id, f.id as floor_id, row_number() over (partition by dt.restaurant_id order by dt.number) - 1 as i, dt.seats
    from public.dining_tables dt join f on f.restaurant_id = dt.restaurant_id
   where dt.floor_id is null
)
update public.dining_tables d
   set floor_id = t.floor_id,
       x = 120 + (t.i % 6) * 170,
       y = 140 + (t.i / 6) * 260,
       shape = case when t.seats <= 2 then 'round' when t.seats <= 4 then 'square' else 'rect' end,
       w = case when t.seats <= 2 then 80 when t.seats <= 4 then 100 else 150 end,
       h = case when t.seats <= 2 then 80 when t.seats <= 4 then 100 else 90 end
  from t where d.id = t.id;
