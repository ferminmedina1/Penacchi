// =====================================================================
// Servidor MCP del panel ("Conectar con Claude").
//
// Claude se conecta acá con OAuth 2.1 (Supabase Auth hace de servidor de
// autorización; la pantalla de consentimiento vive en /admin/oauth/).
// Cada pedido trae el token DEL USUARIO, así que todas las consultas pasan
// por la RLS de siempre. Además, cada herramienta declara qué roles pueden
// usarla y se valida contra el rol del usuario en ESE restaurante.
//
// Transporte: MCP "Streamable HTTP" sin estado (cada POST responde JSON).
// verify_jwt = false (config.toml): el gateway no debe rechazar el pedido
// sin token, porque el 401 con WWW-Authenticate es el que inicia el login.
// =====================================================================
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const PUBLIC_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_-kvuH0xLLFtDHEd69x9qtw_f2pB9zlZ';
const RESOURCE = `${SUPABASE_URL}/functions/v1/mcp`;
const ISSUER = Deno.env.get('MCP_AUTH_ISSUER') ?? `${SUPABASE_URL}/auth/v1`;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

type Role = 'owner' | 'admin' | 'staff' | 'kitchen';
const ALL: Role[] = ['owner', 'admin', 'staff', 'kitchen'];
const SALON: Role[] = ['owner', 'admin', 'staff'];
const MGMT: Role[] = ['owner', 'admin'];
const OWNER: Role[] = ['owner'];
const ROLE_LABEL: Record<Role, string> = { owner: 'Dueño', admin: 'Encargado', staff: 'Salón', kitchen: 'Cocina' };

type Restaurant = { id: string; slug: string; name: string; currency: string; timezone: string };
type Membership = { role: Role; restaurant: Restaurant };
type Ctx = { db: SupabaseClient; userId: string; email: string; memberships: Membership[]; jwt?: string };
type Args = Record<string, unknown>;

class ToolError extends Error {}

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, accept',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });

const metadataUrl = `${RESOURCE}/.well-known/oauth-protected-resource`;
const unauthorized = (msg: string) =>
  json({ error: 'invalid_token', error_description: msg }, 401, {
    // Solo ASCII: los encabezados con acentos los descarta el gateway
    'WWW-Authenticate': `Bearer resource_metadata="${metadataUrl}", error="invalid_token"`,
  });

const STATUSES = ['nuevo', 'preparando', 'servido', 'pagado', 'cancelado'];
const OPEN = ['nuevo', 'preparando', 'servido'];
const RES_STATUSES = ['pendiente', 'confirmada', 'cancelada', 'asistio'];

