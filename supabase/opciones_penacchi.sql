-- =====================================================================
-- PENACCHI · más opciones por plato (idempotente).
-- Suma a cada plato, sin tocar lo que ya está configurado:
--   1. grupos nuevos propios del plato (porción, corte, maridaje, tamaño…)
--   2. más elecciones en "Preferencias" (o crea el grupo si no existe)
--   3. "Alergias y dieta" en toda la comida (no en bebidas): avisos a cocina, sin cargo
-- Los ids nuevos empiezan con gx_/cx_ para no chocar con los existentes.
-- Después todo se sigue ajustando desde /admin/carta.
-- =====================================================================
do $$
declare
  v_rid  uuid := (select id from public.restaurants where slug = 'penacchi');
  r      record;
  d      public.dishes;
  o      jsonb;
  v_pref int;
  v_diet constant jsonb := '{"id":"gx_diet","name":"Alergias y dieta","min":0,"max":4,"choices":[
      {"id":"cx_tacc","name":"Celiaquía (sin TACC)","price":0},
      {"id":"cx_lact","name":"Intolerancia a la lactosa","price":0},
      {"id":"cx_nuts","name":"Alergia a frutos secos","price":0},
      {"id":"cx_veg","name":"Vegetariano","price":0}]}';
  v_tinto constant jsonb := '{"id":"gx_mari","name":"Maridaje sugerido","min":0,"max":1,"choices":[
      {"id":"cx_m_malb","name":"Copa de Malbec reserva","price":6500},
      {"id":"cx_m_cabf","name":"Copa de Cabernet Franc","price":7200},
      {"id":"cx_m_pino","name":"Copa de Pinot Noir patagónico","price":7400}]}';
  v_blanco constant jsonb := '{"id":"gx_mari","name":"Maridaje sugerido","min":0,"max":1,"choices":[
      {"id":"cx_m_char","name":"Copa de Chardonnay","price":6500},
      {"id":"cx_m_torr","name":"Copa de Torrontés de altura","price":6500},
      {"id":"cx_m_esp","name":"Copa de Espumante Extra Brut","price":7300}]}';
