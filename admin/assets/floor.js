/* Plano del salón — dibujo compartido (editor /admin/salon y vista en vivo /admin/mesas)
   Unidades: 1 unidad = 1 cm. El escenario se dibuja a tamaño real en px y se escala con transform. */
import { esc } from './admin.js';

const sv = (p, vb = '0 0 24 24') => `<svg viewBox="${vb}" aria-hidden="true">${p}</svg>`;

export const TABLE_PRESETS = [
  { key: 'r2', label: 'Redonda', sub: '2 lugares', shape: 'round', w: 80, h: 80, seats: 2 },
  { key: 'r4', label: 'Redonda', sub: '4 lugares', shape: 'round', w: 110, h: 110, seats: 4 },
  { key: 's4', label: 'Cuadrada', sub: '4 lugares', shape: 'square', w: 100, h: 100, seats: 4 },
  { key: 'q6', label: 'Rectangular', sub: '6 lugares', shape: 'rect', w: 170, h: 90, seats: 6 },
  { key: 'q8', label: 'Larga', sub: '8 lugares', shape: 'rect', w: 230, h: 95, seats: 8 },
  { key: 'r8', label: 'Redonda grande', sub: '8 lugares', shape: 'round', w: 160, h: 160, seats: 8 }
];

export const KINDS = {
  wall:     { label: 'Pared', w: 300, h: 16, icon: '<rect x="2" y="10" width="20" height="4" rx="1"/>' },
  column:   { label: 'Columna', w: 40, h: 40, icon: '<rect x="7" y="4" width="10" height="16" rx="1"/><path d="M5 4h14M5 20h14"/>' },
  bar:      { label: 'Barra', w: 320, h: 70, icon: '<path d="M3 9h18v5H3zM6 14v6M18 14v6"/><circle cx="7" cy="5.5" r="1.5"/><circle cx="12" cy="5.5" r="1.5"/><circle cx="17" cy="5.5" r="1.5"/>' },
  door:     { label: 'Puerta', w: 90, h: 90, icon: '<path d="M4 20V4h2M6 4a14 14 0 0 1 14 14v2H4"/>' },
  window:   { label: 'Ventana', w: 160, h: 14, icon: '<rect x="2" y="9" width="20" height="6" rx="1"/><path d="M2 12h20M12 9v6"/>' },
  plant:    { label: 'Planta', w: 60, h: 60, icon: '<path d="M12 21v-7M12 14c-4 0-7-3-7-7 4 0 7 3 7 7zM12 14c4 0 7-3 7-7-4 0-7 3-7 7zM12 10c0-3 1-5 3-7"/>' },
  sofa:     { label: 'Sillón', w: 200, h: 80, icon: '<path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M3 11h18v6H3zM5 17v2M19 17v2"/>' },
  stage:    { label: 'Escenario', w: 300, h: 160, icon: '<path d="M3 18h18M5 18V9l7-4 7 4v9M9 18v-5h6v5"/>' },
  kitchen:  { label: 'Cocina', w: 300, h: 220, icon: '<path d="M6 10h12v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM4 10h16M9 3c0 2 2 2 2 4M13 3c0 2 2 2 2 4"/>' },
  bathroom: { label: 'Baños', w: 200, h: 160, icon: '<circle cx="8" cy="5" r="2"/><circle cx="16" cy="5" r="2"/><path d="M8 8v12M5 10h6M16 8l-3 7h6l-3-7v12"/>' },
  cashier:  { label: 'Caja', w: 120, h: 70, icon: '<rect x="4" y="9" width="16" height="11" rx="1"/><path d="M7 9V5h10v4M8 13h2M12 13h2M8 16h8"/>' },
  stairs:   { label: 'Escalera', w: 120, h: 220, icon: '<path d="M4 20h4v-4h4v-4h4V8h4V4"/>' },
  label:    { label: 'Texto', w: 200, h: 50, icon: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>' }
};
export const kindIcon = k => sv(KINDS[k]?.icon || '');

export const ROLES = {
  mozo: { label: 'Mozo/a', color: '#9A7420' },
  bartender: { label: 'Bartender', color: '#7A4E2D' },
  encargado: { label: 'Encargado/a', color: '#181310' },
  recepcion: { label: 'Recepción', color: '#B7A181' },
  caja: { label: 'Caja', color: '#5E6B4A' },
  cocina: { label: 'Cocina', color: '#8A3B2A' },
  bacha: { label: 'Bacha', color: '#6E6A63' }
};
export const COLORS = ['#9A7420', '#7A4E2D', '#181310', '#B7A181', '#5E6B4A', '#8A3B2A', '#3F5A6B', '#6E6A63'];
export const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();

/* ---------- Sillas alrededor de la mesa según lugares y forma ---------- */
function chairs(t) {
  const n = Math.max(0, Math.min(t.seats || 0, 20)), out = [];
  const CW = 34, CH = 26, GAP = 8;
  if (!n) return '';
  if (t.shape === 'round') {
    const rx = t.w / 2 + GAP + CH / 2, ry = t.h / 2 + GAP + CH / 2;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      out.push({ x: t.w / 2 + Math.cos(a) * rx, y: t.h / 2 + Math.sin(a) * ry, r: (a * 180 / Math.PI) + 90 });
    }
  } else {
    // reparte las sillas por lado en proporción al largo (mayor resto)
    const sides = [{ len: t.w, k: 'top' }, { len: t.h, k: 'right' }, { len: t.w, k: 'bottom' }, { len: t.h, k: 'left' }];
    const per = t.w / t.h > 1.6 && n <= 8 ? [n / 2, 0, n / 2, 0] : sides.map(s => n * s.len / (2 * (t.w + t.h)));
    const base = per.map(Math.floor);
    let rest = n - base.reduce((a, b) => a + b, 0);
    per.map((p, i) => [p - base[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { base[i]++; rest--; } });
    base.forEach((c, i) => {
      for (let j = 0; j < c; j++) {
        const f = (j + 1) / (c + 1), off = GAP + CH / 2;
        if (i === 0) out.push({ x: t.w * f, y: -off, r: 0 });
        if (i === 1) out.push({ x: t.w + off, y: t.h * f, r: 90 });
        if (i === 2) out.push({ x: t.w * f, y: t.h + off, r: 180 });
        if (i === 3) out.push({ x: -off, y: t.h * f, r: 270 });
      }
    });
  }
  return out.map((c, i) => `<i class="fp-chair" style="left:${c.x - CW / 2}px;top:${c.y - CH / 2}px;transform:rotate(${c.r}deg);--d:${i * 25}ms"></i>`).join('');
}

/* ---------- HTML de cada elemento ---------- */
export function tableHTML(t, { employee, extra = '', cls = '' } = {}) {
  return `<div class="fp-item fp-table shape-${t.shape} ${t.active === false ? 'is-off' : ''} ${cls}" data-type="table" data-id="${t.id}"
    style="left:${t.x}px;top:${t.y}px;width:${t.w}px;height:${t.h}px;transform:rotate(${t.rotation || 0}deg)">
    ${chairs(t)}
    <div class="fp-top"><span class="fp-num">${t.number}</span><small>${t.seats} lug.</small></div>
    ${employee ? `<span class="fp-waiter" style="--c:${employee.color}" title="${esc(employee.name)}">${esc(initials(employee.name))}</span>` : ''}
    ${extra}
  </div>`;
}

export function objectHTML(o) {
  const k = KINDS[o.kind] || KINDS.label;
  const text = o.label ?? (o.kind === 'label' ? 'Texto' : k.label);
  let inner = '';
  if (o.kind === 'door') inner = `<svg class="fp-door" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M2 98V2"/><path d="M2 2A96 96 0 0 1 98 98" stroke-dasharray="4 4"/><path d="M2 98H98"/></svg>`;
  else if (o.kind === 'plant') inner = `<svg class="fp-plant" viewBox="0 0 60 60"><circle cx="30" cy="30" r="27"/><path d="M30 30L12 18M30 30l18-12M30 30l-6 22M30 30l14 18M30 30L8 36M30 30l2-26"/></svg>`;
  else if (['wall', 'column', 'window'].includes(o.kind)) inner = '';
  else inner = `<span class="fp-obj-label">${['kitchen', 'bathroom', 'cashier', 'stairs', 'stage', 'bar'].includes(o.kind) ? kindIcon(o.kind) : ''}${esc(text)}</span>`;
  return `<div class="fp-item fp-obj kind-${o.kind}" data-type="object" data-id="${o.id}"
    style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;transform:rotate(${o.rotation || 0}deg)">${inner}</div>`;
}

export function employeeHTML(e) {
  return `<div class="fp-item fp-emp" data-type="employee" data-id="${e.id}" style="left:${e.x}px;top:${e.y}px;--c:${e.color}">
    <span class="fp-emp__dot">${esc(initials(e.name))}</span><span class="fp-emp__name">${esc(e.name.split(' ')[0])}</span></div>`;
}

/* Escenario completo de un piso */
export function floorHTML(floor, { tables = [], objects = [], employees = [], tableOpts = () => ({}) } = {}) {
  const emp = Object.fromEntries(employees.map(e => [e.id, e]));
  return `
    <div class="fp-floor" style="width:${floor.width}px;height:${floor.height}px">
      <span class="fp-floor__size">${(floor.width / 100).toLocaleString('es-AR')} × ${(floor.height / 100).toLocaleString('es-AR')} m</span>
      ${objects.filter(o => o.floor_id === floor.id).map(objectHTML).join('')}
      ${tables.filter(t => t.floor_id === floor.id).map(t => tableHTML(t, { employee: emp[t.employee_id], ...tableOpts(t) })).join('')}
      ${employees.filter(e => e.floor_id === floor.id && e.x != null).map(employeeHTML).join('')}
    </div>`;
}