const str = (a: Args, k: string, max = 300): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new ToolError(`"${k}" tiene que ser texto.`);
  return v.trim().slice(0, max);
};
const num = (a: Args, k: string): number | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new ToolError(`"${k}" tiene que ser un número.`);
  return n;
};
const bool = (a: Args, k: string): boolean | undefined => {
  const v = a[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 'false') return v === 'true';
  throw new ToolError(`"${k}" tiene que ser verdadero o falso.`);
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const date = (a: Args, k: string) => {
  const v = str(a, k, 10);
  if (v !== undefined && !isDate(v)) throw new ToolError(`"${k}" tiene que tener el formato AAAA-MM-DD.`);
  return v;
};
const fail = (error: { message: string } | null) => {
  if (error) throw new ToolError(error.message);
};

// Fecha "de hoy" y límites de un día en la zona horaria del restaurante
const today = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const addDays = (d: string, n: number) => {
  const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
};
function tzOffsetMin(tz: string, at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map(x => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return (asUTC - at.getTime()) / 6e4;
}
// Inicio del día local `d` expresado en UTC
const dayStartUTC = (d: string, tz: string) => {
  const guess = new Date(d + 'T00:00:00Z');
  return new Date(guess.getTime() - tzOffsetMin(tz, guess) * 6e4).toISOString();
};
const localParts = (iso: string, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
};
const localTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const round2 = (n: number) => Math.round(n * 100) / 100;

// Elige el restaurante del pedido y verifica el rol del usuario en él
function pick(ctx: Ctx, args: Args, roles: Role[], action: string): Membership {
  const slug = str(args, 'restaurante', 40)?.toLowerCase();
  let m: Membership | undefined;
  if (slug) {
    m = ctx.memberships.find(x => x.restaurant.slug === slug || x.restaurant.name.toLowerCase() === slug);
    if (!m) throw new ToolError(`No tenés acceso a "${slug}". Tus restaurantes: ${ctx.memberships.map(x => x.restaurant.slug).join(', ')}.`);
  } else if (ctx.memberships.length === 1) {
    m = ctx.memberships[0];
  } else {
    const ok = ctx.memberships.filter(x => roles.includes(x.role));
    if (ok.length === 1) m = ok[0];
    else throw new ToolError(`Tenés acceso a varios restaurantes (${ctx.memberships.map(x => x.restaurant.slug).join(', ')}). Indicá "restaurante".`);
  }
  if (!roles.includes(m.role)) {
    throw new ToolError(`Tu rol en ${m.restaurant.name} (${ROLE_LABEL[m.role]}) no permite ${action}.`);
  }
  return m;
}

const tableIdByNumber = async (ctx: Ctx, rid: string, n: number) => {
  const { data, error } = await ctx.db.from('dining_tables').select('id').eq('restaurant_id', rid).eq('number', n).maybeSingle();
  fail(error);
  if (!data) throw new ToolError(`No existe la mesa ${n}.`);
  return data.id as number;
};
const tableNumbers = async (ctx: Ctx, rid: string) => {
  const { data, error } = await ctx.db.from('dining_tables').select('id,number,label').eq('restaurant_id', rid);
  fail(error);
  return new Map((data ?? []).map(t => [t.id as number, t]));
};
const fmtItems = (items: { name: string; qty: number; unit_price?: number; options?: { group?: string; name: string; price?: number }[]; note?: string | null }[]) =>
  (items ?? []).map(i => ({
    plato: i.name, cantidad: i.qty,
    ...(i.unit_price !== undefined ? { precio_unitario: Number(i.unit_price) } : {}),
    ...(i.options?.length ? { opciones: i.options.map(o => (o.group ? `${o.group}: ` : '') + o.name) } : {}),
    ...(i.note ? { nota: i.note } : {}),
  }));

// ---------------------------------------------------------------------
// Herramientas
// ---------------------------------------------------------------------
const restauranteProp = {
  restaurante: { type: 'string', description: 'Slug del restaurante (ej. "penacchi"). Solo hace falta si tenés acceso a más de uno.' },
};
type Tool = {
  name: string; title: string; description: string; roles: Role[];
  input: Record<string, unknown>; required?: string[];
  readOnly?: boolean; destructive?: boolean;
  run: (ctx: Ctx, a: Args) => Promise<unknown>;
};

const TOOLS: Tool[] = [
  {
    name: 'mis_restaurantes', title: 'Mis restaurantes', roles: ALL, readOnly: true,
    description: 'Lista los restaurantes a los que tenés acceso, tu rol en cada uno y qué herramientas podés usar. Llamala primero si no sabés con qué restaurante trabajar.',
    input: {},
    run: async ctx => ({
      usuario: ctx.email,
      restaurantes: ctx.memberships.map(m => ({
        slug: m.restaurant.slug, nombre: m.restaurant.name, rol: ROLE_LABEL[m.role],
        herramientas: TOOLS.filter(t => t.roles.includes(m.role)).map(t => t.name),
      })),
    }),
  },
  {
    name: 'ver_mesas', title: 'Ver mesas', roles: ALL, readOnly: true,
    description: 'Estado actual de las mesas: libres, ocupadas (con pedidos abiertos) o pidiendo la cuenta, con el total abierto de cada una.',
    input: { ...restauranteProp },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, ALL, 'ver las mesas');
      const [t, o] = await Promise.all([
        ctx.db.from('dining_tables').select('id,number,label,seats,bill_requested_at').eq('restaurant_id', r.id).eq('active', true).order('number'),
        ctx.db.from('orders').select('id,table_id,status,total,created_at').eq('restaurant_id', r.id).in('status', OPEN),
      ]);
      fail(t.error); fail(o.error);
      return (t.data ?? []).map(m => {
        const os = (o.data ?? []).filter(x => x.table_id === m.id);
        return {
          mesa: m.number, nombre: m.label, lugares: m.seats,
          estado: m.bill_requested_at ? 'pide la cuenta' : os.length ? 'ocupada' : 'libre',
          ...(m.bill_requested_at ? { pidio_la_cuenta_a_las: localTime(m.bill_requested_at, r.timezone) } : {}),
          pedidos_abiertos: os.length,
          total_abierto: round2(os.reduce((s, x) => s + Number(x.total), 0)),
          pedidos_nuevos: os.filter(x => x.status === 'nuevo').length,
        };
      });
    },
  },
  {
    name: 'ver_pedidos', title: 'Ver pedidos', roles: ALL, readOnly: true,
    description: 'Pedidos con sus platos, opciones y notas. Por defecto, los abiertos (nuevo, preparando, servido). Para la cocina, usá estados ["nuevo","preparando"].',
    input: {
      ...restauranteProp,
      estados: { type: 'array', items: { type: 'string', enum: STATUSES }, description: 'Filtrar por estado. Por defecto: nuevo, preparando, servido.' },
      mesa: { type: 'integer', description: 'Número de mesa (opcional).' },
      fecha: { type: 'string', description: 'Solo pedidos de ese día (AAAA-MM-DD). Por defecto, sin filtro de fecha.' },
    },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, ALL, 'ver los pedidos');
      const estados = Array.isArray(a.estados) && a.estados.length ? a.estados.map(String) : OPEN;
      if (estados.some(e => !STATUSES.includes(e))) throw new ToolError(`Estados válidos: ${STATUSES.join(', ')}.`);
      let q = ctx.db.from('orders')
        .select('id,table_id,status,note,total,created_at,order_items(name,qty,unit_price,options,note)')
        .eq('restaurant_id', r.id).in('status', estados).order('created_at').limit(150);
      const mesa = num(a, 'mesa');
      if (mesa !== undefined) q = q.eq('table_id', await tableIdByNumber(ctx, r.id, mesa));
      const f = date(a, 'fecha');
      if (f) q = q.gte('created_at', dayStartUTC(f, r.timezone)).lt('created_at', dayStartUTC(addDays(f, 1), r.timezone));
      const [{ data, error }, tables] = await Promise.all([q, tableNumbers(ctx, r.id)]);
      fail(error);
      return (data ?? []).map(o => ({
        pedido_id: o.id, mesa: tables.get(o.table_id)?.number, estado: o.status,
        hora: localTime(o.created_at, r.timezone), total: Number(o.total),
        ...(o.note ? { nota: o.note } : {}), platos: fmtItems(o.order_items),
      }));
    },
  },
  {
    name: 'cambiar_estado_pedido', title: 'Cambiar estado de un pedido', roles: ALL,
    description: 'Cambia el estado de un pedido. Cocina solo puede pasarlo a "preparando" o "servido". Salón, encargado y dueño también pueden marcarlo "pagado" o "cancelado". Confirmá con el usuario antes de cancelar.',
    input: {
      ...restauranteProp,
      pedido_id: { type: 'integer' },
      estado: { type: 'string', enum: STATUSES },
    },
    required: ['pedido_id', 'estado'],
    run: async (ctx, a) => {
      const m = pick(ctx, a, ALL, 'cambiar pedidos');
      const estado = str(a, 'estado', 20)!;
      if (!STATUSES.includes(estado)) throw new ToolError(`Estados válidos: ${STATUSES.join(', ')}.`);
      if (m.role === 'kitchen' && !['preparando', 'servido'].includes(estado)) {
        throw new ToolError('Desde cocina solo se puede marcar un pedido como "preparando" o "servido".');
      }
      const { data, error } = await ctx.db.from('orders').update({ status: estado })
        .eq('restaurant_id', m.restaurant.id).eq('id', num(a, 'pedido_id')!).select('id,status').maybeSingle();
      fail(error);
      if (!data) throw new ToolError('No encontré ese pedido en este restaurante.');
      return { ok: true, pedido_id: data.id, estado: data.status };
    },
  },
  {
    name: 'ver_carta', title: 'Ver carta', roles: ALL, readOnly: true,
    description: 'Platos de la carta con precio, disponibilidad, descripción y opciones (con su adicional).',
    input: {
      ...restauranteProp,
      categoria: { type: 'string', description: 'Filtrar por categoría (opcional).' },
      solo_disponibles: { type: 'boolean', description: 'Solo platos disponibles. Por defecto: todos.' },
    },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, ALL, 'ver la carta');
      let q = ctx.db.from('dishes').select('id,category,name,description,price,available,sort,options,allow_note')
        .eq('restaurant_id', r.id).order('category').order('sort').order('id');
      const cat = str(a, 'categoria', 30);
      if (cat) q = q.eq('category', cat.toLowerCase());
      if (bool(a, 'solo_disponibles')) q = q.eq('available', true);
      const { data, error } = await q;
      fail(error);
      return {
        moneda: r.currency,
        platos: (data ?? []).map(d => ({
          plato_id: d.id, categoria: d.category, nombre: d.name, precio: Number(d.price), disponible: d.available, orden: d.sort,
          ...(d.description ? { descripcion: d.description } : {}),
          ...(d.options?.length ? {
            opciones: d.options.map((g: { name: string; min: number; max: number; choices: { name: string; price: number }[] }) => ({
              grupo: g.name, obligatoria: g.min > 0, maximo: g.max,
              opciones: g.choices.map(c => c.price ? `${c.name} (+${c.price})` : c.name),
            })),
          } : {}),
        })),
      };
    },
  },
  {
    name: 'ver_reservas', title: 'Ver reservas', roles: SALON, readOnly: true,
    description: 'Reservas entre dos fechas (por defecto, de hoy a 7 días). Se puede filtrar por estado.',
    input: {
      ...restauranteProp,
      desde: { type: 'string', description: 'AAAA-MM-DD. Por defecto: hoy.' },
      hasta: { type: 'string', description: 'AAAA-MM-DD, inclusive. Por defecto: desde + 7 días.' },
      estado: { type: 'string', enum: RES_STATUSES },
    },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, SALON, 'ver reservas');
      const desde = date(a, 'desde') ?? today(r.timezone);
      const hasta = date(a, 'hasta') ?? addDays(desde, 7);
      let q = ctx.db.from('reservations').select('id,name,phone,email,date,time,people,note,status,table_id,source')
        .eq('restaurant_id', r.id).gte('date', desde).lte('date', hasta).order('date').order('time').limit(300);
      const e = str(a, 'estado', 20);
      if (e) q = q.eq('status', e);
      const [{ data, error }, tables] = await Promise.all([q, tableNumbers(ctx, r.id)]);
      fail(error);
      return (data ?? []).map(x => ({
        reserva_id: x.id, fecha: x.date, hora: String(x.time).slice(0, 5), nombre: x.name, telefono: x.phone,
        ...(x.email ? { email: x.email } : {}), personas: x.people, estado: x.status,
        ...(x.table_id ? { mesa: tables.get(x.table_id)?.number } : {}), ...(x.note ? { nota: x.note } : {}), origen: x.source,
      }));
    },
  },
  {
    name: 'crear_reserva', title: 'Crear reserva', roles: SALON,
    description: 'Carga una reserva desde el panel (por teléfono, en persona…). Queda "confirmada" salvo que se indique otro estado.',
    input: {
      ...restauranteProp,
      nombre: { type: 'string' }, telefono: { type: 'string' },
      fecha: { type: 'string', description: 'AAAA-MM-DD' }, hora: { type: 'string', description: 'HH:MM (24 h)' },
      personas: { type: 'integer', minimum: 1, maximum: 30 },
      email: { type: 'string' }, nota: { type: 'string' },
      mesa: { type: 'integer', description: 'Número de mesa a asignar (opcional).' },
      estado: { type: 'string', enum: ['pendiente', 'confirmada'] },
    },
    required: ['nombre', 'telefono', 'fecha', 'hora', 'personas'],
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, SALON, 'crear reservas');
      const hora = str(a, 'hora', 5)!;
      if (!/^\d{2}:\d{2}$/.test(hora)) throw new ToolError('"hora" tiene que tener el formato HH:MM.');
      const mesa = num(a, 'mesa');
      const row = {
        restaurant_id: r.id, name: str(a, 'nombre', 80)!, phone: str(a, 'telefono', 30)!, date: date(a, 'fecha')!, time: hora,
        people: num(a, 'personas')!, email: str(a, 'email', 120)?.toLowerCase() ?? null, note: str(a, 'nota') ?? null,
        status: str(a, 'estado', 20) ?? 'confirmada', source: 'admin',
        table_id: mesa !== undefined ? await tableIdByNumber(ctx, r.id, mesa) : null,
      };
      const { data, error } = await ctx.db.from('reservations').insert(row).select('id').single();
      fail(error);
      return { ok: true, reserva_id: data.id };
    },
  },
  {
    name: 'actualizar_reserva', title: 'Actualizar reserva', roles: SALON,
    description: 'Cambia el estado (confirmar, cancelar, marcar que asistió), la fecha, la hora, la cantidad de personas, la nota o la mesa de una reserva.',
    input: {
      ...restauranteProp,
      reserva_id: { type: 'integer' },
      estado: { type: 'string', enum: RES_STATUSES },
      fecha: { type: 'string' }, hora: { type: 'string' },
      personas: { type: 'integer', minimum: 1, maximum: 30 }, nota: { type: 'string' },
      mesa: { type: ['integer', 'null'], description: 'Número de mesa, o null para sacar la asignación.' },
    },
    required: ['reserva_id'],
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, SALON, 'modificar reservas');
      const patch: Record<string, unknown> = {};
      const e = str(a, 'estado', 20); if (e) { if (!RES_STATUSES.includes(e)) throw new ToolError('Estado inválido.'); patch.status = e; }
      const f = date(a, 'fecha'); if (f) patch.date = f;
      const h = str(a, 'hora', 5); if (h) { if (!/^\d{2}:\d{2}$/.test(h)) throw new ToolError('"hora" tiene que ser HH:MM.'); patch.time = h; }
      const p = num(a, 'personas'); if (p !== undefined) patch.people = p;
      const n = str(a, 'nota'); if (n !== undefined) patch.note = n;
      if (a.mesa === null) patch.table_id = null;
      else { const m = num(a, 'mesa'); if (m !== undefined) patch.table_id = await tableIdByNumber(ctx, r.id, m); }
      if (!Object.keys(patch).length) throw new ToolError('No indicaste nada para cambiar.');
      const { data, error } = await ctx.db.from('reservations').update(patch)
        .eq('restaurant_id', r.id).eq('id', num(a, 'reserva_id')!).select('id,status,date,time,people').maybeSingle();
      fail(error);
      if (!data) throw new ToolError('No encontré esa reserva en este restaurante.');
      return { ok: true, reserva: data };
    },
  },
  {
    name: 'cerrar_mesa', title: 'Cobrar y liberar una mesa', roles: SALON, destructive: true,
    description: 'Marca como "pagado" todos los pedidos abiertos de una mesa y borra el aviso de "pide la cuenta". Con solo_atender_aviso=true, únicamente borra el aviso (cuenta llevada) sin cobrar. Confirmá con el usuario antes de cobrar.',
    input: {
      ...restauranteProp,
      mesa: { type: 'integer', description: 'Número de mesa.' },
      solo_atender_aviso: { type: 'boolean' },
    },
    required: ['mesa'],
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, SALON, 'cerrar mesas');
      const tid = await tableIdByNumber(ctx, r.id, num(a, 'mesa')!);
      let cobrado = 0, pedidos = 0;
      if (!bool(a, 'solo_atender_aviso')) {
        const { data, error } = await ctx.db.from('orders').update({ status: 'pagado' })
          .eq('restaurant_id', r.id).eq('table_id', tid).in('status', OPEN).select('id,total');
        fail(error);
        pedidos = data?.length ?? 0;
        cobrado = round2((data ?? []).reduce((s, x) => s + Number(x.total), 0));
      }
      const { error } = await ctx.db.from('dining_tables').update({ bill_requested_at: null }).eq('restaurant_id', r.id).eq('id', tid);
      fail(error);
      return { ok: true, mesa: num(a, 'mesa'), pedidos_cobrados: pedidos, total_cobrado: cobrado };
    },
  },
  {
    name: 'editar_plato', title: 'Editar plato', roles: MGMT,
    description: 'Cambia el precio, la disponibilidad (agotado / disponible), el nombre, la descripción, la categoría o el orden de un plato. Usá ver_carta para obtener el plato_id. Para cambios masivos de precios, mostrale al usuario la lista antes de aplicarlos.',
    input: {
      ...restauranteProp,
      plato_id: { type: 'integer' },
      precio: { type: 'number', minimum: 0 }, disponible: { type: 'boolean' },
      nombre: { type: 'string' }, descripcion: { type: 'string' },
      categoria: { type: 'string' }, orden: { type: 'integer' },
    },
    required: ['plato_id'],
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, MGMT, 'editar la carta');
      const patch: Record<string, unknown> = {};
      const p = num(a, 'precio'); if (p !== undefined) { if (p < 0) throw new ToolError('El precio no puede ser negativo.'); patch.price = round2(p); }
      const d = bool(a, 'disponible'); if (d !== undefined) patch.available = d;
      const n = str(a, 'nombre', 120); if (n) patch.name = n;
      if (a.descripcion !== undefined) patch.description = str(a, 'descripcion') ?? null;
      const c = str(a, 'categoria', 30); if (c) patch.category = c.toLowerCase();
      const o = num(a, 'orden'); if (o !== undefined) patch.sort = Math.trunc(o);
      if (!Object.keys(patch).length) throw new ToolError('No indicaste nada para cambiar.');
      const { data, error } = await ctx.db.from('dishes').update(patch)
        .eq('restaurant_id', r.id).eq('id', num(a, 'plato_id')!).select('id,name,price,available,category').maybeSingle();
      fail(error);
      if (!data) throw new ToolError('No encontré ese plato en este restaurante.');
      return { ok: true, plato: { ...data, price: Number(data.price) } };
    },
  },
  {
    name: 'crear_plato', title: 'Crear plato', roles: MGMT,
    description: 'Agrega un plato a la carta. La categoría va en minúsculas sin espacios (ej. "pastas", "postres"); usá las que ya existen en ver_carta.',
    input: {
      ...restauranteProp,
      categoria: { type: 'string' }, nombre: { type: 'string' }, precio: { type: 'number', minimum: 0 },
      descripcion: { type: 'string' }, disponible: { type: 'boolean' }, orden: { type: 'integer' },
    },
    required: ['categoria', 'nombre', 'precio'],
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, MGMT, 'editar la carta');
      const { data, error } = await ctx.db.from('dishes').insert({
        restaurant_id: r.id, category: str(a, 'categoria', 30)!.toLowerCase(), name: str(a, 'nombre', 120)!,
        price: round2(num(a, 'precio')!), description: str(a, 'descripcion') ?? null,
        available: bool(a, 'disponible') ?? true, sort: Math.trunc(num(a, 'orden') ?? 0),
      }).select('id').single();
      fail(error);
      return { ok: true, plato_id: data.id };
    },
  },
  {
    name: 'ver_suscriptores', title: 'Ver lista de "Avisame"', roles: MGMT, readOnly: true,
    description: 'Correos que se anotaron en "Avisame" desde la web (para newsletters y anuncios).',
    input: { ...restauranteProp },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, MGMT, 'ver la lista de correos');
      const { data, error } = await ctx.db.from('subscribers').select('email,created_at')
        .eq('restaurant_id', r.id).order('created_at', { ascending: false }).limit(2000);
      fail(error);
      return { cantidad: data?.length ?? 0, correos: (data ?? []).map(s => ({ email: s.email, desde: s.created_at.slice(0, 10) })) };
    },
  },
  {
    name: 'ver_equipo', title: 'Ver equipo', roles: OWNER, readOnly: true,
    description: 'Personas con acceso al panel y su rol. Solo para el dueño.',
    input: { ...restauranteProp },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, OWNER, 'ver el equipo');
      const { data, error } = await ctx.db.rpc('team_list', { p_restaurant: r.id });
      fail(error);
      return (data ?? []).map((m: { email: string; name: string | null; role: Role }) => ({ email: m.email, nombre: m.name, rol: ROLE_LABEL[m.role] }));
    },
  },
  {
    name: 'reporte_ventas', title: 'Reporte de ventas', roles: OWNER, readOnly: true,
    description: 'Ventas entre dos fechas: total, cantidad de pedidos, ticket promedio, ventas por día y por hora, platos más pedidos y cancelaciones. Solo para el dueño. Por defecto, los últimos 7 días (incluido hoy).',
    input: {
      ...restauranteProp,
      desde: { type: 'string', description: 'AAAA-MM-DD' },
      hasta: { type: 'string', description: 'AAAA-MM-DD, inclusive.' },
    },
    run: async (ctx, a) => {
      const { restaurant: r } = pick(ctx, a, OWNER, 'ver reportes');
      const hasta = date(a, 'hasta') ?? today(r.timezone);
      const desde = date(a, 'desde') ?? addDays(hasta, -6);
      if (desde > hasta) throw new ToolError('"desde" no puede ser posterior a "hasta".');
      if (Date.parse(hasta) - Date.parse(desde) > 366 * 864e5) throw new ToolError('El rango máximo es de un año.');
      const from = dayStartUTC(desde, r.timezone), to = dayStartUTC(addDays(hasta, 1), r.timezone);

      type O = { id: number; status: string; total: number; created_at: string; order_items: { name: string; qty: number; unit_price: number }[] };
      const orders: O[] = [];
      for (let off = 0; off < 20000; off += 1000) {
        const { data, error } = await ctx.db.from('orders').select('id,status,total,created_at,order_items(name,qty,unit_price)')
          .eq('restaurant_id', r.id).gte('created_at', from).lt('created_at', to).order('id').range(off, off + 999);
        fail(error);
        orders.push(...(data as O[]));
        if (!data || data.length < 1000) break;
      }
      const ok = orders.filter(o => o.status !== 'cancelado');
      const total = ok.reduce((s, o) => s + Number(o.total), 0);
      const byDay: Record<string, { ventas: number; pedidos: number }> = {};
      const byHour: Record<number, number> = {};
      const dishes: Record<string, { cantidad: number; ventas: number }> = {};
      for (const o of ok) {
        const { day, hour } = localParts(o.created_at, r.timezone);
        (byDay[day] ??= { ventas: 0, pedidos: 0 }); byDay[day].ventas += Number(o.total); byDay[day].pedidos++;
        byHour[hour] = (byHour[hour] ?? 0) + Number(o.total);
        for (const i of o.order_items ?? []) {
          (dishes[i.name] ??= { cantidad: 0, ventas: 0 });
          dishes[i.name].cantidad += i.qty; dishes[i.name].ventas += i.qty * Number(i.unit_price);
        }
      }
      const canc = orders.filter(o => o.status === 'cancelado');
      return {
        restaurante: r.name, moneda: r.currency, desde, hasta,
        ventas_total: round2(total), pedidos: ok.length, ticket_promedio: ok.length ? round2(total / ok.length) : 0,
        pedidos_abiertos_sin_cobrar: ok.filter(o => OPEN.includes(o.status)).length,
        cancelados: { pedidos: canc.length, monto: round2(canc.reduce((s, o) => s + Number(o.total), 0)) },
        por_dia: Object.entries(byDay).sort().map(([d, v]) => ({ fecha: d, ventas: round2(v.ventas), pedidos: v.pedidos })),
        por_hora: Object.entries(byHour).sort((x, y) => +x[0] - +y[0]).map(([h, v]) => ({ hora: `${h.padStart(2, '0')}:00`, ventas: round2(v) })),
        platos_mas_pedidos: Object.entries(dishes).sort((x, y) => y[1].cantidad - x[1].cantidad).slice(0, 15)
          .map(([n, v]) => ({ plato: n, cantidad: v.cantidad, ventas: round2(v.ventas) })),
      };
    },
  },
];

