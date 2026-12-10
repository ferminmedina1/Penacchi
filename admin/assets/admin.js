/* PENACCHI — núcleo del panel /admin: cliente Supabase, login, menú lateral y utilidades */
import '../../assets/js/scrollbar.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// Anti-clickjacking: el panel nunca se muestra dentro de otra página (GitHub Pages no permite X-Frame-Options)
if (window.top !== window.self) {
  document.documentElement.innerHTML = '';
  throw new Error('El panel no se puede mostrar dentro de otra página.');
}

const C = window.PENACCHI_CONFIG || {};
export const configured = !!(C.supabaseUrl && C.supabaseKey);
/* "Recordar mis datos": con la casilla marcada la sesión se guarda en localStorage
   (sigue abierta al volver); sin marcar, en sessionStorage (se cierra con el navegador). */
const LS = (() => { try { return window.localStorage; } catch (e) { return null; } })();
const SS = (() => { try { return window.sessionStorage; } catch (e) { return null; } })();
const remembering = () => LS?.getItem('adm-remember') !== '0';
const authStorage = {
  getItem: k => SS?.getItem(k) ?? LS?.getItem(k) ?? null,
  setItem: (k, v) => {
    const [use, other] = remembering() ? [LS, SS] : [SS, LS];
    try { use?.setItem(k, v); other?.removeItem(k); } catch (e) {}
  },
  removeItem: k => { try { LS?.removeItem(k); SS?.removeItem(k); } catch (e) {} }
};
/* "Ver como": el dueño previsualiza el panel con el rol (y el nombre) de otra persona.
   Es solo una vista: los datos se leen con la sesión del dueño y NINGÚN cambio se guarda
   (este fetch corta toda escritura antes de que salga del navegador). */
