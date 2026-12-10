import { boot, ctx, sb, $, $$, esc, toast, hasPermission, confirmDialog, dbErrorMessage } from '../assets/admin.js';
import { TABLE_PRESETS, KINDS, ROLES, COLORS, kindIcon, initials, floorHTML, tableHTML, objectHTML, employeeHTML } from '../assets/floor.js';

const GRID = 10;                  // cm
const DB = { table: 'dining_tables', object: 'floor_objects', employee: 'employees', floor: 'floors' };
const EMP_SIZE = 54;

boot({
  page: 'salon',
  title: 'Plano del salón',
  subtitle: 'Arrastrá mesas, objetos y empleados. Todo se guarda solo.',
  async render(app, { signal, onLeave }) {
    if (!hasPermission('salon.manage')) {
      let floors = [], tables = [], objects = [], employees = [], floorId = null;
      const drawReadonly = () => {
        const f = floors.find(x => x.id === floorId);
        app.innerHTML = `<section class="card">
          <p class="muted">Vista de solo lectura. Para mover mesas, editar el ambiente o administrar empleados, pedile acceso al Dueño.</p>
          ${floors.length > 1 ? `<div class="tabs" style="margin-bottom:1rem">${floors.map(x => `<button type="button" aria-pressed="${x.id === floorId}" data-floor="${x.id}">${esc(x.name)}</button>`).join('')}</div>` : ''}
          ${f ? `<div class="fp-livewrap"><div class="fp-stagewrap" id="readonlyWrap"><div class="fp-stage" id="readonlyStage">${floorHTML(f, { tables, objects, employees })}</div></div></div>` : '<p class="empty">Todavía no hay pisos configurados.</p>'}
        </section>`;
        if (f) {
          const wrap = $('#readonlyWrap'), stage = $('#readonlyStage');
          const scale = Math.min(1, (wrap.parentElement.clientWidth - 32) / f.width);
          stage.style.transform = `scale(${scale})`;
          stage.style.width = `${f.width}px`;
          stage.style.height = `${f.height}px`;
          wrap.style.width = `${f.width * scale}px`;
          wrap.style.height = `${f.height * scale}px`;
        }
      };
      const [f, t, o, e] = await Promise.all([
        sb.from('floors').select('*').eq('restaurant_id', ctx.rid).order('sort').order('id'),
        sb.from('dining_tables').select('*').eq('restaurant_id', ctx.rid).order('number'),
        sb.from('floor_objects').select('*').eq('restaurant_id', ctx.rid).order('id'),
        sb.from('employees').select('*').eq('restaurant_id', ctx.rid).eq('active', true).order('name')
      ]);
      if (f.error || t.error || o.error || e.error) return toast('No se pudo cargar el plano.', true);
      floors = f.data || []; tables = t.data || []; objects = o.data || []; employees = e.data || [];
      floorId = floors[0]?.id ?? null;
      app.addEventListener('click', event => {
        const button = event.target.closest('[data-floor]');
        if (!button) return;
        floorId = +button.dataset.floor;
        drawReadonly();
      });
      drawReadonly();
      return;
    }

    let floors = [], tables = [], objects = [], employees = [];
    let floorId = null, sel = null, z = 1, snapOn = true;
    const undo = [];

    app.innerHTML = `
      <div class="fp-editor">
        <aside class="fp-palette" id="pal">
          <h3>Mesas</h3>
          <div class="fp-pal">${TABLE_PRESETS.map(p => `
            <div class="fp-pal-item" data-add="table" data-preset="${p.key}" title="Arrastrá al plano o tocá para agregar">
              <span class="fp-pal-mini"><i class="${p.shape}" style="width:${Math.round(p.w / 8)}px;height:${Math.round(p.h / 8)}px"></i></span>
              ${p.label}<small>${p.sub}</small></div>`).join('')}</div>
          <h3>Ambiente</h3>
          <div class="fp-pal">${Object.entries(KINDS).map(([k, v]) => `
            <div class="fp-pal-item" data-add="object" data-kind="${k}">${kindIcon(k)}${v.label}</div>`).join('')}</div>
          <h3>Empleados</h3>
          <div class="fp-pal-emps" id="emps"></div>
          <form class="fp-newemp" id="newEmp">
            <input class="input" name="name" placeholder="Nombre del empleado" required maxlength="60">
            <div class="row">
              <select class="input" name="role">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}">${r.label}</option>`).join('')}</select>
              <button class="btn btn--sm" type="submit">+</button>
            </div>
          </form>
        </aside>

        <div class="fp-center">
          <div class="fp-toolbar">
            <div class="fp-floors" id="floors"></div>
            <label class="fp-toggle"><input type="checkbox" id="snap" checked> Imán a la grilla</label>
            <div class="fp-zoom"><button type="button" data-z="-">−</button><span id="zlabel">100%</span><button type="button" data-z="+">+</button><button type="button" data-z="fit" title="Ajustar a la pantalla">⤢</button></div>
            <span class="fp-status" id="status">Guardado ✓</span>
          </div>
          <div class="fp-viewport" id="vp"><div class="fp-stagewrap" id="wrap"><div class="fp-stage fp-editable" id="stage"></div></div></div>
        </div>

        <aside class="fp-inspector" id="insp"></aside>
      </div>`;

    if (innerWidth < 700) {
      app.innerHTML = `<section class="card fp-mobile-warning">
        <h2>Editor disponible en computadora</h2>
        <p class="muted">El plano se puede consultar desde el celular, pero para mover mesas y agregar elementos usá una pantalla de al menos 700 px.</p>
        <a class="btn btn--line" href="../mesas/">Volver a Mesas</a>
      </section>`;
      return;
    }

    const stage = $('#stage'), wrap = $('#wrap'), vp = $('#vp'), insp = $('#insp'), status = $('#status');

    /* ================= datos ================= */
    const load = async () => {
      const rid = ctx.rid;
      const [f, t, o, e] = await Promise.all([
        sb.from('floors').select('*').eq('restaurant_id', rid).order('sort').order('id'),
        sb.from('dining_tables').select('*').eq('restaurant_id', rid).order('number'),
        sb.from('floor_objects').select('*').eq('restaurant_id', rid).order('id'),
        sb.from('employees').select('*').eq('restaurant_id', rid).eq('active', true).order('name')
      ]);
      if (f.error || t.error || o.error || e.error) return toast('No se pudo cargar el plano.', true);
      floors = f.data; tables = t.data; objects = o.data; employees = e.data;
      if (!floors.length) {
        const { data } = await sb.from('floors').insert({ restaurant_id: rid, name: 'Planta baja' }).select().single();
        floors = [data];
      }
      if (!floors.some(x => x.id === floorId)) floorId = floors[0].id;
    };

    const list = type => ({ table: tables, object: objects, employee: employees, floor: floors }[type]);
    const get = (type, id) => list(type).find(x => x.id === id);
    const floor = () => floors.find(f => f.id === floorId);
    const nextNumber = () => Math.max(0, ...tables.map(t => t.number)) + 1;

    /* ---------- guardado con debounce ---------- */
    const pending = new Map();
    let flushT;
    function save(type, id, fields) {
      const key = type + ':' + id;
      pending.set(key, { type, id, fields: { ...(pending.get(key)?.fields || {}), ...fields } });
      status.textContent = 'Guardando…'; status.classList.add('is-saving');
      clearTimeout(flushT); flushT = setTimeout(flush, 350);
    }
    async function flush() {
      const jobs = [...pending.values()]; pending.clear();
      const res = await Promise.all(jobs.map(j => sb.from(DB[j.type]).update(j.fields).eq('id', j.id)));
      const err = res.find(r => r.error)?.error;
      status.classList.remove('is-saving');
      if (err) {
        status.textContent = 'Error al guardar';
        toast(err.code === '23505' ? 'Ese número de mesa ya existe.' : esc(err.message), true);
        await load(); render(); return;
      }
      status.textContent = 'Guardado ✓';
    }

    /* historial para Ctrl+Z (cambios de propiedades/geometría) */
    const snapshot = (type, id) => { const o = get(type, id); return o ? { type, id, data: { ...o } } : null; };
    const pushUndo = s => { if (s) { undo.push(s); if (undo.length > 60) undo.shift(); } };
    const FIELDS = {
      table: ['x', 'y', 'w', 'h', 'rotation', 'shape', 'seats', 'number', 'label', 'employee_id', 'floor_id'],
      object: ['x', 'y', 'w', 'h', 'rotation', 'label', 'floor_id'],
      employee: ['x', 'y', 'floor_id', 'name', 'role', 'color', 'phone'],
      floor: ['name', 'width', 'height']
    };
    function doUndo() {
      const s = undo.pop(); if (!s) return toast('Nada para deshacer.');
      if (s.action === 'create') {
        sb.from(DB[s.type]).delete().eq('id', s.id).then(({ error }) => {
          if (error) return toast('No se pudo deshacer el alta.', true);
          const arr = s.type === 'table' ? tables : s.type === 'object' ? objects : s.type === 'employee' ? employees : floors;
          const idx = arr.findIndex(x => x.id === s.id);
          if (idx >= 0) arr.splice(idx, 1);
          sel = null; render();
        });
        return;
      }
      if (s.action === 'delete') {
        const row = { ...s.data };
        delete row.id;
        sb.from(DB[s.type]).insert(row).select().single().then(({ data, error }) => {
          if (error) return toast(dbErrorMessage(error, 'No se pudo deshacer la eliminación.'), true);
          const arr = s.type === 'table' ? tables : s.type === 'object' ? objects : s.type === 'employee' ? employees : floors;
          arr.push(data); sel = { type: s.type, id: data.id }; render();
        });
        return;
      }
      const o = get(s.type, s.id); if (!o) return;
      const fields = Object.fromEntries(FIELDS[s.type].map(k => [k, s.data[k]]));
      Object.assign(o, fields); save(s.type, s.id, fields); render();
    }

    /* ================= dibujo ================= */
    function render() {
      const f = floor();
      $('#floors').innerHTML = floors.map(x => `<button type="button" aria-pressed="${x.id === floorId}" data-floor="${x.id}">${esc(x.name)}</button>`).join('')
        + '<button type="button" class="fp-add" data-floor="new">+ Piso</button>';
      stage.innerHTML = floorHTML(f, { tables, objects, employees }) ;
      const fl = $('.fp-floor', stage);
      fl.insertAdjacentHTML('beforeend', '<span class="fp-fh" data-fh="e"></span><span class="fp-fh" data-fh="s"></span><span class="fp-fh" data-fh="se"></span>');
      applyZoom(); decorateSel(); renderEmps(); renderInspector();
    }

    function redrawItem(type, id, cls = '') {
      const el = stage.querySelector(`.fp-item[data-type="${type}"][data-id="${id}"]`);
      const o = get(type, id); if (!el || !o) return;
      const emp = Object.fromEntries(employees.map(e => [e.id, e]));
      el.outerHTML = type === 'table' ? tableHTML(o, { employee: emp[o.employee_id], cls }) : type === 'object' ? objectHTML(o) : employeeHTML(o);
      decorateSel();
    }

    function decorateSel() {
      $$('.fp-item.is-sel', stage).forEach(el => { el.classList.remove('is-sel'); $$('.fp-h', el).forEach(h => h.remove()); });
      if (!sel) return;
      const el = stage.querySelector(`.fp-item[data-type="${sel.type}"][data-id="${sel.id}"]`);
      if (!el) return;
      el.classList.add('is-sel');
      if (sel.type !== 'employee') el.insertAdjacentHTML('beforeend', ['nw', 'ne', 'sw', 'se', 'rot'].map(h => `<span class="fp-h" data-h="${h}"></span>`).join(''));
    }

    function select(type, id) {
      sel = type ? { type, id } : null;
      decorateSel(); renderInspector();
    }

    function applyZoom() {
      const f = floor();
      stage.style.transform = `scale(${z})`;
      stage.style.width = f.width + 'px'; stage.style.height = f.height + 'px';
      wrap.style.width = (f.width * z + 140) + 'px'; wrap.style.height = (f.height * z + 140) + 'px';
      $('#zlabel').textContent = Math.round(z * 100) + '%';
    }
    const setZoom = nz => { z = Math.min(2, Math.max(.2, nz)); applyZoom(); };
    const fit = () => { const f = floor(); setZoom(Math.min((vp.clientWidth - 140) / f.width, (vp.clientHeight - 140) / f.height, 1.2)); };

    function renderEmps() {
      $('#emps').innerHTML = employees.length ? employees.map(e => `
        <div class="fp-emp-chip ${e.floor_id ? 'is-on' : ''}" data-add="employee" data-emp="${e.id}" title="Arrastralo al plano o sobre una mesa para asignarla">
          <span class="fp-av" style="--c:${e.color}">${esc(initials(e.name))}</span>${esc(e.name)}<small>${ROLES[e.role]?.label || ''}</small>
        </div>`).join('') : '<p class="muted" style="font-size:.75rem;margin:0 .3rem">Todavía no cargaste empleados.</p>';
    }

    /* ================= inspector ================= */
    const num = (label, field, val, attrs = '') => `<label class="field">${label}<input class="input" type="number" data-f="${field}" value="${val}" ${attrs}></label>`;
    function renderInspector() {
      const keys = `<div class="fp-keys">
        <span><kbd>Arrastrar</kbd> mover · <kbd>Alt</kbd> sin imán</span>
        <span><kbd>Supr</kbd> borrar · <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicar</span>
        <span><kbd>Flechas</kbd> mover fino · <kbd>Ctrl</kbd>+<kbd>Z</kbd> deshacer</span>
        <span><kbd>Ctrl</kbd>+rueda zoom · <kbd>Esc</kbd> soltar selección</span></div>`;
      if (!sel) {
        const f = floor();
        const onFloor = tables.filter(t => t.floor_id === f.id);
        const unplaced = tables.filter(t => !floors.some(x => x.id === t.floor_id));
        insp.innerHTML = `
          <p class="eyebrow" style="font-size:.6rem;letter-spacing:.24em;text-transform:uppercase;color:var(--grey);margin:0">Piso</p>
          <h3>${esc(f.name)}</h3>
          <p class="muted">${onFloor.length} mesas · ${onFloor.reduce((s, t) => s + t.seats, 0)} lugares</p>
          <div class="fp-insp-grid" data-type="floor" data-id="${f.id}">
            <label class="field full">Nombre<input class="input" data-f="name" value="${esc(f.name)}" maxlength="40"></label>
            ${num('Ancho (m)', 'width', f.width / 100, 'step="0.5" min="3" max="60" data-scale="100"')}
            ${num('Largo (m)', 'height', f.height / 100, 'step="0.5" min="3" max="60" data-scale="100"')}
          </div>
          <p class="muted">También podés estirar el piso desde las manijas doradas del borde.</p>
          ${floors.length > 1 ? '<div class="fp-actions"><button class="btn btn--danger btn--sm" data-act="delfloor">Eliminar piso</button></div>' : ''}
          ${unplaced.length ? `<h3 style="font-size:1.1rem;margin-top:1.4rem">Mesas sin ubicar</h3><p class="muted">Tocá para ponerlas en este piso.</p>
            <div class="fp-unplaced">${unplaced.map(t => `<button type="button" data-place="${t.id}"><span>Mesa ${t.number}</span><span>${t.seats} lug. →</span></button>`).join('')}</div>` : ''}
          ${keys}`;
        return;
      }
      const o = get(sel.type, sel.id);
      if (!o) { sel = null; return renderInspector(); }
      const rot = `<label class="field full">Rotación · <span id="rotv">${o.rotation || 0}°</span><input class="fp-range" type="range" min="-180" max="180" step="5" data-f="rotation" value="${o.rotation || 0}"></label>`;
      const act = `<div class="fp-actions"><button class="btn btn--line btn--sm" data-act="dup">Duplicar</button><button class="btn btn--danger btn--sm" data-act="del">Eliminar</button></div>`;
      if (sel.type === 'table') {
        insp.innerHTML = `
          <p class="muted" style="margin:0">Código QR · <code>${esc(o.code)}</code></p>
          <h3>Mesa ${o.number}</h3>
          <div class="fp-insp-grid" data-type="table" data-id="${o.id}">
            ${num('Número', 'number', o.number, 'min="1"')}
            ${num('Lugares', 'seats', o.seats, 'min="1" max="30"')}
            <div class="field full">Forma<div class="fp-seg">${[['round', 'Redonda'], ['square', 'Cuadrada'], ['rect', 'Rectangular']].map(([k, l]) => `<button type="button" data-shape="${k}" aria-pressed="${o.shape === k}">${l}</button>`).join('')}</div></div>
            ${num('Ancho (cm)', 'w', o.w, 'min="40" max="800" step="10"')}
            ${num('Largo (cm)', 'h', o.h, 'min="40" max="800" step="10"')}
            ${rot}
            <label class="field full">Mozo asignado<select class="input" data-f="employee_id"><option value="">Sin asignar</option>${employees.map(e => `<option value="${e.id}" ${e.id === o.employee_id ? 'selected' : ''}>${esc(e.name)} · ${ROLES[e.role]?.label || ''}</option>`).join('')}</select></label>
            <label class="field full">Zona<input class="input" data-f="label" value="${esc(o.label || '')}" placeholder="Ventana, patio, VIP…" maxlength="60"></label>
          </div>${act}${keys}`;
      } else if (sel.type === 'object') {
        const k = KINDS[o.kind];
        insp.innerHTML = `
          <p class="muted" style="margin:0">Objeto</p><h3>${k.label}</h3>
          <div class="fp-insp-grid" data-type="object" data-id="${o.id}">
            ${['wall', 'column', 'window', 'door', 'plant'].includes(o.kind) ? '' : `<label class="field full">Texto<input class="input" data-f="label" value="${esc(o.label ?? '')}" placeholder="${k.label}" maxlength="40"></label>`}
            ${num('Ancho (cm)', 'w', o.w, 'min="10" step="10"')}
            ${num('Largo (cm)', 'h', o.h, 'min="10" step="10"')}
            ${rot}
          </div>${act}${keys}`;
      } else {
        const mine = tables.filter(t => t.employee_id === o.id);
        insp.innerHTML = `
          <p class="muted" style="margin:0">Empleado</p><h3>${esc(o.name)}</h3>
          <div class="fp-insp-grid" data-type="employee" data-id="${o.id}">
            <label class="field full">Nombre<input class="input" data-f="name" value="${esc(o.name)}" maxlength="60"></label>
            <label class="field full">Rol<select class="input" data-f="role">${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${k === o.role ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label>
            <div class="field full">Color<div class="fp-swatches">${COLORS.map(c => `<button type="button" style="--c:${c}" data-color="${c}" aria-pressed="${c.toLowerCase() === o.color.toLowerCase()}" aria-label="Color ${c}"></button>`).join('')}</div></div>
            <label class="field full">Teléfono<input class="input" data-f="phone" value="${esc(o.phone || '')}" maxlength="30"></label>
          </div>
          <p class="muted">Esta lista son empleados del plano. Los integrantes con acceso al panel se administran en <a href="../equipo/">Equipo</a>.</p>
          <p class="muted">${mine.length ? `Atiende: ${mine.map(t => 'Mesa ' + t.number).join(', ')}` : 'Soltalo sobre una mesa para asignársela.'}</p>
          <div class="fp-actions">
            ${o.floor_id ? '<button class="btn btn--line btn--sm" data-act="unplace">Quitar del plano</button>' : ''}
            <button class="btn btn--danger btn--sm" data-act="delemp">Dar de baja</button>
          </div>${keys}`;
      }
    }

    // cambios desde el inspector
    let inspSnap = null;
    insp.addEventListener('focusin', e => { const g = e.target.closest('[data-type]'); if (g) inspSnap = snapshot(g.dataset.type, +g.dataset.id); });
    insp.addEventListener('input', e => {
      const inp = e.target.closest('[data-f]'); if (!inp) return;
      const g = inp.closest('[data-type]'), type = g.dataset.type, id = +g.dataset.id, o = get(type, id);
      let v = inp.value;
      if (inp.type === 'number' || inp.type === 'range') { v = +v * (+inp.dataset.scale || 1); if (!Number.isFinite(v)) return; v = Math.round(v); }
      if (inp.dataset.f === 'employee_id') v = v ? +v : null;
      if (inp.dataset.f === 'label' && type === 'table') v = v.trim() || null;
      if (inp.dataset.f === 'rotation') $('#rotv').textContent = v + '°';
      if (type === 'floor' && ['width', 'height'].includes(inp.dataset.f)) {
        const meters = v / 100;
        if (meters < 3 || meters > 60) return;
      }
      if (type === 'table' && ['w', 'h'].includes(inp.dataset.f) && o.shape !== 'rect') o.w = o.h = v;
      else o[inp.dataset.f] = v;
      if (type === 'floor') { const fl = $('.fp-floor', stage); fl.style.width = floor().width + 'px'; fl.style.height = floor().height + 'px'; applyZoom(); $('#floors').querySelector(`[data-floor="${id}"]`).textContent = floor().name; }
      else redrawItem(type, id);
      if (type === 'employee') renderEmps();
    });
    insp.addEventListener('change', e => {
      const inp = e.target.closest('[data-f]');
      const g = inp?.closest('[data-type]');
      if (!g || !inp) return;
      const type = g.dataset.type, id = +g.dataset.id, o = get(type, id);
      let v = inp.value;
      if (inp.type === 'number' || inp.type === 'range') { v = +v * (+inp.dataset.scale || 1); v = Math.round(v); }
      if (type === 'floor' && ['width', 'height'].includes(inp.dataset.f)) {
        const meters = v / 100;
        if (!Number.isFinite(meters) || meters < 3 || meters > 60) {
          inp.value = (o[inp.dataset.f] / 100).toFixed(1);
          toast('El piso debe tener entre 3 y 60 metros.', true);
          return;
        }
      }
      if (inp.dataset.f === 'number' && (!Number.isInteger(v) || v < 1)) {
        inp.value = o.number;
        toast('El número de mesa debe ser entero y mayor a cero.', true);
        return;
      }
      if (inspSnap) { pushUndo(inspSnap); inspSnap = null; }
      const fields = { [inp.dataset.f]: inp.dataset.f === 'employee_id' ? (v ? +v : null) : v };
      save(type, id, fields);
      if (sel?.type === 'employee') render();
      else if (sel?.type === 'table') { redrawItem('table', sel.id); renderInspector(); }
    });
    insp.addEventListener('click', async e => {
      const g = e.target.closest('[data-type]');
      const sh = e.target.closest('[data-shape]');
      if (sh) {
        const o = get('table', +g.dataset.id); pushUndo(snapshot('table', o.id));
        o.shape = sh.dataset.shape;
        if (o.shape !== 'rect') o.w = o.h = Math.max(o.w, o.h); else if (o.w === o.h) o.w = Math.round(o.w * 1.6 / 10) * 10;
        save('table', o.id, { shape: o.shape, w: o.w, h: o.h }); redrawItem('table', o.id); renderInspector(); return;
      }
      const sw = e.target.closest('[data-color]');
      if (sw) { const o = get('employee', +g.dataset.id); pushUndo(snapshot('employee', o.id)); o.color = sw.dataset.color; save('employee', o.id, { color: o.color }); render(); return; }
      const pl = e.target.closest('[data-place]');
      if (pl) { const t = get('table', +pl.dataset.place); const c = viewCenter(); Object.assign(t, { floor_id: floorId, x: snap(c.x - t.w / 2), y: snap(c.y - t.h / 2) }); save('table', t.id, { floor_id: t.floor_id, x: t.x, y: t.y }); render(); popIn('table', t.id); return; }
      const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
      if (a === 'dup') duplicate();
      if (a === 'del') remove();
      if (a === 'delfloor') deleteFloor();
      if (a === 'unplace') { const o = get('employee', sel.id); Object.assign(o, { floor_id: null, x: null, y: null }); save('employee', o.id, { floor_id: null, x: null, y: null }); sel = null; render(); }
      if (a === 'delemp') {
        const o = get('employee', sel.id);
        if (!(await confirmDialog(`¿Dar de baja a ${o.name}? Se quita de las mesas que atiende.`, { title: 'Dar de baja', confirmLabel: 'Dar de baja', cancelLabel: 'Cancelar' }))) return;
        const { error } = await sb.from('employees').delete().eq('id', o.id);
        if (error) return toast('No se pudo dar de baja.', true);
        employees = employees.filter(x => x !== o); tables.forEach(t => { if (t.employee_id === o.id) t.employee_id = null; });
        sel = null; render(); toast(`${esc(o.name)} dado de baja.`);
      }
    });

    /* ================= utilidades de posición ================= */
    const snap = (v, step = GRID, force) => (snapOn && !force) ? Math.round(v / step) * step : Math.round(v);
    const toFloor = (cx, cy) => { const r = stage.getBoundingClientRect(); return { x: (cx - r.left) / z, y: (cy - r.top) / z }; };
    const viewCenter = () => { const r = vp.getBoundingClientRect(); return toFloor(r.left + r.width / 2, r.top + r.height / 2); };
    const sizeOf = (type, o) => type === 'employee' ? { w: EMP_SIZE, h: EMP_SIZE } : { w: o.w, h: o.h };
    const clampPos = (type, o, x, y) => { const f = floor(), s = sizeOf(type, o); return { x: Math.max(0, Math.min(f.width - s.w, x)), y: Math.max(0, Math.min(f.height - s.h, y)) }; };
    const tableAt = (cx, cy, exceptEl) => document.elementsFromPoint(cx, cy).find(el => el !== exceptEl && el.classList?.contains('fp-table'));
    function popIn(type, id) { const el = stage.querySelector(`.fp-item[data-type="${type}"][data-id="${id}"]`); el?.classList.add('is-new'); setTimeout(() => el?.classList.remove('is-new'), 900); }
    let tipEl;
    const tip = (x, y, text) => { if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'fp-tip'; } $('.fp-floor', stage).appendChild(tipEl); tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px'; tipEl.textContent = text; };
    const hideTip = () => tipEl?.remove();
    const m = v => (v / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 }) + ' m';

    /* ================= arrastrar en el plano ================= */
    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const fh = e.target.closest('.fp-fh'), h = e.target.closest('.fp-h'), it = e.target.closest('.fp-item');
      if (fh) return floorResize(e, fh.dataset.fh);
      if (h) return handleDrag(e, h.dataset.h);
      if (it) { select(it.dataset.type, +it.dataset.id); return moveDrag(e, it.dataset.type, +it.dataset.id); }
      select(null);
    });

    // escucha en window: los elementos se redibujan durante el arrastre y no deben perder el puntero
    function drag(e, onMove, onUp) {
      e.preventDefault();
      let raf = 0, last = null;
      const mv = ev => { last = ev; if (!raf) raf = requestAnimationFrame(() => { raf = 0; onMove(last); }); };
      const up = ev => {
        cancelAnimationFrame(raf); if (last) onMove(last);
        removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        onUp(ev);
      };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    }

    function moveDrag(e, type, id) {
      const o = get(type, id), snap0 = snapshot(type, id);
      const sx = e.clientX, sy = e.clientY, ox = o.x, oy = o.y;
      let moved = false, dropT = null;
      const el = () => stage.querySelector(`.fp-item[data-type="${type}"][data-id="${id}"]`);
      drag(e, ev => {
        const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z;
        if (!moved && Math.hypot(dx, dy) * z < 3) return;
        moved = true;
        const p = clampPos(type, o, snap(ox + dx, GRID, ev.altKey), snap(oy + dy, GRID, ev.altKey));
        o.x = p.x; o.y = p.y;
        const node = el(); node.classList.add('is-dragging'); node.style.left = o.x + 'px'; node.style.top = o.y + 'px';
        tip(o.x + sizeOf(type, o).w / 2, o.y, `${m(o.x)} · ${m(o.y)}`);
        if (type === 'employee') {
          const t = tableAt(ev.clientX, ev.clientY, node);
          if (t !== dropT) { dropT?.classList.remove('is-drop'); dropT = t; dropT?.classList.add('is-drop'); }
        }
      }, () => {
        hideTip(); el()?.classList.remove('is-dragging');
        if (!moved) return;
        pushUndo(snap0);
        save(type, id, { x: o.x, y: o.y });
        if (type === 'employee' && dropT) assign(+dropT.dataset.id, id);
      });
    }

    function assign(tableId, empId) {
      const t = get('table', tableId), emp = get('employee', empId);
      pushUndo(snapshot('table', tableId));
      t.employee_id = empId; save('table', tableId, { employee_id: empId });
      render(); popIn('table', tableId);
      toast(`<strong>${esc(emp.name)}</strong> atiende la Mesa ${t.number}`);
    }

    function handleDrag(e, h) {
      const { type, id } = sel, o = get(type, id), s0 = { ...o }, snap0 = snapshot(type, id);
      const sx = e.clientX, sy = e.clientY;
      const min = type === 'table' ? 40 : 10;
      const node = stage.querySelector(`.fp-item[data-type="${type}"][data-id="${id}"]`);
      const r = node.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      drag(e, ev => {
        if (h === 'rot') {
          let a = Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI + 90;
          if (a > 180) a -= 360;
          o.rotation = ev.shiftKey ? Math.round(a) : Math.round(a / 15) * 15;
          node.style.transform = `rotate(${o.rotation}deg)`;
          tip(o.x + o.w / 2, o.y - 30, o.rotation + '°');
          return;
        }
        const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z, th = -(s0.rotation || 0) * Math.PI / 180;
        const lx = dx * Math.cos(th) - dy * Math.sin(th), ly = dx * Math.sin(th) + dy * Math.cos(th);
        let w = s0.w + (h.includes('e') ? lx : -lx), hh = s0.h + (h.includes('s') ? ly : -ly);
        w = Math.max(min, snap(w, GRID, ev.altKey)); hh = Math.max(min, snap(hh, GRID, ev.altKey));
        if (type === 'table' && s0.shape !== 'rect') w = hh = Math.max(w, hh);
        o.w = w; o.h = hh;
        o.x = h.includes('w') ? s0.x + (s0.w - w) : s0.x;
        o.y = h.includes('n') ? s0.y + (s0.h - hh) : s0.y;
        redrawItem(type, id);
        tip(o.x + o.w / 2, o.y, `${m(o.w)} × ${m(o.h)}`);
      }, () => {
        hideTip(); pushUndo(snap0);
        save(type, id, { x: o.x, y: o.y, w: o.w, h: o.h, rotation: o.rotation || 0 });
        redrawItem(type, id); renderInspector();
      });
    }

    function floorResize(e, dir) {
      const f = floor(), s0 = { w: f.width, h: f.height }, snap0 = snapshot('floor', f.id);
      const sx = e.clientX, sy = e.clientY, fl = $('.fp-floor', stage);
      // no se puede achicar por debajo de lo que ya está dibujado
      const items = [...tables.filter(t => t.floor_id === f.id), ...objects.filter(o => o.floor_id === f.id)];
      const minW = Math.max(300, ...items.map(i => i.x + i.w)), minH = Math.max(300, ...items.map(i => i.y + i.h));
      fl.classList.add('no-anim');
      drag(e, ev => {
        if (dir.includes('e')) f.width = Math.min(6000, Math.max(minW, snap(s0.w + (ev.clientX - sx) / z, 50)));
        if (dir.includes('s')) f.height = Math.min(6000, Math.max(minH, snap(s0.h + (ev.clientY - sy) / z, 50)));
        fl.style.width = f.width + 'px'; fl.style.height = f.height + 'px';
        $('.fp-floor__size', fl).textContent = `${m(f.width).replace(' m', '')} × ${m(f.height)}`;
        applyZoom();
      }, () => { fl.classList.remove('no-anim'); pushUndo(snap0); save('floor', f.id, { width: f.width, height: f.height }); renderInspector(); });
    }

    /* ================= arrastrar desde la paleta ================= */
    $('#pal').addEventListener('pointerdown', e => {
      const it = e.target.closest('[data-add]'); if (!it || e.button !== 0) return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY;
      let ghost = null, moved = false, dropT = null;
      const kind = it.dataset.add;
      const spec = kind === 'table' ? TABLE_PRESETS.find(p => p.key === it.dataset.preset)
        : kind === 'object' ? { kind: it.dataset.kind, ...KINDS[it.dataset.kind] }
        : get('employee', +it.dataset.emp);
      const ghostHTML = () => kind === 'table' ? tableHTML({ id: 0, number: nextNumber(), x: 0, y: 0, rotation: 0, ...spec })
        : kind === 'object' ? objectHTML({ id: 0, x: 0, y: 0, rotation: 0, label: null, ...spec, w: Math.min(spec.w, 360), h: Math.min(spec.h, 260) })
        : employeeHTML({ ...spec, x: 0, y: 0 });
      const move = ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        if (!ghost) {
          moved = true;
          ghost = document.createElement('div'); ghost.className = 'fp-ghost';
          ghost.innerHTML = `<div style="transform:scale(${z});transform-origin:0 0;position:relative">${ghostHTML()}</div>`;
          const inner = ghost.firstElementChild.firstElementChild; inner.style.position = 'relative'; inner.style.left = inner.style.top = '0';
          document.body.appendChild(ghost);
        }
        const s = kind === 'employee' ? { w: EMP_SIZE, h: EMP_SIZE } : spec;
        ghost.style.left = (ev.clientX - s.w * z / 2 + s.w * z / 2) + 'px'; ghost.style.top = ev.clientY + 'px';
        ghost.style.marginLeft = (-s.w * z / 2) + 'px'; ghost.style.marginTop = (-s.h * z / 2) + 'px';
        ghost.style.transform = 'none';
        const fr = $('.fp-floor', stage).getBoundingClientRect();
        ghost.classList.toggle('is-over', ev.clientX > fr.left && ev.clientX < fr.right && ev.clientY > fr.top && ev.clientY < fr.bottom);
        if (kind === 'employee') { const t = tableAt(ev.clientX, ev.clientY); if (t !== dropT) { dropT?.classList.remove('is-drop'); dropT = t; dropT?.classList.add('is-drop'); } }
      };
      const up = async ev => {
        removeEventListener('pointermove', move); removeEventListener('pointerup', up);
        ghost?.remove(); dropT?.classList.remove('is-drop');
        const fr = $('.fp-floor', stage).getBoundingClientRect();
        const inside = ev.clientX > fr.left && ev.clientX < fr.right && ev.clientY > fr.top && ev.clientY < fr.bottom;
        if (moved && !inside) return;
        const p = moved ? toFloor(ev.clientX, ev.clientY) : viewCenter();
        if (kind === 'employee' && dropT) { placeEmployee(spec, p, false); return assign(+dropT.dataset.id, spec.id); }
        if (kind === 'table') addTable(spec, p);
        if (kind === 'object') addObject(spec, p);
        if (kind === 'employee') placeEmployee(spec, p, true);
      };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    });

    async function addTable(p, at) {
      const pos = clampPos('table', p, snap(at.x - p.w / 2), snap(at.y - p.h / 2));
      const row = { restaurant_id: ctx.rid, floor_id: floorId, number: nextNumber(), seats: p.seats, shape: p.shape, w: p.w, h: p.h, x: pos.x, y: pos.y, rotation: p.rotation || 0, label: p.label || null };
      const { data, error } = await sb.from('dining_tables').insert(row).select().single();
      if (error) return toast('No se pudo crear la mesa.', true);
      tables.push(data); pushUndo({ action: 'create', type: 'table', id: data.id, data: { ...data } }); sel = { type: 'table', id: data.id }; render(); popIn('table', data.id);
      toast(`Mesa ${data.number} creada · su QR ya está en <a href="../qr/">Mesas y QR</a>`);
    }
    async function addObject(k, at) {
      const pos = clampPos('object', k, snap(at.x - k.w / 2), snap(at.y - k.h / 2));
      const { data, error } = await sb.from('floor_objects').insert({ restaurant_id: ctx.rid, floor_id: floorId, kind: k.kind, w: k.w, h: k.h, x: pos.x, y: pos.y, rotation: k.rotation || 0, label: k.label ?? null }).select().single();
      if (error) return toast('No se pudo agregar el objeto.', true);
      objects.push(data); pushUndo({ action: 'create', type: 'object', id: data.id, data: { ...data } }); sel = { type: 'object', id: data.id }; render(); popIn('object', data.id);
    }
    function placeEmployee(emp, at, selectIt) {
      const pos = clampPos('employee', emp, snap(at.x - EMP_SIZE / 2), snap(at.y - EMP_SIZE / 2));
      pushUndo(snapshot('employee', emp.id));
      Object.assign(emp, { floor_id: floorId, x: pos.x, y: pos.y });
      save('employee', emp.id, { floor_id: floorId, x: pos.x, y: pos.y });
      if (selectIt) sel = { type: 'employee', id: emp.id };
      render(); popIn('employee', emp.id);
    }

    async function duplicate() {
      if (!sel || sel.type === 'employee') return;
      const o = get(sel.type, sel.id);
      const at = { x: o.x + o.w / 2 + 30, y: o.y + o.h / 2 + 30 };
      if (sel.type === 'table') addTable({ ...o, seats: o.seats }, at);
      else addObject({ ...o }, at);
    }

    async function remove() {
      if (!sel) return;
      const { type, id } = sel, o = get(type, id);
      if (type === 'employee') { Object.assign(o, { floor_id: null, x: null, y: null }); save('employee', id, { floor_id: null, x: null, y: null }); sel = null; return render(); }
      if (type === 'table' && !(await confirmDialog(`¿Eliminar la Mesa ${o.number}? Su QR deja de funcionar.`, { title: 'Eliminar mesa', confirmLabel: 'Eliminar', cancelLabel: 'Cancelar' }))) return;
      pushUndo({ action: 'delete', type, id, data: { ...o } });
      const { error } = await sb.from(DB[type]).delete().eq('id', id);
      if (error) return toast(error.code === '23503' ? 'La mesa tiene pedidos registrados: desactivala desde Mesas y QR.' : 'No se pudo eliminar.', true);
      const el = stage.querySelector(`.fp-item[data-type="${type}"][data-id="${id}"]`);
      el?.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: .6 }], { duration: 220, easing: 'ease-in' });
      if (type === 'table') tables = tables.filter(x => x.id !== id); else objects = objects.filter(x => x.id !== id);
      sel = null; setTimeout(render, 200);
    }

    async function deleteFloor() {
      const f = floor();
      if (!(await confirmDialog(`¿Eliminar "${f.name}"? Sus objetos se borran y sus mesas quedan "sin ubicar".`, { title: 'Eliminar piso', confirmLabel: 'Eliminar', cancelLabel: 'Cancelar' }))) return;
      pushUndo({ action: 'delete', type: 'floor', id: f.id, data: { ...f } });
      const { error } = await sb.from('floors').delete().eq('id', f.id);
      if (error) return toast('No se pudo eliminar el piso.', true);
      await load(); floorId = floors[0].id; sel = null; render(); fit();
    }

    /* ================= barra superior ================= */
    $('#floors').addEventListener('click', async e => {
      const b = e.target.closest('[data-floor]'); if (!b) return;
      if (b.dataset.floor === 'new') {
        const { data, error } = await sb.from('floors').insert({ restaurant_id: ctx.rid, name: `Piso ${floors.length + 1}`, sort: floors.length, width: floor().width, height: floor().height }).select().single();
        if (error) return toast('No se pudo crear el piso.', true);
        floors.push(data); floorId = data.id; sel = null; render(); fit();
        toast(`Piso creado. Cambiale el nombre en el panel de la derecha.`); return;
      }
      floorId = +b.dataset.floor; sel = null; render(); fit();
    });
    $('.fp-zoom').addEventListener('click', e => {
      const b = e.target.closest('[data-z]'); if (!b) return;
      if (b.dataset.z === 'fit') fit(); else setZoom(z * (b.dataset.z === '+' ? 1.2 : 1 / 1.2));
    });
    $('#snap').onchange = e => { snapOn = e.target.checked; };
    vp.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); setZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });

    // paneo arrastrando el fondo
    vp.addEventListener('pointerdown', e => {
      if (e.target !== vp && e.target !== wrap) return;
      select(null);
      const sx = e.clientX, sy = e.clientY, sl = vp.scrollLeft, st = vp.scrollTop;
      vp.classList.add('is-panning');
      const mv = ev => { vp.scrollLeft = sl - (ev.clientX - sx); vp.scrollTop = st - (ev.clientY - sy); };
      const up = () => { vp.classList.remove('is-panning'); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });

    /* ================= teclado ================= */
    addEventListener('keydown', e => {
      if (e.target.closest('input,select,textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return doUndo(); }
      if (!sel) return;
      if (e.key === 'Escape') return select(null);
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return remove(); }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); return duplicate(); }
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) {
        e.preventDefault();
        const o = get(sel.type, sel.id), step = e.shiftKey ? 50 : GRID;
        pushUndo(snapshot(sel.type, sel.id));
        const p = clampPos(sel.type, o, o.x + d[0] * step, o.y + d[1] * step);
        o.x = p.x; o.y = p.y; save(sel.type, sel.id, { x: o.x, y: o.y }); redrawItem(sel.type, sel.id);
      }
    }, { signal });

    /* ================= empleados nuevos ================= */
    $('#newEmp').onsubmit = async e => {
      e.preventDefault();
      const f = e.target, role = f.role.value;
      const { data, error } = await sb.from('employees').insert({ restaurant_id: ctx.rid, name: f.name.value.trim(), role, color: ROLES[role].color }).select().single();
      if (error) return toast('No se pudo agregar el empleado.', true);
      employees.push(data); employees.sort((a, b) => a.name.localeCompare(b.name)); f.reset(); renderEmps();
      toast(`${esc(data.name)} agregado. Arrastralo al plano o sobre una mesa.`);
    };

    addEventListener('beforeunload', e => { if (pending.size) { flush(); e.preventDefault(); } }, { signal });
    // Al cambiar de sección dentro del panel: guarda lo que quedó pendiente
    onLeave(() => { clearTimeout(flushT); if (pending.size) flush(); });

    await load(); render(); fit();
  }
});
