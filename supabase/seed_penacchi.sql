-- =====================================================================
-- Alta del tenant PENACCHI (idempotente). Para otro restaurante, copiar
-- este archivo cambiando slug, nombre, mesas y carta.
-- =====================================================================
insert into public.restaurants (slug, name, address, currency)
values ('penacchi', 'Penacchi', 'Belgrano y Rodríguez, Tandil', 'ARS')
on conflict (slug) do nothing;

with r as (select id from public.restaurants where slug = 'penacchi')
insert into public.dining_tables (restaurant_id, number, seats)
select r.id, n, case when n <= 4 then 2 when n <= 10 then 4 else 6 end
  from r, generate_series(1, 12) n
on conflict (restaurant_id, number) do nothing;

with r as (select id from public.restaurants where slug = 'penacchi')
insert into public.dishes (restaurant_id, category, name, description, price, sort)
select r.id, v.* from r, (values
  ('entradas','Burrata con tomates confitados','Albahaca, oliva extra virgen y pan de masa madre.', 14500, 1),
  ('entradas','Vitel toné de la casa','Peceto braseado, salsa clásica y alcaparras fritas.', 12800, 2),
  ('entradas','Carpaccio de lomo','Rúcula, parmesano en lascas y limón.', 13900, 3),
  ('entradas','Provoleta Penacchi','Hierbas de la sierra, miel y nueces tostadas.', 11500, 4),
  ('entradas','Tabla de fiambres tandilenses','Salame, bondiola, quesos de la región y encurtidos.', 21000, 5),
  ('entradas','Langostinos al ajillo','Oliva, ajo laminado, guindilla y perejil.', 18900, 6),
  ('pastas','Sorrentinos de jamón y queso','Crema de hongos de pino o pomodoro.', 16500, 1),
  ('pastas','Tagliatelle al ragú','Ragú de osobuco cocido ocho horas.', 17800, 2),
  ('pastas','Ravioles de calabaza','Manteca de salvia y almendras.', 15900, 3),
  ('pastas','Risotto de hongos','Hongos de estación, parmesano y aceite de trufa.', 18500, 4),
  ('pastas','Ñoquis de papa','Cuatro quesos o salsa rosa.', 14200, 5),
  ('pastas','Lasagna de la nonna','Capas de pasta fresca, bolognesa y bechamel.', 17200, 6),
  ('principales','Ojo de bife','Papas rústicas, chimichurri de la casa.', 26900, 1),
  ('principales','Bondiola braseada','Puré de batatas y reducción de malbec.', 21500, 2),
  ('principales','Pesca del día','Vegetales grillados y salsa de alcaparras.', 23800, 3),
  ('principales','Cordero patagónico','Cocción lenta, romero y papas al horno.', 29500, 4),
  ('principales','Milanesa a la napolitana','Lomo, jamón, mozzarella y pomodoro.', 19900, 5),
  ('principales','Pollo de campo','Limón, hierbas y vegetales asados.', 18700, 6),
  ('postres','Tiramisú','Receta clásica, café de especialidad.', 8900, 1),
  ('postres','Panna cotta','Frutos rojos de la sierra.', 7900, 2),
  ('postres','Flan casero','Dulce de leche y crema.', 6900, 3),
  ('postres','Volcán de chocolate','Helado de vainilla.', 9500, 4),
  ('bebidas','Vino por copa','Selección semanal de tintos, blancos y espumantes.', 6500, 1),
  ('bebidas','Aperol Spritz','Aperol, espumante y soda.', 8500, 2),
  ('bebidas','Negroni','Gin, vermut rosso y Campari.', 9200, 3),
  ('bebidas','Vermut de la casa','Con soda, naranja y aceitunas.', 6800, 4),
  ('bebidas','Café & digestivos','Espresso, limoncello y amaro.', 4500, 5),
  ('bebidas','Sin alcohol','Limonadas, aguas saborizadas y jugos.', 4200, 6)
) as v(category, name, description, price, sort)
where not exists (select 1 from public.dishes d where d.restaurant_id = r.id);

-- Dar acceso al panel a un usuario (crearlo antes en Supabase → Authentication → Users):
-- insert into public.memberships (restaurant_id, user_id, role, name)
-- select r.id, u.id, 'owner', 'Dueño'
--   from public.restaurants r, auth.users u
--  where r.slug = 'penacchi' and u.email = 'CORREO_DEL_DUEÑO';