// ---------------------------------------------------------------------
// Protocolo MCP (JSON-RPC)
// ---------------------------------------------------------------------
type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const visibleTools = (ctx: Ctx) => {
  const roles = new Set(ctx.memberships.map(m => m.role));
  return TOOLS.filter(t => t.roles.some(r => roles.has(r)));
};

async function handle(msg: Rpc, ctx: Ctx): Promise<unknown> {
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      const r = ctx.memberships.map(m => `${m.restaurant.name} (${m.restaurant.slug}) como ${ROLE_LABEL[m.role]}`).join('; ');
      return {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'restaurante-panel', title: 'Panel del restaurante', version: '1.0.0' },
        instructions:
          `Herramientas del panel interno del restaurante. El usuario ${ctx.email} tiene acceso a: ${r || 'ningún restaurante'}. ` +
          'Solo ves las herramientas que su rol permite. Respondé en castellano rioplatense. ' +
          'Antes de cobrar, cancelar o cambiar precios, confirmá con el usuario. Los importes están en la moneda del restaurante.',
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return {
        tools: visibleTools(ctx).map(t => ({
          name: t.name, title: t.title, description: t.description,
          inputSchema: { type: 'object', properties: t.input, ...(t.required ? { required: t.required } : {}), additionalProperties: false },
          annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false },
        })),
      };
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const tool = visibleTools(ctx).find(t => t.name === name);
      if (!tool) throw Object.assign(new Error(`Herramienta desconocida o no permitida: ${name}`), { code: -32602 });
      const args = (msg.params?.arguments ?? {}) as Args;
      try {
        const out = await tool.run(ctx, args);
        return { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] };
      } catch (e) {
        const text = e instanceof ToolError ? e.message : 'Error inesperado. Probá de nuevo.';
        if (!(e instanceof ToolError)) console.error(name, e);
        return { content: [{ type: 'text', text }], isError: true };
      }
    }
    default:
      throw Object.assign(new Error(`Método no soportado: ${msg.method}`), { code: -32601 });
  }
}

