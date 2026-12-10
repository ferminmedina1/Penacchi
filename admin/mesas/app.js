import { boot, ctx, sb, $, $$, esc, money, ago, time, toast, chime, notify, debounce, hasPermission, confirmDialog } from '../assets/admin.js';
import { floorHTML } from '../assets/floor.js';

const NEXT = { nuevo: ['preparando', 'Tomar pedido'], preparando: ['listo', 'Listo para retirar'], listo: ['servido', 'Marcar servido'] };
const LABEL = { nuevo: 'Nuevo', preparando: 'En preparación', listo: 'Listo para retirar', servido: 'Servido' };

boot({
  page: 'mesas',
  title: 'Mesas',
  subtitle: 'Recibí pedidos del QR o cargalos manualmente desde el panel.',
  actions: `<div class="mesa-controls">
      <div class="mesa-controls__primary">
        <div class="tabs" id="view">
          <button aria-pressed="false" data-v="plan">Plano</button>
          <button aria-pressed="false" data-v="list">Lista</button>
        </div>
        <label class="field mesa-template">Ticket
          <select class="input" id="ticketTemplate">
            <option value="classic">Clásico</option>
            <option value="compact">Compacto</option>
            <option value="wide">Amplio</option>
            <option value="minimal">Minimalista</option>
          </select>
        </label>
        <button class="btn btn--sm" id="newOrder" type="button">+ Nuevo pedido</button>
        <button class="btn btn--line btn--sm" id="sound" type="button">🔔 Activar avisos</button>
      </div>
      <div class="mesa-controls__secondary">
        <div class="tabs" id="filter">
          <button aria-pressed="true" data-f="all">Todas</button>
          <button aria-pressed="false" data-f="busy">Ocupadas</button>
          <button aria-pressed="false" data-f="free">Libres</button>
          <button aria-pressed="false" data-f="bill">Piden la cuenta</button>
          <button aria-pressed="false" data-f="new">Nuevos</button>
          <button aria-pressed="false" data-f="preparing">En preparación</button>
          <button aria-pressed="false" data-f="served">Servidos</button>
        </div>
        <label class="field mesa-sort">Ordenar
          <select class="input" id="sort">
            <option value="priority">Prioridad</option>
            <option value="table-asc">Mesa · menor a mayor</option>
            <option value="table-desc">Mesa · mayor a menor</option>
            <option value="recent">Pedido más reciente</option>
            <option value="oldest">Pedido más antiguo</option>
            <option value="status">Estado</option>
          </select>
        </label>
      </div>
    </div>
    `,
  async render(app, { signal, onLeave }) {
    let tables = [], orders = [], dishes = [], filter = 'all', sort = 'priority', flash = new Set();
    let floors = null, objects = [], employees = [], floorId = null;
    let planZoom = null, suppressPlanClick = false, planPan = null;
    let view = (() => {
      if (innerWidth < 700) return 'list';
      try { return localStorage.getItem('adm-mesas-view') || 'plan'; } catch (e) { return 'plan'; }
    })();
    let ticketTemplate = (() => { try { return localStorage.getItem('adm-mesas-template') || 'classic'; } catch (e) { return 'classic'; } })();
    const expandedTables = new Set();
    let editorLines = [], editorOrder = null, lineSeq = 0;
    const dialog = document.createElement('dialog');
    dialog.className = 'dlg';
    dialog.setAttribute('aria-label', 'Editor de pedido');
    document.body.append(dialog);
    const syncView = () => $$('#view button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === view));
    const syncFilter = () => $$('#filter button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
    if (!hasPermission('mesas.manage')) $('#newOrder')?.remove();
    syncView();

    const load = async () => {
      const [t, o, d] = await Promise.all([
        sb.from('dining_tables').select('*').eq('restaurant_id', ctx.rid).eq('active', true).order('number'),
        sb.from('orders').select('id,table_id,status,note,total,created_at,order_items(id,dish_id,name,category,qty,unit_price,options,note)').eq('restaurant_id', ctx.rid)
          .in('status', ['nuevo', 'preparando', 'listo', 'servido']).order('created_at'),
        sb.from('dishes').select('id,category,name,price,options,allow_note,available').eq('restaurant_id', ctx.rid).order('sort').order('id')
      ]);
      if (t.error || o.error || d.error) return toast('No se pudieron cargar las mesas y los pedidos.', true);
      tables = t.data || []; orders = o.data || []; dishes = d.data || [];
      if (!floors) {
        const [f, ob, em] = await Promise.all([
          sb.from('floors').select('*').eq('restaurant_id', ctx.rid).order('sort').order('id'),
          sb.from('floor_objects').select('*').eq('restaurant_id', ctx.rid),
          sb.from('employees').select('*').eq('restaurant_id', ctx.rid).eq('active', true)
        ]);
        floors = f.data || []; objects = ob.data || []; employees = em.data || [];
        floorId = floors[0]?.id ?? null;
      }
      draw();
    };

    const draw = () => {
      const byTable = {};
      orders.forEach(o => (byTable[o.table_id] ||= []).push(o));
      let list = tables;
      if (filter === 'busy') list = tables.filter(t => (byTable[t.id] || []).length);
      if (filter === 'free') list = tables.filter(t => !(byTable[t.id] || []).length && !t.bill_requested_at);
      if (filter === 'bill') list = tables.filter(t => t.bill_requested_at);
      if (['new', 'preparing', 'served'].includes(filter)) list = tables.filter(t => (byTable[t.id] || []).some(o =>
        o.status === ({ new: 'nuevo', preparing: 'preparando', served: 'servido' })[filter]));

      const priority = t => {
        const os = byTable[t.id] || [];
        return t.bill_requested_at ? 0 : os.some(o => o.status === 'nuevo') ? 1 : 2;
      };
      const statePriority = t => {
        const os = byTable[t.id] || [];
        return t.bill_requested_at ? 0 : os.some(o => o.status === 'nuevo') ? 1
          : os.some(o => o.status === 'preparando') ? 2 : os.some(o => o.status === 'servido') ? 3 : 4;
      };
      const firstOrderTime = t => (byTable[t.id] || []).reduce((value, o) => Math.min(value, new Date(o.created_at).getTime()), Infinity);
      const lastOrderTime = t => (byTable[t.id] || []).reduce((value, o) => Math.max(value, new Date(o.created_at).getTime()), 0);
      list = [...list].sort((a, b) => {
        if (sort === 'table-asc') return a.number - b.number;
        if (sort === 'table-desc') return b.number - a.number;
        if (sort === 'recent') return lastOrderTime(b) - lastOrderTime(a) || a.number - b.number;
        if (sort === 'oldest') return firstOrderTime(a) - firstOrderTime(b) || a.number - b.number;
        if (sort === 'status') return statePriority(a) - statePriority(b) || a.number - b.number;
        return priority(a) - priority(b) || a.number - b.number;
      });

      const cards = list.length ? `<div class="tables mesas-template--${ticketTemplate}">${list.map(t => {
        const os = byTable[t.id] || [];
        const tot = os.reduce((s, o) => s + +o.total, 0);
        const state = t.bill_requested_at ? '<span class="chip chip--bill">Pide la cuenta</span>'
          : os.length ? '<span class="chip chip--busy">Ocupada</span>' : '<span class="chip chip--free">Libre</span>';
        const minimal = ticketTemplate === 'minimal';
        const expanded = expandedTables.has(String(t.id));
        const summaryState = t.bill_requested_at ? `cuenta pedida ${ago(t.bill_requested_at)}`
          : os.length ? `${os.length} ${os.length === 1 ? 'pedido abierto' : 'pedidos abiertos'}` : 'Libre';
        return `
        <article class="tcard ${!os.length && !t.bill_requested_at ? 'is-free' : ''} ${os.length ? 'is-busy' : ''} ${t.bill_requested_at ? 'is-bill' : ''} ${flash.has(t.id) ? 'is-flash' : ''}" data-t="${t.id}">
          ${minimal ? `<button type="button" class="tcard-minimal__summary" data-toggle-table="${t.id}" aria-expanded="${expanded}" aria-controls="table-content-${t.id}">
            <span><strong>Mesa ${t.number}</strong><small>${t.seats} lugares · ${summaryState}${t.label ? ` · ${esc(t.label)}` : ''}</small></span><span class="tcard-minimal__chevron" aria-hidden="true">⌄</span>
          </button>` : `<div class="tcard__head">
            <div><h3>Mesa ${t.number}</h3><small>${t.seats} lugares${t.label ? ' · ' + esc(t.label) : ''}${t.bill_requested_at ? ' · cuenta pedida ' + ago(t.bill_requested_at) : ''}</small></div>
            ${state}
          </div>`}
          ${minimal ? `<div class="tcard-minimal__content" id="table-content-${t.id}" ${expanded ? '' : 'hidden'}>` : ''}
          <div class="tcard__body">
            ${os.length ? os.map(o => `
              <div class="order" ${hasPermission('mesas.manage') ? `data-order-id="${o.id}"` : ''}>
                <div class="order__top"><span>${hasPermission('mesas.manage') ? `<span class="order__drag" title="Arrastrá el pedido a otra mesa" aria-label="Arrastrar pedido ${o.id}">⠿</span>` : ''}#${o.id} · ${time(o.created_at)} · ${ago(o.created_at)}</span><span class="chip chip--${o.status}">${LABEL[o.status]}</span></div>
                <ul>${o.order_items.map(i => `<li><span><b>${i.qty}×</b>${esc(i.name)}${(i.options || []).length ? `<small class="it-opts">${i.options.map(o => esc(o.name)).join(' · ')}</small>` : ''}${i.note ? `<small class="it-note">“${esc(i.note)}”</small>` : ''}</span><span>${money(i.qty * i.unit_price)}</span></li>`).join('')}</ul>
                ${o.note ? `<p class="order__note">“${esc(o.note)}”</p>` : ''}
                <div class="order__acts">
                  ${hasPermission('mesas.manage') ? `<button class="btn btn--line btn--sm" data-act="edit" data-id="${o.id}">Editar</button>` : ''}
                  ${NEXT[o.status] && (hasPermission('cocina.manage') || hasPermission('mesas.manage')) ? `<button class="btn btn--sm" data-act="status" data-id="${o.id}" data-s="${NEXT[o.status][0]}">${NEXT[o.status][1]}</button>` : ''}
                  ${hasPermission('mesas.manage') ? `<button class="btn btn--danger btn--sm" data-act="cancel" data-id="${o.id}">Anular</button>` : ''}
                </div>
              </div>`).join('') : '<p class="tcard__free">Sin pedidos abiertos.</p>'}
          </div>
          ${os.length || t.bill_requested_at || hasPermission('mesas.manage') ? `
          <div class="tcard__foot">
            ${os.length ? `<div><small class="muted">Total de la mesa</small><br><strong>${money(tot)}</strong></div>` : ''}
            <div style="display:flex;gap:.4rem;flex-wrap:wrap">
              ${hasPermission('mesas.manage') ? `<button class="btn btn--line btn--sm" data-act="new-order" data-t="${t.id}">+ Nuevo pedido</button>` : ''}
              ${t.bill_requested_at && hasPermission('mesas.manage') ? `<button class="btn btn--line btn--sm" data-act="seen" data-t="${t.id}">Cuenta llevada</button>` : ''}
              ${os.length && hasPermission('mesas.manage') ? `<button class="btn btn--dark btn--sm" data-act="close" data-t="${t.id}">Cerrar · cobrada</button>` : ''}
            </div>
          </div>` : ''}
          ${minimal ? '</div>' : ''}
        </article>`;
      }).join('')}</div>` : '<p class="empty">No hay mesas en este filtro.</p>';
      app.innerHTML = view === 'plan'
        ? `<div class="mesas-content"><section class="mesas-plan">${planHTML(byTable)}</section>${cards}</div>`
        : cards;
      if (view === 'plan') fitPlan();
    };

    /* ---------- plano en vivo ---------- */
    const planHTML = byTable => {
      const f = floors?.find(x => x.id === floorId);
      if (!f) return '<p class="muted">Todavía no hay plano. Armalo en <a href="../salon/">Plano del salón</a>.</p>';
      return `<div class="fp-live-tools">
          <label for="planZoom">Tamaño del plano</label>
          <output id="planZoomValue" for="planZoom">100%</output>
          <input id="planZoom" type="range" min="30" max="200" step="5" value="100" aria-label="Tamaño del plano">
          <button type="button" class="btn btn--line btn--sm" data-plan-fit>Ajustar</button>
        </div>
        <div class="fp-livewrap">
        <div class="fp-legend">
          ${floors.length > 1 ? `<div class="tabs" id="pfloors">${floors.map(x => `<button aria-pressed="${x.id === floorId}" data-pf="${x.id}">${esc(x.name)}</button>`).join('')}</div>` : ''}
          <div class="fp-legend__states">
            <span><i style="background:#dcebd7;border-color:#86a97f"></i>Libre</span><span><i style="background:#9A7420;border-color:#6f5314"></i>Ocupada</span><span><i style="background:#c45c52;border-color:#8f3b32"></i>Pide la cuenta</span>
          </div>
          <span class="muted fp-legend__hint">Arrastrá el fondo para desplazarte · Tocá una mesa para ver sus pedidos${hasPermission('mesas.manage') ? ' · Arrastrá el control de un pedido sobre otra tarjeta o mesa para trasladarlo' : ''}</span>
        </div>
        <div class="fp-liveviewport" id="planViewport"><div class="fp-stagewrap" id="pwrap"><div class="fp-stage fp-live mesas-template--${ticketTemplate}" id="pstage">${floorHTML(f, {
          tables, objects, employees,
          tableOpts: t => {
            const os = byTable[t.id] || [];
            const tot = os.reduce((s, o) => s + +o.total, 0);
            return {
              cls: t.bill_requested_at ? 'st-bill' : os.length ? 'st-busy' : 'st-free',
              extra: t.bill_requested_at || os.length ? `<span class="fp-badge">${ticketTemplate === 'minimal'
                ? t.bill_requested_at ? 'Cuenta pedida' : `${os.length} ${os.length === 1 ? 'pedido' : 'pedidos'}`
                : `${money(tot)}${os.some(o => o.status === 'nuevo') ? ' · nuevo' : ''}`}</span>` : ''
            };
          }
        })}</div></div></div></div>`;
    };
    const fitPlan = () => {
      const f = floors.find(x => x.id === floorId), viewport = $('#planViewport', app);
      const wrap = $('#pwrap', app), st = $('#pstage', app);
      if (!f || !viewport || !wrap || !st) return;
      const style = getComputedStyle(wrap);
      const paddingX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const paddingY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const zoom = planZoom ?? Math.max(.3, Math.min(1, (viewport.clientWidth - paddingX) / f.width));
      st.style.transform = `scale(${zoom})`; st.style.width = f.width + 'px'; st.style.height = f.height + 'px';
      wrap.style.width = Math.ceil(f.width * zoom + paddingX) + 'px';
      wrap.style.height = Math.ceil(f.height * zoom + paddingY) + 'px';
      viewport.closest('.fp-livewrap').style.width = Math.ceil(f.width * zoom + paddingX + 2) + 'px';
      viewport.style.height = Math.ceil(f.height * zoom + paddingY) + 'px';
      $('#planZoom', app).value = String(Math.round(zoom * 100));
      $('#planZoomValue', app).value = `${Math.round(zoom * 100)}%`;
    };

    const optionIdsFromSnapshot = (item, dish) => {
      const snapshots = item.options || [];
      const ids = [];
      for (const saved of snapshots) {
        const group = dish.options.find(g => g.name === saved.group);
        const choice = group?.choices.find(c => c.name === saved.name);
        if (!choice) return null;
        ids.push(choice.id);
      }
      return ids;
    };
    const newLine = (dishId, values = {}) => ({
      key: ++lineSeq,
      dishId: dishId == null ? '' : String(dishId),
      dishName: values.dishName || '',
      itemId: values.itemId || null,
      qty: values.qty || 1,
      note: values.note || '',
      opts: values.opts || [],
      unitPrice: values.unitPrice ?? null,
      frozenOptions: values.frozenOptions || false,
      savedOptions: values.savedOptions || []
    });
    const editorTotal = () => editorLines.reduce((sum, line) => {
      const dish = dishes.find(d => String(d.id) === line.dishId);
      const price = line.itemId ? +line.unitPrice : dish
        ? +dish.price + line.opts.reduce((n, id) => {
          for (const group of dish.options || []) {
            const choice = group.choices.find(c => c.id === id);
            if (choice) return n + +choice.price;
          }
          return n;
        }, 0)
        : 0;
      return sum + price * (+line.qty || 0);
    }, 0);
    const drawEditorLines = () => {
      const list = $('#manualLines', dialog);
      if (!list) return;
      list.innerHTML = editorLines.map(line => {
        const dish = dishes.find(d => String(d.id) === line.dishId);
        const options = dish && !line.frozenOptions ? (dish.options || []).map(group => {
          const rule = group.min ? `Obligatorio · elegí ${group.min}${group.max > group.min ? ` a ${group.max}` : ''}` : `Opcional · hasta ${group.max}`;
          if (group.max === 1) return `
            <label class="field">${esc(group.name)} <small>${esc(rule)}</small>
              <select data-line="${line.key}" data-option-select="${esc(group.id)}" ${group.min ? 'required' : ''}>
                <option value="">Elegir…</option>
                ${group.choices.map(choice => `<option value="${esc(choice.id)}" ${line.opts.includes(choice.id) ? 'selected' : ''}>${esc(choice.name)}${+choice.price ? ` · + ${money(choice.price)}` : ''}</option>`).join('')}
              </select>
            </label>`;
          const count = group.choices.filter(choice => line.opts.includes(choice.id)).length;
          return `<fieldset class="manual-line__options"><legend>${esc(group.name)} <small>${esc(rule)}</small></legend>
            ${group.choices.map(choice => {
              const checked = line.opts.includes(choice.id);
              const disabled = !checked && count >= group.max;
              return `<label><input type="checkbox" data-line="${line.key}" data-option-check="${esc(group.id)}" value="${esc(choice.id)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
                ${esc(choice.name)}${+choice.price ? ` · + ${money(choice.price)}` : ''}</label>`;
            }).join('')}
          </fieldset>`;
        }).join('') : '';
        const itemOptions = line.frozenOptions && line.savedOptions.length
          ? `<p class="manual-line__saved">Opciones guardadas: ${line.savedOptions.map(o => `${esc(o.group)}: ${esc(o.name)}`).join(' · ')}</p>` : '';
        const noteField = dish?.allow_note !== false || (line.itemId && line.note)
          ? `<label class="field">Observación del plato<input maxlength="140" data-line="${line.key}" data-line-note value="${esc(line.note)}"></label>` : '';
        const dishSelect = line.itemId && (!line.dishId || !dish)
          ? `<select data-line="${line.key}" data-dish disabled><option value="">${esc(line.dishName || 'Plato fuera de carta')} · se conserva</option></select>`
          : `<select data-line="${line.key}" data-dish required>
              <option value="">Elegir plato…</option>
              ${dishes.filter(d => d.available || String(d.id) === line.dishId).map(d => `<option value="${d.id}" ${String(d.id) === line.dishId ? 'selected' : ''} ${!d.available ? 'disabled' : ''}>${esc(d.name)}${!d.available ? ' · no disponible' : ''}</option>`).join('')}
            </select>`;
        return `<section class="manual-line" data-line-box="${line.key}">
          <div class="manual-line__head"><strong>Plato ${editorLines.indexOf(line) + 1}</strong>
            <button type="button" class="btn btn--danger btn--sm" data-remove-line="${line.key}">Quitar</button>
          </div>
          <div class="manual-line__grid">
            <label class="field">Plato ${dishSelect}</label>
            <label class="field">Cantidad<input type="number" min="1" max="20" required data-line="${line.key}" data-qty value="${esc(line.qty)}"></label>
          </div>
          ${itemOptions}${options}
          ${noteField}
        </section>`;
      }).join('');
      $('#manualTotal', dialog).textContent = money(editorTotal());
    };
    const openEditor = (order = null, tableId = null) => {
      if (!hasPermission('mesas.manage')) return;
      if (ctx.viewAs) return toast('En modo «Ver como» no se guardan cambios.', true);
      if (!tables.length) return toast('Primero necesitás una mesa activa para cargar el pedido.', true);
      editorOrder = order;
      editorLines = order ? (order.order_items || []).map(item => {
        const dish = dishes.find(d => String(d.id) === String(item.dish_id));
        const mapped = dish ? optionIdsFromSnapshot(item, dish) : null;
        return newLine(item.dish_id, {
          itemId: item.id,
          dishName: item.name,
          qty: item.qty,
          note: item.note || '',
          opts: mapped || [],
          unitPrice: item.unit_price,
          frozenOptions: !dish || !dish.available || mapped === null,
          savedOptions: item.options || []
        });
      }) : [newLine(dishes.find(d => d.available)?.id)];
      const selectedTable = tableId || order?.table_id || tables[0].id;
      dialog.innerHTML = `
        <form class="dlg__box" id="manualOrderForm">
          <header class="dlg__head"><div><p class="dlg__eyebrow">${order ? `Pedido #${order.id}` : 'Carga manual'}</p>
            <h2>${order ? 'Editar pedido' : 'Nuevo pedido'}</h2></div>
            <button type="button" class="opt__x" data-close aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body manual-order">
            <label class="field">Mesa
              <select name="table_id" required>${tables.map(t => `<option value="${t.id}" ${String(t.id) === String(selectedTable) ? 'selected' : ''}>Mesa ${t.number}${t.label ? ` · ${esc(t.label)}` : ''}</option>`).join('')}</select>
            </label>
            <div class="manual-order__items"><div class="manual-order__title"><h3>Platos</h3>
              <button type="button" class="btn btn--line btn--sm" data-add-line>+ Agregar plato</button></div>
              <div id="manualLines"></div>
            </div>
            <label class="field">Nota general para cocina<textarea name="note" maxlength="300" rows="2" placeholder="Aclaraciones para todo el pedido…">${esc(order?.note || '')}</textarea></label>
          </div>
          <footer class="dlg__foot"><span class="manual-order__total">Total estimado <strong id="manualTotal"></strong></span>
            <button type="button" class="btn btn--line" data-close>Cancelar</button>
            <button class="btn" type="submit">${order ? 'Guardar cambios' : 'Crear pedido'}</button>
          </footer>
        </form>`;
      drawEditorLines();
      if (!dialog.open) dialog.showModal();
      const form = $('#manualOrderForm', dialog);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!editorLines.length) return toast('Agregá al menos un plato.', true);
        for (const line of editorLines) {
          const dish = dishes.find(d => String(d.id) === line.dishId);
          if (!line.itemId && (!dish || !dish.available)) return toast('Elegí un plato disponible para cada línea.', true);
          if (!line.itemId && dish) {
            const missing = (dish.options || []).find(g => g.choices.filter(c => line.opts.includes(c.id)).length < g.min
              || g.choices.filter(c => line.opts.includes(c.id)).length > g.max);
            if (missing) return toast(`Revisá las opciones de <strong>${esc(dish.name)}</strong> · ${esc(missing.name)}.`, true);
          }
        }
        const save = $('button[type="submit"]', form);
        save.disabled = true;
        let error;
        try {
          ({ error } = await sb.rpc('admin_save_order', {
            p_restaurant_id: ctx.rid,
            p_order_id: editorOrder?.id ?? null,
            p_table_id: +form.elements.table_id.value,
            p_items: editorLines.map(line => ({
              item_id: line.itemId,
              dish_id: line.dishId ? +line.dishId : null,
              qty: +line.qty,
              opts: line.itemId ? null : line.opts,
              note: line.note.trim()
            })),
            p_note: form.elements.note.value.trim()
          }));
        } catch (err) {
          toast(esc(err.message || 'No se pudo conectar para guardar el pedido.'), true);
          save.disabled = false;
          return;
        }
        if (error) {
          toast(esc(error.message || 'No se pudo guardar el pedido.'), true);
          save.disabled = false;
          return;
        }
        dialog.close();
        toast(editorOrder ? 'Pedido actualizado.' : 'Pedido creado.');
        await load();
      });
    };
    dialog.addEventListener('click', e => {
      if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
      const add = e.target.closest('[data-add-line]');
      if (add) {
        if (editorLines.length >= 40) return toast('Cada pedido admite hasta 40 platos.', true);
        const dish = dishes.find(d => d.available);
        if (!dish) return toast('No hay platos disponibles en la carta.', true);
        editorLines.push(newLine(dish.id));
        drawEditorLines();
      }
      const remove = e.target.closest('[data-remove-line]');
      if (remove) {
        editorLines = editorLines.filter(line => line.key !== +remove.dataset.removeLine);
        drawEditorLines();
      }
    });
    dialog.addEventListener('change', e => {
      const target = e.target;
      const line = editorLines.find(item => item.key === +target.dataset.line);
      if (!line) return;
      if (target.matches('[data-dish]')) {
        line.dishId = target.value;
        line.itemId = null;
        line.unitPrice = null;
        line.note = '';
        line.opts = [];
        line.frozenOptions = false;
        line.savedOptions = [];
        drawEditorLines();
      } else if (target.matches('[data-option-select]')) {
        const dish = dishes.find(d => String(d.id) === line.dishId);
        const group = dish?.options.find(g => g.id === target.dataset.optionSelect);
        if (!group) return;
        line.opts = line.opts.filter(id => !group.choices.some(c => c.id === id));
        if (target.value) line.opts.push(target.value);
        line.itemId = null;
        line.frozenOptions = false;
        drawEditorLines();
      } else if (target.matches('[data-option-check]')) {
        const dish = dishes.find(d => String(d.id) === line.dishId);
        const group = dish?.options.find(g => g.id === target.dataset.optionCheck);
        if (!group) return;
        if (target.checked) line.opts.push(target.value);
        else line.opts = line.opts.filter(id => id !== target.value);
        line.itemId = null;
        line.frozenOptions = false;
        drawEditorLines();
      }
    });
    dialog.addEventListener('input', e => {
      const target = e.target, line = editorLines.find(item => item.key === +target.dataset.line);
      if (!line) return;
      if (target.matches('[data-qty]')) line.qty = target.value;
      if (target.matches('[data-line-note]')) line.note = target.value;
      $('#manualTotal', dialog).textContent = money(editorTotal());
    });
    $('#newOrder')?.addEventListener('click', () => openEditor());
    onLeave(() => dialog.remove());
    addEventListener('resize', debounce(() => view === 'plan' && fitPlan(), 150), { signal });

    let activePointerDrag = null, transferInProgress = false;
    const transferOrder = async (orderId, target) => {
      if (transferInProgress) return;
      if (ctx.viewAs) return toast('En modo «Ver como» no se guardan cambios.', true);
      const order = orders.find(item => String(item.id) === orderId);
      const destinationId = target.dataset.t || target.dataset.id;
      const destination = tables.find(table => String(table.id) === destinationId);
      if (!order || !destination) return toast('No se pudo identificar el pedido o la mesa.', true);
      if (String(order.table_id) === String(destination.id)) return;
      const source = tables.find(table => String(table.id) === String(order.table_id));
      if (!(await confirmDialog(`¿Trasladar el pedido #${order.id} de la Mesa ${source?.number ?? '?'} a la Mesa ${destination.number}?`, { title: 'Trasladar pedido', confirmLabel: 'Trasladar', cancelLabel: 'Cancelar' }))) return;
      transferInProgress = true;
      try {
        const { error } = await sb.rpc('admin_transfer_order', {
          p_restaurant_id: ctx.rid,
          p_order_id: order.id,
          p_table_id: destination.id
        });
        if (error) return toast('No se pudo trasladar el pedido.', true);
        toast(`Pedido #${order.id} trasladado a la Mesa ${destination.number}.`);
        await load();
      } catch (error) {
        toast(esc(error.message || 'No se pudo trasladar el pedido.'), true);
      } finally {
        transferInProgress = false;
      }
    };
    app.addEventListener('pointerdown', e => {
      const handle = e.target.closest('.order__drag');
      if (!handle || !hasPermission('mesas.manage') || e.button !== 0) return;
      const order = handle.closest('.order[data-order-id]');
      if (!order) return;
      e.preventDefault();
      activePointerDrag = {
        pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
        x: e.clientX, y: e.clientY, order, started: false, ghost: null, target: null
      };
    });
    addEventListener('pointermove', e => {
      const drag = activePointerDrag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.x = e.clientX; drag.y = e.clientY;
      if (!drag.started && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 8) return;
      if (!drag.started) {
        drag.started = true;
        drag.order.classList.add('is-dragging');
        drag.ghost = drag.order.cloneNode(true);
        drag.ghost.classList.remove('is-dragging');
        drag.ghost.classList.add('order-drag-ghost');
        drag.ghost.setAttribute('aria-hidden', 'true');
        document.body.append(drag.ghost);
      }
      e.preventDefault();
      if (drag.ghost) {
        drag.ghost.style.left = `${Math.max(8, Math.min(drag.x + 14, innerWidth - 290))}px`;
        drag.ghost.style.top = `${Math.max(8, Math.min(drag.y + 14, innerHeight - 130))}px`;
      }
      const underPointer = document.elementFromPoint(drag.x, drag.y);
      const target = underPointer?.closest('.tcard[data-t],.fp-live .fp-table') || null;
      if (target !== drag.target) {
        drag.target?.classList.remove('is-drop');
        drag.target = target;
        drag.target?.classList.add('is-drop');
      }
    }, { signal });
    const finishPointerDrag = (e, cancelled = false) => {
      const drag = activePointerDrag;
      if (!drag || (e && e.pointerId !== drag.pointerId)) return;
      activePointerDrag = null;
      drag.ghost?.remove();
      drag.order.classList.remove('is-dragging');
      drag.target?.classList.remove('is-drop');
      if (!drag.started || cancelled) return;
      suppressPlanClick = true;
      setTimeout(() => { suppressPlanClick = false; }, 250);
      const underPointer = document.elementFromPoint(drag.x, drag.y);
      const target = underPointer?.closest('.tcard[data-t],.fp-live .fp-table');
      if (target) transferOrder(drag.order.dataset.orderId, target);
    };
    addEventListener('pointerup', finishPointerDrag, { signal });
    addEventListener('pointercancel', e => finishPointerDrag(e, true), { signal });

    app.addEventListener('click', e => {
      const toggleTable = e.target.closest('[data-toggle-table]');
      if (toggleTable) {
        const id = String(toggleTable.dataset.toggleTable);
        if (expandedTables.has(id)) expandedTables.delete(id);
        else expandedTables.add(id);
        draw();
        return;
      }
      if (suppressPlanClick && e.target.closest('.fp-live .fp-table')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.target.closest('[data-plan-fit]')) { planZoom = null; fitPlan(); return; }
      const pf = e.target.closest('[data-pf]');
      if (pf) { floorId = +pf.dataset.pf; planZoom = null; draw(); return; }
      const t = e.target.closest('.fp-live .fp-table'); if (!t) return;
      if (filter !== 'all') { filter = 'all'; syncFilter(); draw(); }
      const card = app.querySelector(`.tcard[data-t="${t.dataset.id}"]`);
      if (card) {
        if (ticketTemplate === 'minimal') {
          expandedTables.add(String(t.dataset.id));
          const toggle = card.querySelector('[data-toggle-table]');
          const content = card.querySelector('.tcard-minimal__content');
          if (toggle && content) { toggle.setAttribute('aria-expanded', 'true'); content.hidden = false; }
        }
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.remove('is-flash'); void card.offsetWidth; card.classList.add('is-flash');
      }
    });
    app.addEventListener('input', e => {
      if (e.target.id !== 'planZoom') return;
      planZoom = Number(e.target.value) / 100;
      fitPlan();
    });
    app.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.pointerType !== 'mouse') return;
      const viewport = e.target.closest('#planViewport');
      if (!viewport || e.target.closest('.fp-table,button,input,select,a')) return;
      planPan = { viewport, pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false };
    });
    addEventListener('pointermove', e => {
      if (!planPan || e.pointerId !== planPan.pointerId) return;
      const dx = e.clientX - planPan.x, dy = e.clientY - planPan.y;
      if (!planPan.moved && Math.hypot(dx, dy) > 4) {
        planPan.moved = true;
        planPan.viewport.classList.add('is-panning');
      }
      if (planPan.moved) {
        planPan.viewport.scrollLeft = planPan.left - dx;
        planPan.viewport.scrollTop = planPan.top - dy;
        e.preventDefault();
      }
    }, { signal });
    const stopPlanPan = e => {
      if (!planPan || (e && e.pointerId !== planPan.pointerId)) return;
      planPan.viewport.classList.remove('is-panning');
      if (planPan.moved) {
        suppressPlanClick = true;
        setTimeout(() => { suppressPlanClick = false; }, 0);
      }
      planPan = null;
    };
    addEventListener('pointerup', stopPlanPan, { signal });
    addEventListener('pointercancel', stopPlanPan, { signal });
    $('#view').addEventListener('click', e => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      view = b.dataset.v; try { localStorage.setItem('adm-mesas-view', view); } catch (err) {}
      syncView(); draw();
    });

    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'edit') {
        const order = orders.find(item => String(item.id) === b.dataset.id);
        if (!order) return toast('No se encontró el pedido para editar.', true);
        openEditor(order);
        return;
      }
      if (act === 'new-order') {
        openEditor(null, b.dataset.t);
        return;
      }
      b.disabled = true;
      let error;
      if (act === 'status') ({ error } = await sb.from('orders').update({ status: b.dataset.s }).eq('id', b.dataset.id));
      if (act === 'cancel') {
        if (!(await confirmDialog(`¿Anular el pedido #${b.dataset.id}?`, { title: 'Anular pedido', confirmLabel: 'Anular', cancelLabel: 'Cancelar' }))) { b.disabled = false; return; }
        ({ error } = await sb.from('orders').update({ status: 'cancelado' }).eq('id', b.dataset.id));
      }
      if (act === 'seen') ({ error } = await sb.from('dining_tables').update({ bill_requested_at: null }).eq('id', b.dataset.t));
      if (act === 'close') {
        const t = tables.find(x => x.id == b.dataset.t);
        if (!(await confirmDialog(`¿Cerrar la Mesa ${t.number}? Todos sus pedidos quedan como cobrados.`, { title: 'Cerrar mesa', confirmLabel: 'Cerrar y cobrar', cancelLabel: 'Cancelar' }))) { b.disabled = false; return; }
        ({ error } = await sb.from('orders').update({ status: 'pagado' }).eq('table_id', t.id).in('status', ['nuevo', 'preparando', 'listo', 'servido']));
        if (!error) ({ error } = await sb.from('dining_tables').update({ bill_requested_at: null }).eq('id', t.id));
        if (!error) toast(`Mesa ${t.number} cerrada.`);
      }
      if (error) { toast('No se pudo guardar el cambio.', true); b.disabled = false; return; }
      load();
    });

    $('#filter').addEventListener('click', e => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      filter = b.dataset.f; syncFilter(); draw();
    });
    $('#sort').addEventListener('change', e => { sort = e.target.value; draw(); });
    const ticketTemplateSelect = $('#ticketTemplate');
    if (ticketTemplateSelect) {
      ticketTemplateSelect.value = ticketTemplate;
      ticketTemplateSelect.addEventListener('change', e => {
        ticketTemplate = e.target.value;
        try { localStorage.setItem('adm-mesas-template', ticketTemplate); } catch (err) {}
        draw();
      });
    }

    const soundBtn = $('#sound');
    soundBtn.onclick = async () => {
      chime(); // desbloquea el audio en el navegador
      if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
      soundBtn.textContent = '🔔 Avisos activos'; soundBtn.disabled = true;
    };

    await load();
    const reload = debounce(load, 400);
    const ch = sb.channel('mesas')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${ctx.rid}` }, async ({ new: o }) => {
        const t = tables.find(x => x.id === o.table_id);
        flash.add(o.table_id); setTimeout(() => flash.delete(o.table_id), 4000);
        chime(); toast(`Nuevo pedido · <strong>Mesa ${t ? t.number : '?'}</strong>`);
        notify('Nuevo pedido', `Mesa ${t ? t.number : ''}`);
        setTimeout(load, 700); // espera a que se graben los platos del pedido
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${ctx.rid}` }, reload)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'dining_tables', filter: `restaurant_id=eq.${ctx.rid}` }, ({ new: t }) => {
        const prev = tables.find(x => x.id === t.id);
        if (t.bill_requested_at && prev && !prev.bill_requested_at) {
          prev.bill_requested_at = t.bill_requested_at;
          chime(); toast(`<strong>Mesa ${t.number}</strong> pide la cuenta`); notify('Piden la cuenta', `Mesa ${t.number}`);
        }
        reload();
      })
      .subscribe();
    const tick = setInterval(draw, 60000); // refresca los "hace X min"
    onLeave(() => { sb.removeChannel(ch); clearInterval(tick); });
  }
});