const VIEWAS_KEY = 'adm-viewas';
export const getViewAs = () => { try { return JSON.parse(SS?.getItem(VIEWAS_KEY) || 'null'); } catch (e) { return null; } };
export const setViewAs = v => { try { v ? SS?.setItem(VIEWAS_KEY, JSON.stringify(v)) : SS?.removeItem(VIEWAS_KEY); } catch (e) {} };
const READ_RPCS = ['/rpc/team_list'];
function guardedFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method) && (
    (url.includes('/rest/v1/') && !READ_RPCS.some(r => url.includes(r))) ||
    url.includes('/storage/v1/object') || (url.includes('/auth/v1/user') && method === 'PUT'));
  if (ctx.viewAs && write) {
    toast(`Modo <strong>Ver como</strong>: los cambios no se guardan.`, true);
    return Promise.resolve(new Response(JSON.stringify({ message: 'Modo "Ver como": solo lectura', code: 'viewas' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
  }
  return fetch(input, init);
}
export const sb = configured
  ? createClient(C.supabaseUrl, C.supabaseKey, { auth: { storage: authStorage, persistSession: true }, global: { fetch: guardedFetch } })
  : null;

/* Restaurante (tenant) activo y rol del usuario en él. Se completa en boot().
   role = rol con el que se dibuja el panel (el elegido en "Ver como"); realRole = el verdadero. */
export const ctx = { rid: null, restaurant: null, role: null, realRole: null, uid: null, viewAs: null, memberships: [], permissions: {} };
export const can = (...roles) => roles.includes(ctx.role);
export const hasPermission = permission => ctx.role === 'owner' && !ctx.viewAs
  ? true
  : ctx.permissions?.[permission] === true;
export const developerEmail = String(C.developerEmail || '').trim().toLowerCase();
export const displayRole = (role, email = '') =>
  role === 'owner' && (ctx.isDeveloper || String(email).trim().toLowerCase() === developerEmail)
    ? 'Developer'
    : ROLE_LABEL[role] || role;

/* ---------- utilidades ---------- */
export const $ = (s, c = document) => c.querySelector(s);
export const $$ = (s, c = document) => [...c.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let nf = new Intl.NumberFormat('es-AR', { style: 'currency', currency: C.currency || 'ARS', maximumFractionDigits: 0 });
export const money = n => nf.format(Number(n) || 0);
export const int = n => new Intl.NumberFormat('es-AR').format(Number(n) || 0);
export const time = d => new Date(d).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
export const dateLong = d => new Date(d + (String(d).length === 10 ? 'T00:00' : '')).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
export const isoDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export const ago = d => {
  const m = Math.round((Date.now() - new Date(d)) / 6e4);
  return m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`;
};
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export function toast(msg, err = false) {
  let box = $('.toast');
  if (!box) { box = document.createElement('div'); box.className = 'toast'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = err ? 'err' : ''; el.innerHTML = msg;
  box.appendChild(el); setTimeout(() => el.remove(), 4200);
}

export function confirmDialog(message, { title = 'Confirmar', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = true } = {}) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg--narrow';
    dlg.innerHTML = `<form method="dialog" class="dlg__box confirm-dlg">
      <header class="dlg__head"><div><p class="muted dlg__eyebrow">Acción requerida</p><h2>${esc(title)}</h2></div></header>
      <div class="dlg__body"><p>${esc(message)}</p></div>
      <footer class="dlg__foot">
        <button class="btn btn--line" type="button" data-confirm-cancel>${esc(cancelLabel)}</button>
        <button class="btn ${danger ? 'btn--danger' : ''}" type="button" data-confirm-ok>${esc(confirmLabel)}</button>
      </footer>
    </form>`;
    document.body.append(dlg);
    const close = value => { dlg.close(); dlg.remove(); resolve(value); };
    dlg.querySelector('[data-confirm-cancel]').onclick = () => close(false);
    dlg.querySelector('[data-confirm-ok]').onclick = () => close(true);
    dlg.addEventListener('cancel', e => { e.prevent(); close(false); });
    dlg.addEventListener('click', e => { if (e.target === dlg) close(false); });
    dlg.showModal();
  });
}

export function dbErrorMessage(error, fallback = 'No se pudo guardar.') {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  if (code === '23505' || /already exists|duplicate|ya existe|únic/.test(msg)) return 'Ese valor ya está usado. Probá con otro.';
  if (code === '23514' || /check constraint/.test(msg)) return 'El valor ingresado está fuera del rango permitido.';
  if (code === '42501' || /permission|policy/.test(msg)) return 'No tenés permiso para realizar este cambio.';
  if (code === '23503') return 'No se puede completar porque el dato está en uso.';
  return esc(fallback); // puede traer el mensaje del servidor; toast() lo muestra como HTML
}

/* Campanita para avisos (WebAudio, sin archivos) */
let actx;
export function chime() {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    [880, 1318.5].forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * .16;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.18, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .9);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 1);
    });
  } catch (e) {}
}
export function notify(title, body) {
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification(title, { body });
}

export function downloadCSV(name, rows) {
  const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- navegación ---------- */
// URL absoluta de la raíz del sitio (absoluta porque en la SPA la dirección cambia sin recargar)
const root = new URL(document.body.dataset.root || '../', location.href).href;
const adminBase = root + 'admin/';
export const siteBase = () => (C.siteUrl || root).replace(/\/?$/, '/');

const I = {
  inicio: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  mesas: '<circle cx="12" cy="12" r="5"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
  cocina: '<path d="M6 10h12v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M4 10h16M9 3c0 2 2 2 2 4M13 3c0 2 2 2 2 4"/>',
  reservas: '<rect x="3" y="5" width="18" height="16" rx="1"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  carta: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  reportes: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  correos: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 7l9 6 9-6"/>',
  qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v1M14 20h1M18 18h3v3"/>',
  salon: '<rect x="3" y="3" width="18" height="18" rx="1"/><circle cx="8.5" cy="8.5" r="2"/><rect x="13" y="6.5" width="5" height="4" rx=".5"/><circle cx="8.5" cy="15.5" r="2"/><path d="M13 13v6M3 12h4"/>',
  equipo: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.6.1 4.6 1.8 5.3 4.6"/>',
  perfil: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.4 4.2-7 8-7s7 2.6 8 7"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="1"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M8 14h2M14 14h2M8 17.5h2"/>',
  birthdays: '<path d="M4 21h16M5 21v-7a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v7"/><path d="M5 16.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0"/><path d="M8 13v-3M12 13v-3M16 13v-3M8 7.5a1 1 0 0 0 0-2M12 7.5a1 1 0 0 0 0-2M16 7.5a1 1 0 0 0 0-2"/>',
  claude: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
  sitio: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'
};
export const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;

const ALL = ['owner', 'admin', 'staff', 'kitchen'], MGMT = ['owner', 'admin'];
export const ROLE_LABEL = { owner: 'Dueño', admin: 'Encargado', staff: 'Salón', kitchen: 'Cocina' };
export const PERMISSION_GROUPS = [
  { title: 'Inicio', items: [
    { key: 'inicio.view', label: 'Abrir Inicio', detail: 'Ver el resumen operativo del día, pedidos nuevos, mesas ocupadas y cuentas solicitadas.' }
  ] },
  { title: 'Mesas', items: [
    { key: 'mesas.view', label: 'Ver mesas y pedidos', detail: 'Consultar mesas activas, pedidos abiertos, platos y opciones, notas, totales y avisos de cuenta.' },
    { key: 'mesas.manage', label: 'Operar pedidos y mesas', detail: 'Cargar y editar pedidos manuales, marcar cuenta llevada, cobrar/cerrar mesas y anular pedidos.' }
  ] },
  { title: 'Plano del salón', items: [
    { key: 'salon.view', label: 'Ver el plano', detail: 'Consultar pisos, ubicación y forma de mesas, objetos del salón y empleados asignados.' },
    { key: 'salon.manage', label: 'Editar el plano', detail: 'Crear, mover, redimensionar y eliminar pisos, mesas, objetos y empleados; asignar personal a mesas.' }
  ] },
  { title: 'Cocina', items: [
    { key: 'cocina.view', label: 'Ver comandas', detail: 'Consultar pedidos nuevos y en preparación, productos, cantidades, opciones, notas y demoras.' },
    { key: 'cocina.manage', label: 'Actualizar comandas', detail: 'Pasar pedidos a “En preparación” y “Servido”. No habilita cobrar ni anular pedidos.' }
  ] },
  { title: 'Reservas', items: [
    { key: 'reservas.view', label: 'Ver reservas', detail: 'Consultar solicitudes web y reservas cargadas desde el panel, con datos de contacto, fecha y estado.' },
    { key: 'reservas.manage', label: 'Administrar reservas', detail: 'Crear reservas manuales, confirmar, marcar asistencia, cancelar, asignar mesa y exportar el listado.' }
  ] },
  { title: 'Calendario', items: [
    { key: 'calendario.internal.view', label: 'Acceso al calendario interno', detail: 'Ver notas y fechas internas permitidas para el rol, además de feriados, días festivos y comerciales.' },
    { key: 'calendario.web.view', label: 'Acceso al calendario web', detail: 'Abrir “Web pública” y consultar bloqueos y fechas especiales que afectan lo que ve el cliente al reservar.' },
    { key: 'calendario.internal.manage', label: 'Administrar el calendario interno', detail: 'Crear, editar y eliminar fechas especiales internas y definir qué roles las ven; no permite administrar bloqueos o contenido publicado en la web.' },
    { key: 'calendario.web.manage', label: 'Administrar el calendario web', detail: 'Bloquear días, publicar o editar fechas especiales y elegir qué feriados, días festivos y comerciales aparecen en el calendario de reservas.' },
    { key: 'calendario.note', label: 'Crear notas internas propias', detail: 'Dejar, editar y borrar notas internas propias. No permite bloquear fechas ni publicar contenido en la web.' }
  ] },
  { title: 'Cumpleaños', items: [
    { key: 'birthdays.view', label: 'Ver clientes y cumpleaños', detail: 'Consultar próximos cumpleaños, clientes sin fecha y saludos registrados; el historial y las visitas requieren además acceso a Reservas.' },
    { key: 'birthdays.greet', label: 'Registrar saludos', detail: 'Abrir WhatsApp con el saludo preparado y marcar que se contactó al cliente este año.' },
    { key: 'birthdays.manage', label: 'Editar clientes y mensajes', detail: 'Agregar, modificar o eliminar clientes; guardar cumpleaños, configurar plantillas y regalo del mensaje; exportar datos.' }
  ] },
  { title: 'Carta y precios', items: [
    { key: 'carta.view', label: 'Ver la carta del panel', detail: 'Consultar platos, categorías, descripciones, precios, disponibilidad, fotos y opciones.' },
    { key: 'carta.manage', label: 'Administrar carta', detail: 'Crear, editar y borrar platos; modificar precios, orden y disponibilidad; gestionar fotos, grupos de opciones, extras y observaciones.' }
  ] },
  { title: 'Reportes', items: [
    { key: 'reportes.view', label: 'Ver reportes', detail: 'Consultar ventas, ticket promedio, unidades vendidas, pedidos por día y hora, platos y categorías más vendidos, reservas y anulaciones; exportar pedidos.' }
  ] },
  { title: 'Correos', items: [
    { key: 'correos.view', label: 'Ver lista de “Avisame”', detail: 'Buscar, copiar y exportar correos, fecha de alta y origen de suscripción.' },
    { key: 'correos.manage', label: 'Quitar suscriptores', detail: 'Eliminar un correo de la lista de “Avisame”.' }
  ] },
  { title: 'Mesas y QR', items: [
    { key: 'qr.view', label: 'Ver y imprimir QR', detail: 'Consultar códigos y enlaces de mesa e imprimir tarjetas QR.' },
    { key: 'qr.manage', label: 'Administrar mesas y códigos', detail: 'Crear mesas, editar lugares y zona, regenerar códigos QR e imprimir códigos actualizados.' }
  ] },
  { title: 'Equipo', items: [
    { key: 'equipo.view', label: 'Ver equipo y roles', detail: 'Consultar integrantes, correo, nombre y rol asignado.' },
    { key: 'equipo.manage', label: 'Administrar accesos del equipo', detail: 'Invitar/agregar personas, quitar miembros y cambiar sus roles. Por seguridad, solo el Dueño puede conceder esta capacidad.' }
  ] },
  { title: 'Mi perfil', items: [
    { key: 'perfil.view', label: 'Administrar el perfil propio', detail: 'Editar nombre, teléfono, correo y contraseña propios; gestionar la conexión personal con Claude.' }
  ] }
];
export const SECTION_PERMISSION = {
  inicio: 'inicio.view', mesas: 'mesas.view', salon: 'salon.view', cocina: 'cocina.view',
  reservas: 'reservas.view', birthdays: 'birthdays.view', carta: 'carta.view',
  reportes: 'reportes.view', correos: 'correos.view', qr: 'qr.view',
  equipo: 'equipo.view', perfil: 'perfil.view'
};
const ALL_SECTIONS = [
  { key: 'inicio', href: 'admin/', label: 'Inicio', roles: ALL },
  { key: 'mesas', href: 'admin/mesas/', label: 'Mesas', desc: 'Pedidos en vivo, mesas ocupadas y cuentas pedidas.', roles: ALL },
  { key: 'salon', href: 'admin/salon/', label: 'Plano del salón', desc: 'Mesas, pisos, objetos y empleados con arrastrar y soltar.', roles: MGMT },
  { key: 'cocina', href: 'admin/cocina/', label: 'Cocina', desc: 'Comandas para la cocina: nuevos y en preparación.', roles: ALL },
  { key: 'reservas', href: 'admin/reservas/', label: 'Reservas', desc: 'Solicitudes de la web, confirmaciones y agenda.', roles: ['owner', 'admin', 'staff'] },
  { key: 'calendario', href: 'admin/calendario/', label: 'Calendario', desc: 'Fechas bloqueadas, fechas especiales, notas y feriados. Interno y web.', roles: ALL },
  { key: 'birthdays', href: 'admin/birthdays/', label: 'Cumpleaños', desc: 'Próximos cumpleaños de clientes y saludo por WhatsApp.', roles: ['owner', 'admin', 'staff'] },
  { key: 'carta', href: 'admin/carta/', label: 'Carta y precios', desc: 'Platos, precios, orden y disponibilidad.', roles: MGMT },
  { key: 'reportes', href: 'admin/reportes/', label: 'Reportes', desc: 'Ventas, ticket promedio, platos más pedidos.', roles: ['owner'] },
  { key: 'correos', href: 'admin/correos/', label: 'Correos', desc: 'Lista de "Avisame" para newsletters y anuncios.', roles: MGMT },
  { key: 'qr', href: 'admin/qr/', label: 'Mesas y QR', desc: 'Alta de mesas, códigos y QR para imprimir.', roles: MGMT },
  { key: 'equipo', href: 'admin/equipo/', label: 'Equipo', desc: 'Quién entra al panel y con qué permisos.', roles: MGMT },
  { key: 'perfil', href: 'admin/perfil/', label: 'Mi perfil', desc: 'Tus datos, tu contraseña y tu conexión con Claude.', roles: ALL }
];
export let SECTIONS = ALL_SECTIONS;
const NAV_GROUPS = [
  { label: 'Restaurant', keys: ['inicio', 'mesas', 'salon', 'cocina', 'reservas', 'calendario', 'birthdays'] },
  { label: 'Administración', keys: ['carta', 'reportes', 'correos', 'qr', 'equipo'] }
];

/* ---------- Conectar con Claude ----------
   Servidor MCP (supabase/functions/mcp). Cada persona genera SU URL secreta y la pega en Claude
   como conector: Claude trabaja a su nombre y solo puede hacer lo que su rol permite (lo valida
   el servidor y la RLS). Generar una URL nueva invalida la anterior. */
export const MCP_URL = C.supabaseUrl ? `${C.supabaseUrl.replace(/\/$/, '')}/functions/v1/mcp` : '';
export const CLAUDE_CAPS = {
  kitchen: ['Ver mesas y comandas', 'Marcar pedidos como "preparando" o "servido"'],
  staff: ['Ver y operar mesas y pedidos', 'Cobrar o anular pedidos', 'Ver, cargar y modificar reservas', 'Ver cumpleaños y registrar saludos'],
  admin: ['Administrar mesas, reservas, plano, carta, precios, QR, calendario y lista de "Avisame"', 'Ver el equipo sin cambiar roles'],
  owner: ['Administrar todos los módulos y permisos del equipo', 'Ver reportes de ventas']
};
export const capsList = role => `<ul class="claude__caps">${(CLAUDE_CAPS[role] || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>`;
const CLAUDE_TASKS = {
  kitchen: 'ver las comandas y marcar pedidos en preparación o servidos',
  staff: 'ver mesas y pedidos, cobrar mesas y manejar las reservas',
  admin: 'ver mesas y pedidos, manejar reservas y editar la carta y los precios',
  owner: 'ver mesas y pedidos, manejar reservas, editar la carta y armarte reportes de ventas'
};
const CLAUDE_EXAMPLE = {
  kitchen: '«¿Qué comandas tengo pendientes? Marcá como servido el pedido de la mesa 4»',
  staff: '«¿Qué mesas piden la cuenta? Cargame una reserva para Ana, 4 personas, el sábado a las 21»',
  admin: '«Subí un 10 % los precios de las pastas y marcá como agotada la burrata»',
  owner: '«Armame el reporte de ventas de esta semana y decime cuáles fueron los platos más pedidos»'
};
const plugIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/></svg>';

/* ---------- Ver como (solo dueño) ----------
   Pop-up para elegir rol y persona del equipo; el panel se vuelve a dibujar con ese rol. */
export async function openViewAs() {
  if (ctx.realRole !== 'owner') return;
  let dlg = $('#viewAsDlg');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg--narrow'; dlg.id = 'viewAsDlg'; dlg.setAttribute('aria-labelledby', 'viewAsTitle');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  }
  const ROLE_HINT = { owner: 'Todos los módulos y la administración de permisos.', admin: 'Operación y administración; equipo de solo lectura, sin reportes.', staff: 'Mesas, cocina, reservas, calendario interno y saludos.', kitchen: 'Mesas, cocina y calendario interno.' };
  let team = [], role = ctx.viewAs?.role && ctx.viewAs.role !== 'owner' ? ctx.viewAs.role : 'staff', user = ctx.viewAs?.user_id || null;
  const draw = () => {
    const people = team.filter(m => m.role === role);
    if (user && !people.some(p => p.user_id === user)) user = null;
    dlg.innerHTML = `
      <form method="dialog" class="dlg__box">
        <header class="dlg__head">
          <div><p class="muted dlg__eyebrow">Vista previa</p><h2 id="viewAsTitle">Ver el panel como…</h2></div>
          <button type="button" class="opt__x" data-act="close" aria-label="Cerrar">×</button>
        </header>
        <div class="dlg__body viewas-pick">
          <p class="muted" style="margin:0">Mirá exactamente qué secciones y botones ve cada persona. Es solo una vista: mientras estés en este modo no se guarda ningún cambio.</p>
          <fieldset><legend>1. Rol</legend>
            <div class="viewas-roles">${['admin', 'staff', 'kitchen', 'owner'].map(r => `
              <label class="viewas-role ${r === role ? 'is-on' : ''}"><input type="radio" name="role" value="${r}" ${r === role ? 'checked' : ''}>
                <strong>${ROLE_LABEL[r]}</strong><small>${ROLE_HINT[r]}</small></label>`).join('')}</div>
          </fieldset>
          <fieldset><legend>2. Persona</legend>
            ${people.length ? `<div class="viewas-people">${people.map(p => `
              <label class="viewas-person ${p.user_id === user ? 'is-on' : ''}"><input type="radio" name="user" value="${p.user_id}" ${p.user_id === user ? 'checked' : ''}>
                <span class="viewas-av">${esc((p.name || p.email).trim().split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase())}</span>
                <span><strong>${esc(p.name || p.email.split('@')[0])}</strong><small>${esc(p.email)}</small></span></label>`).join('')}</div>`
            : `<p class="muted">No hay nadie con el rol ${ROLE_LABEL[role]} en el equipo. Podés ver el panel igual, con el rol solo.</p>`}
          </fieldset>
        </div>
        <footer class="dlg__foot">
          ${ctx.viewAs ? '<button type="button" class="btn btn--line" data-act="exit">Volver a mi vista</button>' : ''}
          <button type="button" class="btn" data-act="go" ${people.length && !user ? 'disabled' : ''}>Ver como ${esc(people.find(p => p.user_id === user)?.name || ROLE_LABEL[role])}</button>
        </footer>
      </form>`;
  };
  dlg.onchange = e => {
    if (e.target.name === 'role') { role = e.target.value; user = null; }
    if (e.target.name === 'user') user = e.target.value;
    draw();
  };
  dlg.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
    if (a === 'close') return dlg.close();
    if (a === 'exit') { setViewAs(null); location.href = adminBase; return; }
    if (a === 'go') {
      const p = team.find(m => m.user_id === user);
      setViewAs({ rid: ctx.rid, role, user_id: p?.user_id || null, name: p?.name || p?.email || ROLE_LABEL[role] });
      location.href = adminBase;
    }
  };
  dlg.innerHTML = '<div class="dlg__body"><p class="muted">Cargando el equipo…</p></div>';
  dlg.showModal();
  const { data, error } = await sb.rpc('team_list', { p_restaurant: ctx.rid });
  if (error) { dlg.close(); return toast('No se pudo cargar el equipo.', true); }
  team = (data || []).filter(m => m.user_id !== ctx.uid);
  draw();
}

export function openClaudeDialog() {
  let dlg = $('#claudeDlg');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg--narrow claude-dlg'; dlg.id = 'claudeDlg'; dlg.setAttribute('aria-labelledby', 'claudeTitle');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  }
  const name = ctx.restaurant?.name || 'Restaurante';
  const mcpName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'penacchi';
  let url = null;            // la URL recién generada (solo se muestra una vez)
  let conn = null;           // { created_at, last_used_at } si ya hay una URL activa
  const command = () => `claude mcp add --transport http --scope user ${mcpName} "${url}"`;

  const statusBox = () => {
    if (url) return `
      <div class="claude__status is-new">
        <span class="claude__url"><input class="input" id="mcpUrl" readonly value="${esc(url)}" aria-label="Tu URL para Claude"><button type="button" class="btn btn--sm" data-act="copy">Copiar</button></span>
        <small>Guardala ahora: por seguridad no la vamos a volver a mostrar. Es como una contraseña, no la compartas.</small>
      </div>`;
    if (conn) return `
      <div class="claude__status is-on">
        <span><i class="claude__dot"></i><strong>URL activa</strong> · generada ${esc(new Date(conn.created_at).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }))}
        · ${conn.last_used_at ? `Claude la usó ${esc(ago(conn.last_used_at))}` : 'Claude todavía no la usó'}</span>
        <button type="button" class="claude__revoke" data-act="revoke">Desconectar</button>
      </div>`;
    return '<div class="claude__status">Todavía no conectaste Claude.</div>';
  };

  const draw = () => {
    dlg.innerHTML = `
      <div class="dlg__box">
        <header class="dlg__head claude__head">
          <h2 id="claudeTitle">${plugIcon}Conectar con Claude Code</h2>
          <button type="button" class="opt__x" data-act="close" aria-label="Cerrar">×</button>
        </header>
        <div class="dlg__body claude">
            <p><a href="https://docs.anthropic.com/en/docs/claude-code/mcp" target="_blank" rel="noopener">Claude Code</a> puede ${CLAUDE_TASKS[ctx.role] || 'trabajar con el panel'} directamente en ${esc(name)}, a tu nombre.
            Solo hace lo que tu rol (<strong>${displayRole(ctx.role)}</strong>) permite. Antes de cobrar, cancelar o cambiar precios, te pregunta.</p>
          ${statusBox()}
          ${url ? `<div class="claude__command">
            <p>En la terminal donde usás Claude Code, ejecutá este comando para agregar el conector a tu usuario:</p>
            <span class="claude__url"><input class="input" id="mcpCommand" readonly value="${esc(command())}" aria-label="Comando para conectar Claude Code"><button type="button" class="btn btn--sm" data-act="copy-command">Copiar comando</button></span>
          </div>` : ''}
          <ol class="claude__steps">
            <li>${conn && !url ? 'Si perdiste tu URL, generá una nueva (la anterior deja de funcionar).' : 'Generá una URL personal; se muestra una sola vez.'}</li>
            <li>${url ? 'Copiá y ejecutá el comando de arriba. Después, reiniciá Claude Code.' : 'Al generarla, vas a ver el comando listo para agregar el servidor MCP HTTP.'}</li>
            ${url ? `<li>Comprobá que el conector aparezca en Claude Code y pedile, por ejemplo: ${CLAUDE_EXAMPLE[ctx.role] || ''}.</li>` : ''}
          </ol>
          <details class="claude__more"><summary>Qué puede hacer Claude con tu rol</summary>${capsList(ctx.role)}</details>
        </div>
        <footer class="dlg__foot">
          <button type="button" class="btn" data-act="gen">${conn || url ? 'Generar nueva URL' : 'Generar URL'}</button>
        </footer>
      </div>`;
  };

  const load = async () => {
    const { data } = await sb.from('mcp_tokens').select('created_at,last_used_at').eq('user_id', ctx.uid).maybeSingle();
    conn = data || null; draw();
  };

  dlg.onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'close') return dlg.close();
    if (act === 'copy') {
      try { await navigator.clipboard.writeText(url); toast('URL copiada'); }
      catch (err) { $('#mcpUrl').select(); }
    }
    if (act === 'copy-command') {
      try { await navigator.clipboard.writeText(command()); toast('Comando copiado'); }
      catch (err) { $('#mcpCommand').select(); }
    }
    if (act === 'gen') {
      if (conn && !url && !(await confirmDialog('¿Generar una URL nueva? La que tenés pegada en Claude deja de funcionar.', { title: 'Generar URL', confirmLabel: 'Generar', cancelLabel: 'Cancelar' }))) return;
      b.disabled = true;
      const { data, error } = await sb.rpc('mcp_token_generate');
      if (error) { b.disabled = false; return toast(esc(error.message || 'No se pudo generar la URL.'), true); }
      url = `${MCP_URL}/k/${data}`;
      conn = { created_at: new Date().toISOString(), last_used_at: null };
      draw(); $('#mcpUrl')?.select();
    }
    if (act === 'revoke') {
      if (!(await confirmDialog('¿Desconectar Claude? La URL deja de funcionar y vas a tener que generar otra.', { title: 'Desconectar Claude', confirmLabel: 'Desconectar', cancelLabel: 'Cancelar' }))) return;
      const { error } = await sb.rpc('mcp_token_revoke');
      if (error) return toast('No se pudo desconectar.', true);
      url = null; conn = null; draw(); toast('Claude desconectado.');
    }
  };
  draw();
  dlg.showModal();
  load();
}

/* ---------- arranque (SPA) ----------
   Cada sección (admin/<seccion>/app.js) llama a boot({...}) al cargarse. La primera vez se
   verifica la sesión y se arma el panel (menú lateral, encabezado); de ahí en más, al cambiar de
   sección solo se reemplaza el contenido, sin recargar la página ni volver a mostrar "Cargando…".
   Cada sección recibe en render(app, { signal, onLeave }) lo necesario para limpiar lo que deja
   corriendo (canales de tiempo real, intervalos, listeners de window) cuando el usuario se va. */
const pages = {};          // secciones ya cargadas: clave → config que pasó su app.js a boot()
let started = false, session = null, staff = {}, current = null, navSeq = 0;

const adminPath = () => new URL(adminBase).pathname;
function keyFromURL(href) {
  const u = new URL(href, location.href);
  if (u.origin !== location.origin || !u.pathname.startsWith(adminPath())) return null;
  const rest = u.pathname.slice(adminPath().length).replace(/index\.html$/, '').replace(/\/$/, '');
  if (!rest) return 'inicio';
  return ALL_SECTIONS.some(s => s.key === rest) ? rest : null;
}
const moduleURL = key => `${adminBase}${key === 'inicio' ? '' : key + '/'}app.js`;

export function boot(cfg) {
  pages[cfg.page] = cfg;
  if (!started) { started = true; start(cfg.page); }
}

async function start(page) {
  document.title = `${pages[page].title} · Penacchi Admin`;
  if (!configured) {
    document.body.innerHTML = `<div class="login"><form><h1>PENACCHI</h1>
      <p>Falta configurar Supabase en <code>assets/js/config.js</code>.<br>Mirá el archivo <code>LEEME.md</code>.</p></form></div>`;
    return;
  }
  ({ data: { session } } = await sb.auth.getSession());
  if (!session) return showLogin(() => start(page));

  // Restaurantes a los que pertenece el usuario (multi-tenant)
  const { data: ms } = await sb.from('memberships')
    .select('role,name,restaurant:restaurants(id,slug,name,currency)').eq('user_id', session.user.id);
  const list = (ms || []).filter(m => m.restaurant);
  if (!list.length) {
    document.body.innerHTML = `<div class="login"><form><h1>PANEL</h1><p>Tu usuario (${esc(session.user.email)}) no tiene acceso a ningún restaurante.</p><button class="btn" type="button" id="out">Salir</button></form></div>`;
    $('#out').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    return;
  }

  let saved; try { saved = localStorage.getItem('adm-rid'); } catch (e) {}
  const m = list.find(x => x.restaurant.id === saved) || list.find(x => x.restaurant.slug === C.restaurant) || list[0];
  const isDeveloper = String(session.user.email || '').trim().toLowerCase() === developerEmail;
  Object.assign(ctx, { rid: m.restaurant.id, restaurant: m.restaurant, role: m.role, realRole: m.role, uid: session.user.id, memberships: list, isDeveloper });
  const { data: prof } = await sb.from('profiles').select('full_name,phone').eq('user_id', session.user.id).maybeSingle();
  ctx.profile = prof || null;
  staff = { name: prof?.full_name || m.name };
  const va = getViewAs();
  if (va && va.rid === ctx.rid && ctx.realRole === 'owner' && ROLE_LABEL[va.role]) {
    ctx.viewAs = va; ctx.role = va.role; staff = { name: va.name || ROLE_LABEL[va.role] };
  } else if (va) setViewAs(null);
  nf = new Intl.NumberFormat('es-AR', { style: 'currency', currency: m.restaurant.currency || 'ARS', maximumFractionDigits: 0 });
  const permissionRole = ctx.viewAs?.role && ctx.viewAs.role !== 'owner' ? ctx.viewAs.role : null;
  const { data: permissions, error: permissionsError } = await sb.rpc('my_role_permissions', {
    p_restaurant: ctx.rid,
    p_role: permissionRole
  });
  if (permissionsError) {
    console.error(permissionsError);
    document.body.innerHTML = `<div class="login"><form><h1>PANEL</h1><p>No se pudieron cargar los permisos del equipo. Aplicá la migración de permisos y volvé a intentar.</p></form></div>`;
    return;
  }
  ctx.permissions = permissions || {};
  SECTIONS = ALL_SECTIONS.filter(s => s.key === 'calendario'
    ? hasPermission('calendario.internal.view') || hasPermission('calendario.web.view')
    : hasPermission(SECTION_PERMISSION[s.key] || 'inicio.view'));
  const sectionLink = s => `<a href="${root}${s.href}" data-key="${s.key}">${icon(s.key)}${s.label}<span class="pill" hidden></span></a>`;

  document.body.innerHTML = `
  <div class="shell">
    <aside class="side" id="side">
      <a class="side__brand" href="${adminBase}">${esc(ctx.restaurant.name.toUpperCase())}</a>
      ${list.length > 1 ? `<select class="side__switch" id="switch" aria-label="Cambiar de restaurante">${list.map(x => `<option value="${x.restaurant.id}" ${x.restaurant.id === ctx.rid ? 'selected' : ''}>${esc(x.restaurant.name)}</option>`).join('')}</select>` : ''}
      <p class="side__sub">Panel interno · ${displayRole(ctx.role)}</p>
      <nav aria-label="Navegación del panel">
        ${NAV_GROUPS.map(group => {
          const sections = SECTIONS.filter(s => group.keys.includes(s.key));
          const siteLink = group.label === 'Restaurant' ? `<a href="${root}" target="_blank" rel="noopener">${icon('sitio')}Ver sitio</a>` : '';
          return sections.length ? `<div class="side__group"><p class="side__group-title">${group.label}</p>${sections.map(sectionLink).join('')}${siteLink}</div>` : '';
        }).join('')}
      </nav>
      <button type="button" class="side__claude" id="claudeBtn">${icon('claude')}Conectar con Claude</button>
      <div class="side__foot"><a class="side__me" href="${root}admin/perfil/">${icon('perfil')}<span>${esc(staff.name || session.user.email)}</span></a><button type="button" id="logout">Cerrar sesión</button></div>
    </aside>
    <main class="main">
      ${ctx.viewAs ? `<div class="viewas" role="status">${icon('eye')}<span>Estás viendo el panel como <strong>${esc(staff.name)}</strong> · ${displayRole(ctx.role)}. Es solo una vista: los cambios no se guardan.</span><button type="button" class="btn btn--sm" id="viewasExit">Volver a mi vista</button></div>` : ''}
      <button class="burger" type="button" id="burger">☰ Menú</button>
      <header class="head"></header>
      <div id="app"></div>
    </main>
  </div>`;
  $('#claudeBtn').onclick = openClaudeDialog;
  $('#viewasExit')?.addEventListener('click', () => { setViewAs(null); location.href = adminBase; });
  $('#logout').onclick = async () => { setViewAs(null); leave(); await sb.auth.signOut(); location.href = adminBase; };
  $('#switch')?.addEventListener('change', e => { try { localStorage.setItem('adm-rid', e.target.value); } catch (err) {} location.reload(); });
  $('#burger').onclick = () => document.documentElement.classList.toggle('menu-open');
  document.addEventListener('click', e => { if (document.documentElement.classList.contains('menu-open') && !e.target.closest('#side,#burger')) document.documentElement.classList.remove('menu-open'); });

  // Navegación interna: los enlaces al panel cambian de sección sin recargar
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.getAttribute('href').startsWith('#')) return;
    if (!keyFromURL(a.href)) return;
    e.preventDefault();
    navigate(a.href);
  });
  addEventListener('popstate', () => navigate(location.href, false));

  watchBadges();
  await show(page);

  // Precarga en segundo plano las demás secciones para que abran al instante
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1500));
  idle(() => SECTIONS.forEach(s => { if (!pages[s.key]) import(moduleURL(s.key)).catch(() => {}); }));
}

async function navigate(href, push = true) {
  const key = keyFromURL(href);
  if (!key) { location.href = href; return; }
  const seq = ++navSeq;
  if (push && href !== location.href) history.pushState(null, '', href);
  if (!pages[key]) {
    try { await import(moduleURL(key)); } catch (e) { location.href = href; return; }
  }
  if (seq === navSeq) show(key);
}

/* Cierra la sección actual: corta sus listeners y ejecuta sus tareas de limpieza */
function leave() {
  if (!current) return;
  const p = current; current = null;
  p.left = true; p.ac.abort();
  p.cleanups.splice(0).forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
}

async function show(key) {
  const cfg = pages[key];
  leave();
  const page = { key, ac: new AbortController(), cleanups: [], left: false };
  current = page;
  const onLeave = fn => { if (page.left) fn(); else page.cleanups.push(fn); };

  document.title = `${cfg.title} · Penacchi Admin`;
  const permissionRole = ctx.viewAs?.role && ctx.viewAs.role !== 'owner' ? ctx.viewAs.role : null;
  const { data: permissions, error: permissionsError } = await sb.rpc('my_role_permissions', {
    p_restaurant: ctx.rid,
    p_role: permissionRole
  });
  if (permissionsError) {
    console.error(permissionsError);
    toast('No se pudieron actualizar los permisos. Recargá el panel.', true);
    return;
  }
  ctx.permissions = permissions || {};
  SECTIONS = ALL_SECTIONS.filter(s => s.key === 'calendario'
    ? hasPermission('calendario.internal.view') || hasPermission('calendario.web.view')
    : hasPermission(SECTION_PERMISSION[s.key] || 'inicio.view'));
  $$('.side nav a[data-key]').forEach(a => { a.hidden = !SECTIONS.some(s => s.key === a.dataset.key); });
  $$('.side nav a[data-key]').forEach(a => a.classList.toggle('is-on', a.dataset.key === key));
  document.documentElement.classList.remove('menu-open');
  const app = document.createElement('div'); app.id = 'app';
  $('#app').replaceWith(app);   // contenedor nuevo: los listeners de la sección anterior se van con el viejo
  window.scrollTo(0, 0);

  if (!SECTIONS.some(s => s.key === key)) {
    $('.head').innerHTML = `<div><h1>${esc(cfg.title)}</h1></div>`;
    app.innerHTML = `<p class="empty">Tu rol (${displayRole(ctx.role)}) no tiene acceso a esta sección.<br><a href="${adminBase}">Volver al inicio</a></p>`;
    return;
  }
  const actions = typeof cfg.actions === 'function' ? cfg.actions() : cfg.actions || '';
  $('.head').innerHTML = `<div><h1>${esc(cfg.title)}</h1>${cfg.subtitle ? `<p>${cfg.subtitle}</p>` : ''}</div><div class="head__actions">${actions}</div>`;
  try {
    await cfg.render(app, { user: session.user, staff, signal: page.ac.signal, onLeave });
  } catch (err) {
    if (!page.left) { console.error(err); toast('No se pudo cargar esta sección. Probá recargar la página.', true); }
  }
}

export function showLogin(done) {
  document.body.innerHTML = `
  <div class="login">
    <form id="login" novalidate>
      <h1>${esc(ctx.restaurant?.name?.toUpperCase() || C.restaurant?.toUpperCase() || 'PANEL')}</h1>
      <p>Acceso del personal</p>
      <label class="field">Correo<input name="email" type="email" required autocomplete="username"></label>
      <label class="field">Contraseña<input name="password" type="password" required autocomplete="current-password"></label>
      <label class="login__remember"><input name="remember" type="checkbox"> Recordar mis datos</label>
      <button class="btn" type="submit">Ingresar</button>
      <button class="btn btn--line login__forgot" type="button" id="forgot">¿Olvidaste tu contraseña?</button>
      <p class="login__err" id="err" role="alert"></p>
    </form>
  </div>`;
  const f = $('#login');
  const savedEmail = LS?.getItem('adm-email') || '';
  f.remember.checked = LS?.getItem('adm-remember') === '1';
  if (savedEmail) { f.email.value = savedEmail; f.password.focus(); } else f.email.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    $('#err').textContent = '';
    const email = f.email.value.trim(), remember = f.remember.checked;
    // La preferencia se fija ANTES de iniciar sesión para que la sesión se guarde donde corresponde
    try {
      LS?.setItem('adm-remember', remember ? '1' : '0');
      remember ? LS?.setItem('adm-email', email) : LS?.removeItem('adm-email');
    } catch (err) {}
    const { error } = await sb.auth.signInWithPassword({ email, password: f.password.value });
    if (error) { $('#err').textContent = 'Correo o contraseña incorrectos.'; return; }
    done();
  };
  $('#forgot').onclick = async () => {
    const email = f.email.value.trim();
    $('#err').textContent = '';
    if (!email) { $('#err').textContent = 'Ingresá tu correo para recuperar la contraseña.'; f.email.focus(); return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}${root}admin/perfil/`
    });
    $('#err').textContent = error
      ? 'No se pudo enviar el correo de recuperación.'
      : 'Te enviamos un enlace para crear una contraseña nueva.';
  };
}

/* Contadores del menú lateral: pedidos nuevos, mesas pidiendo la cuenta, reservas pendientes */
async function watchBadges() {
  const set = (key, n) => { const p = $(`.side nav a[data-key="${key}"] .pill`); if (p) { p.textContent = n; p.hidden = !n; } };
  const load = async () => {
    const rid = ctx.rid;
    const now = new Date();
    const [o, b, r, bd] = await Promise.all([
      hasPermission('mesas.view') || hasPermission('cocina.view')
        ? sb.from('orders').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('status', 'nuevo')
        : { count: 0 },
      hasPermission('mesas.view')
        ? sb.from('dining_tables').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).not('bill_requested_at', 'is', null)
        : { count: 0 },
      hasPermission('reservas.view')
        ? sb.from('reservations').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('status', 'pendiente').gte('date', isoDay())
        : { count: 0 },
      hasPermission('birthdays.view')        // cumpleaños de hoy
        ? sb.from('customers').select('id', { count: 'exact', head: true }).eq('restaurant_id', rid).eq('birth_day', now.getDate()).eq('birth_month', now.getMonth() + 1)
        : { count: 0 }
    ]);
    set('mesas', (o.count || 0) + (b.count || 0)); set('cocina', o.count || 0); set('reservas', r.count || 0); set('birthdays', bd.count || 0);
  };
  load();
  const reload = debounce(load, 500);
  const filter = `restaurant_id=eq.${ctx.rid}`;
  sb.channel('badges')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter }, reload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dining_tables', filter }, reload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations', filter }, reload)
    .subscribe();
}