// ---------------------------------------------------------------------
// URL personal (…/mcp/k/<token>): el token identifica al usuario. Se abre una sesión
// de corta vida A SU NOMBRE (enlace mágico generado y canjeado acá, sin mandar correos),
// así todo sigue pasando por la RLS con sus permisos; al terminar el pedido se cierra.
// ---------------------------------------------------------------------
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const admin = SERVICE_KEY ? createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const forbidden = () => json({ error: 'URL inválida o revocada. Generá una nueva desde el panel → Conectar con Claude.' }, 403);

async function sessionFromUrlToken(token: string): Promise<string | Response> {
  if (!admin || !/^rk_[A-Za-z0-9_-]{20,64}$/.test(token)) return forbidden();
  const { data: rows, error } = await admin.rpc('mcp_token_user', { p_token: token });
  const row = (rows as { user_id: string; email: string }[] | null)?.[0];
  if (error || !row?.email) return forbidden();
  const { data: link, error: le } = await admin.auth.admin.generateLink({ type: 'magiclink', email: row.email });
  const hash = link?.properties?.hashed_token;
  if (le || !hash) { console.error('generateLink', le); return json({ error: 'server_error' }, 500); }
  const anon = createClient(SUPABASE_URL, PUBLIC_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: s, error: ve } = await anon.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
  if (ve || !s.session) { console.error('verifyOtp', ve); return json({ error: 'server_error' }, 500); }
  return s.session.access_token;
}
// Cierra la sesión temporal después de responder (no deja sesiones colgadas)
const closeSession = (jwt: string) => {
  const p = admin?.auth.admin.signOut(jwt, 'local').catch(() => {});
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(p);
};