begin
  if v_rid is null then raise notice 'Penacchi no existe: nada que hacer'; return; end if;

  for r in select * from (values
    -- ---------------- ENTRADAS ----------------
    ('Burrata con tomates confitados',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Individual","price":0},
        {"id":"cx_comp","name":"Para compartir (burrata doble)","price":6900}]}]',
     '[{"id":"cx_tomap","name":"Tomates aparte","price":0},{"id":"cx_sinalb","name":"Sin albahaca","price":0}]'),
    ('Vitel toné de la casa',
     '[{"id":"gx_acom","name":"Para acompañar","min":0,"max":1,"choices":[
        {"id":"cx_hojas","name":"Ensalada de hojas verdes","price":2400},
        {"id":"cx_papnat","name":"Papas al natural con oliva","price":2200}]}]',
     '[{"id":"cx_salap","name":"Salsa aparte","price":0}]'),
    ('Carpaccio de lomo',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Individual","price":0},
        {"id":"cx_comp","name":"Para compartir","price":6200}]}]',
     '[{"id":"cx_sinparm","name":"Sin parmesano","price":0}]'),
    ('Provoleta Penacchi',
     '[{"id":"gx_porc","name":"Tamaño","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Individual","price":0},
        {"id":"cx_comp","name":"Doble para compartir","price":7400}]}]',
     '[{"id":"cx_sinhier","name":"Sin hierbas","price":0}]'),
    ('Tabla de fiambres tandilenses',
     '[{"id":"gx_mari","name":"Maridaje sugerido","min":0,"max":1,"choices":[
        {"id":"cx_m_malb","name":"Copa de Malbec reserva","price":6500},
        {"id":"cx_m_torr","name":"Copa de Torrontés de altura","price":6500},
        {"id":"cx_m_verm","name":"Vermut de la casa","price":6800}]}]',
     '[{"id":"cx_quesap","name":"Quesos aparte","price":0}]'),
    ('Langostinos al ajillo',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Clásica","price":0},
        {"id":"cx_comp","name":"Grande para compartir","price":7900}]}]',
     '[{"id":"cx_dorad","name":"Bien dorados","price":0}]'),

    -- ---------------- PASTAS ----------------
    ('Sorrentinos de jamón y queso',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_norm","name":"Normal","price":0},
        {"id":"cx_abun","name":"Abundante","price":4200}]}]',
     '[{"id":"cx_salap","name":"Salsa aparte","price":0},{"id":"cx_sinrall","name":"Sin queso rallado","price":0}]'),
    ('Tagliatelle al ragú',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_norm","name":"Normal","price":0},
        {"id":"cx_abun","name":"Abundante","price":4500}]}]',
     '[{"id":"cx_salap","name":"Salsa aparte","price":0}]'),
    ('Ravioles de calabaza',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_norm","name":"Normal","price":0},
        {"id":"cx_abun","name":"Abundante","price":4000}]}]',
     '[{"id":"cx_sinrall","name":"Sin queso rallado","price":0}]'),
    ('Risotto de hongos',
     '[{"id":"gx_vers","name":"Versión","min":1,"max":1,"choices":[
        {"id":"cx_clas","name":"Clásico con manteca y parmesano","price":0},
        {"id":"cx_vegan","name":"Vegano (oliva, sin lácteos)","price":0}]}]',
     '[{"id":"cx_sincebo","name":"Sin cebolla","price":0}]'),
    ('Ñoquis de papa',
     '[{"id":"gx_masa","name":"Tipo de ñoqui","min":1,"max":1,"choices":[
        {"id":"cx_papa","name":"De papa","price":0},
        {"id":"cx_espi","name":"De papa y espinaca","price":0},
        {"id":"cx_cala","name":"De calabaza","price":900}]},
       {"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_norm","name":"Normal","price":0},
        {"id":"cx_abun","name":"Abundante","price":3600}]}]',
     '[{"id":"cx_salap","name":"Salsa aparte","price":0}]'),
    ('Lasagna de la nonna',
     '[{"id":"gx_rell","name":"Relleno","min":1,"max":1,"choices":[
        {"id":"cx_bolo","name":"Bolognesa clásica","price":0},
        {"id":"cx_verd","name":"Verduras de estación y ricota","price":0}]}]',
     '[{"id":"cx_bech","name":"Bechamel liviana","price":0}]'),

    -- ---------------- PRINCIPALES ----------------
    ('Ojo de bife',
     '[{"id":"gx_peso","name":"Peso del corte","min":1,"max":1,"choices":[
        {"id":"cx_350","name":"350 g","price":0},
        {"id":"cx_500","name":"500 g","price":8900}]}]',
     '[{"id":"cx_tiras","name":"Cortado en tiras para compartir","price":0}]'),
    ('Bondiola braseada',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Individual","price":0},
        {"id":"cx_comp","name":"Para compartir","price":9800}]}]',
     '[{"id":"cx_desgr","name":"Bien desgrasada","price":0}]'),
    ('Pesca del día',
     '[{"id":"gx_metod","name":"Cocción","min":1,"max":1,"choices":[
        {"id":"cx_plan","name":"A la plancha","price":0},
        {"id":"cx_grill","name":"Grillada","price":0},
        {"id":"cx_horno","name":"Al horno con hierbas","price":0}]}]',
     '[{"id":"cx_sinpiel","name":"Sin piel","price":0}]'),
    ('Cordero patagónico',
     '[{"id":"gx_corte","name":"Corte","min":1,"max":1,"choices":[
        {"id":"cx_pal","name":"Paleta","price":0},
        {"id":"cx_cost","name":"Costillar","price":3900}]}]',
     '[{"id":"cx_desgr","name":"Bien desgrasado","price":0}]'),
    ('Milanesa a la napolitana',
     '[{"id":"gx_corte","name":"Corte","min":1,"max":1,"choices":[
        {"id":"cx_lomo","name":"Lomo","price":0},
        {"id":"cx_nalga","name":"Nalga","price":0},
        {"id":"cx_pollo","name":"Suprema de pollo","price":0}]}]',
     '[{"id":"cx_pomap","name":"Pomodoro aparte","price":0}]'),
    ('Pollo de campo',
     '[{"id":"gx_corte","name":"Presa","min":1,"max":1,"choices":[
        {"id":"cx_pata","name":"Pata y muslo","price":0},
        {"id":"cx_supr","name":"Suprema","price":0},
        {"id":"cx_medio","name":"Medio pollo para compartir","price":7200}]}]',
     '[{"id":"cx_sinpiel","name":"Sin piel","price":0}]'),

    -- ---------------- POSTRES ----------------
    ('Tiramisú',
     '[{"id":"gx_porc","name":"Porción","min":1,"max":1,"choices":[
        {"id":"cx_ind","name":"Individual","price":0},
        {"id":"cx_comp","name":"Doble para compartir","price":7900}]}]',
     '[{"id":"cx_2cuch","name":"Dos cucharas","price":0},{"id":"cx_sinalc","name":"Sin licor en el almíbar","price":0}]'),
    ('Panna cotta',
     '[{"id":"gx_acom","name":"Para acompañar","min":0,"max":1,"choices":[
        {"id":"cx_espr","name":"Shot de espresso","price":2200},
        {"id":"cx_limon","name":"Copita de limoncello","price":2200}]}]',
     '[{"id":"cx_2cuch","name":"Dos cucharas","price":0},{"id":"cx_cobap","name":"Cobertura aparte","price":0}]'),
    ('Flan casero',
     '[{"id":"gx_acom","name":"Para acompañar","min":0,"max":1,"choices":[
        {"id":"cx_espr","name":"Shot de espresso","price":2200},
        {"id":"cx_limon","name":"Copita de limoncello","price":2200}]}]',
     '[{"id":"cx_2cuch","name":"Dos cucharas","price":0},{"id":"cx_frio","name":"Bien frío","price":0}]'),
    ('Volcán de chocolate',
     '[{"id":"gx_acom","name":"Para acompañar","min":0,"max":1,"choices":[
        {"id":"cx_espr","name":"Shot de espresso","price":2200},
        {"id":"cx_amar","name":"Copita de Amaretto","price":3200}]}]',
     '[{"id":"cx_2cuch","name":"Dos cucharas","price":0},{"id":"cx_liq","name":"Centro bien líquido","price":0}]'),

    -- ---------------- BEBIDAS ----------------
    ('Vino por copa',
     '[{"id":"gx_picar","name":"Para picar","min":0,"max":2,"choices":[
        {"id":"cx_queso","name":"Queso tandilero en cubos","price":2600},
        {"id":"cx_aceit","name":"Aceitunas marinadas","price":1800},
        {"id":"cx_grisi","name":"Grisines caseros","price":1200}]}]',
     '[]'),
    ('Aperol Spritz',
     '[{"id":"gx_tam","name":"Tamaño","min":1,"max":1,"choices":[
        {"id":"cx_copa","name":"Copa","price":0},
        {"id":"cx_jarra","name":"Jarra para compartir (4 copas)","price":24000}]}]',
     '[{"id":"cx_sinhielo","name":"Sin hielo","price":0}]'),
    ('Negroni',
     '[]',
     '[{"id":"cx_twist","name":"Twist de naranja en vez de rodaja","price":0},{"id":"cx_sinhielo","name":"Sin hielo (up)","price":0}]'),
    ('Vermut de la casa',
     '[{"id":"gx_tam","name":"Tamaño","min":1,"max":1,"choices":[
        {"id":"cx_vaso","name":"Vaso","price":0},
        {"id":"cx_jarra","name":"Jarra para compartir (4 vasos)","price":19500}]}]',
     '[]'),
    ('Café & digestivos',
     '[{"id":"gx_dulce","name":"Para endulzar","min":0,"max":1,"choices":[
        {"id":"cx_azuc","name":"Azúcar","price":0},
        {"id":"cx_edulc","name":"Edulcorante","price":0},
        {"id":"cx_miel","name":"Miel serrana","price":0}]}]',
     '[]'),
    ('Sin alcohol',
     '[{"id":"gx_tam","name":"Tamaño","min":1,"max":1,"choices":[
        {"id":"cx_vaso","name":"Vaso","price":0},
        {"id":"cx_jarra","name":"Jarra de 1 litro para compartir","price":7800}]}]',
     '[]')
  ) v(dish, groups, pref) loop

    select * into d from public.dishes where restaurant_id = v_rid and name = r.dish;
    if not found then raise notice 'No encontré "%": lo salteo', r.dish; continue; end if;
    -- ya se aplicó antes: no duplicar
    if exists (select 1 from jsonb_array_elements(d.options) g where g->>'id' like 'gx\_%') then continue; end if;

    o := d.options;

    -- 1) grupos propios: los obligatorios nuevos van antes de los opcionales
    o := (select coalesce(jsonb_agg(g order by k, n), '[]'::jsonb) from (
            select g, case when (g->>'min')::int > 0 then 0 else 1 end k, n
              from jsonb_array_elements(o || r.groups::jsonb) with ordinality x(g, n)) s);

    -- 2) más preferencias
    if jsonb_array_length(r.pref::jsonb) > 0 then
      select (n - 1)::int into v_pref from jsonb_array_elements(o) with ordinality x(g, n)
       where g->>'name' = 'Preferencias' limit 1;
      if v_pref is not null then
        o := jsonb_set(o, array[v_pref::text, 'choices'], (o->v_pref->'choices') || r.pref::jsonb);
        o := jsonb_set(o, array[v_pref::text, 'max'], to_jsonb(least((o->v_pref->>'max')::int + 1, jsonb_array_length(o->v_pref->'choices'))));
      else
        o := o || jsonb_build_array(jsonb_build_object('id', 'gx_pref', 'name', 'Preferencias', 'min', 0,
                                                       'max', jsonb_array_length(r.pref::jsonb), 'choices', r.pref::jsonb));
      end if;
    end if;

    -- 3) maridaje para principales (tinto o blanco según el plato) + alergias en toda la comida
    if d.category = 'principales' then
      o := o || jsonb_build_array(case when d.name = 'Pesca del día' then v_blanco else v_tinto end);
    end if;
    if d.category <> 'bebidas' then
      o := o || jsonb_build_array(v_diet);
    end if;

    update public.dishes set options = o where id = d.id and restaurant_id = v_rid;
  end loop;
end $$;