async function authenticate(req: Request, urlToken?: string): Promise<Ctx | Response> {
  let token: string | undefined;
  if (urlToken) {
    const t = await sessionFromUrlToken(urlToken);
    if (t instanceof Response) return t;
    token = t;
  } else {
    token = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1];
  }
  if (!token) return unauthorized('Falta iniciar sesión');
  const db = createClient(SUPABASE_URL, PUBLIC_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // getUser valida el token contra Supabase Auth (firma, vencimiento y sesión activa)
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u.user) return unauthorized('Sesión vencida o inválida');
  const { data: ms, error: me } = await db.from('memberships')
    .select('role,restaurant:restaurants(id,slug,name,currency,timezone)').eq('user_id', u.user.id);
  if (me) return json({ error: 'server_error' }, 500);
  const memberships = (ms ?? []).filter(m => m.restaurant) as unknown as Membership[];
  return { db, userId: u.user.id, email: u.user.email ?? '', memberships, jwt: urlToken ? token : undefined };
}

Deno.serve(async req => {
  const path = new URL(req.url).pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  // Metadatos del recurso protegido (RFC 9728): le dicen a Claude dónde iniciar sesión
  if (req.method === 'GET' && path.endsWith('oauth-protected-resource')) {
    return json({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ['header'],
      resource_name: 'Panel del restaurante',
    });
  }
  if (req.method !== 'POST') return json({ error: 'Usá POST (MCP Streamable HTTP sin sesión).' }, 405, { Allow: 'POST' });

  const urlToken = path.match(/\/k\/([^/]+)\/?$/)?.[1];
  const ctx = await authenticate(req, urlToken);
  if (ctx instanceof Response) return ctx;
  try { return await serve(req, ctx); }
  finally { if (ctx.jwt) closeSession(ctx.jwt); }
});

async function serve(req: Request, ctx: Ctx): Promise<Response> {

  let body: Rpc | Rpc[];
  try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }, 400); }

  const one = async (m: Rpc) => {
    if (m.id === undefined || m.id === null) return null;   // notificación: no lleva respuesta
    try { return { jsonrpc: '2.0', id: m.id, result: await handle(m, ctx) }; }
    catch (e) { return { jsonrpc: '2.0', id: m.id, error: { code: (e as { code?: number }).code ?? -32603, message: (e as Error).message } }; }
  };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(one))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202, headers: cors });
  }
  const out = await one(body);
  return out ? json(out) : new Response(null, { status: 202, headers: cors });
}
