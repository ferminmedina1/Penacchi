import { boot, ctx, sb, hasPermission, $, $$, esc, isoDay, dateLong, toast, chime, debounce, downloadCSV, confirmDialog, dbErrorMessage } from '../assets/admin.js';
import { floorHTML } from '../assets/floor.js';

const STATUS = { pendiente: 'Pendiente', confirmada: 'Confirmada', asistio: 'Asistió', cancelada: 'Cancelada' };

boot({
  page: 'reservas',
  title: 'Reservas',
  subtitle: 'Las solicitudes de la web entran como pendientes. Confirmalas por teléfono o WhatsApp.',
  actions: () => `<div class="tabs" id="range">
      <button aria-pressed="true" data-r="next">Próximas</button>
      <button aria-pressed="false" data-r="today">Hoy</button>
      <button aria-pressed="false" data-r="pending">Pendientes</button>
      <button aria-pressed="false" data-r="past">Pasadas</button>
    </div>
    ${hasPermission('reservas.view') ? '<button class="btn btn--line btn--sm" id="csv" type="button">Exportar CSV</button>' : ''}
    ${hasPermission('reservas.manage') ? '<button class="btn btn--sm" id="add" type="button">+ Nueva reserva</button>' : ''}`,
  async render(app, { signal, onLeave }) {
    const manage = hasPermission('reservas.manage');
    let range = 'next', rows = [], tables = [], floors = [], objects = [], employees = [];
    let searchQuery = '', editingId = null, timeZone = 'America/Argentina/Buenos_Aires';
    const restaurantParts = d => Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone, year:'numeric', month:'2-digit', day:'2-digit'
      }).formatToParts(d).filter(x => x.type !== 'literal').map(x => [x.type, x.value])
    );
    const restaurantToday = () => {
      const p = restaurantParts(new Date());
      return `${p.year}-${p.month}-${p.day}`;
    };
    const selected = new Set();
    let layoutLoaded = false, activeFloorId = null, activeTrigger = null, closeTimer = 0;
    app.innerHTML = `
      <form class="card" id="newRes" hidden style="margin-bottom:1.2rem">
        <h2 id="reservationFormTitle">Nueva reserva</h2>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">
          <label class="field">Nombre<input name="name" required minlength="2"></label>
          <label class="field">Teléfono<input name="phone" required minlength="6"></label>
          <label class="field">Correo<input name="email" type="email"></label>
          <label class="field">Fecha<input name="date" type="date" required value="${restaurantToday()}"></label>
          <label class="field">Hora<input name="time" type="time" required value="21:00"></label>
          <label class="field">Personas<input name="people" type="number" min="1" max="30" value="2" required></label>
          <label class="field">Nota<input name="note"></label>
        </div>
        <div style="margin-top:1rem;display:flex;gap:.5rem"><button class="btn" type="submit">Guardar</button><button class="btn btn--line" type="button" id="cancelNew">Cancelar</button></div>
      </form>
      <div class="bulk-actions" id="bulk" hidden></div>
      <label class="field reservation-search"><span>Buscar reserva</span><input class="input" id="reservationSearch" type="search" placeholder="Nombre, teléfono o correo"></label>
      <div id="list"></div>`;

    const preview = document.createElement('div');
    preview.className = 'res-floor-preview';
    preview.id = 'resFloorPreview';
    preview.setAttribute('role', 'region');
    preview.setAttribute('aria-label', 'Vista previa de mesas y pisos');
    preview.hidden = true;
    document.body.append(preview);

    const closePreview = () => {
      clearTimeout(closeTimer);
      if (activeTrigger?.isConnected) activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger = null;
      preview.hidden = true;
    };

    const normalizeWhatsApp = phone => {
      let digits = String(phone || '').replace(/\D/g, '');
      if (digits.startsWith('549')) return digits;
      if (digits.startsWith('54')) return `549${digits.slice(2)}`;
      if (digits.startsWith('15')) digits = digits.slice(2);
      if (digits.startsWith('0')) digits = digits.replace(/^0+/, '');
      return `549${digits}`;
    };

    const positionPreview = () => {
      if (preview.hidden || !activeTrigger?.isConnected) return;
      const rect = activeTrigger.getBoundingClientRect();
      const width = preview.offsetWidth, height = preview.offsetHeight;
      const left = Math.max(12, Math.min(rect.left, innerWidth - width - 12));
      let top = rect.bottom + 8;
      if (top + height > innerHeight - 12) top = Math.max(12, rect.top - height - 8);
      preview.style.left = `${left}px`;
      preview.style.top = `${top}px`;
    };

    const fitPreview = () => {
      const floor = floors.find(f => String(f.id) === String(activeFloorId));
      const viewport = preview.querySelector('.res-floor-preview__viewport');
      const stage = preview.querySelector('.res-floor-preview__stage');
      const stageWrap = preview.querySelector('.res-floor-preview__stagewrap');
      if (!floor || !viewport || !stage || !stageWrap) return;
      const scale = Math.min((viewport.clientWidth - 32) / floor.width, (viewport.clientHeight - 32) / floor.height);
      stage.style.width = `${floor.width}px`;
      stage.style.height = `${floor.height}px`;
      stage.style.transform = `scale(${scale})`;
      stageWrap.style.width = `${floor.width * scale}px`;
      stageWrap.style.height = `${floor.height * scale}px`;
    };

    const renderPreview = () => {
      if (!floors.length) {
        preview.innerHTML = '<p class="res-floor-preview__empty">Todavía no hay pisos configurados.</p>';
        return;
      }
      const floor = floors.find(f => String(f.id) === String(activeFloorId)) || floors[0];
      activeFloorId = floor.id;
      preview.innerHTML = `
        <div class="res-floor-preview__head">
          <strong>Plano del salón</strong>
          ${floors.length > 1 ? `<div class="res-floor-preview__floors">${floors.map(f => `<button type="button" data-preview-floor="${esc(f.id)}" aria-pressed="${String(f.id) === String(floor.id)}">${esc(f.name)}</button>`).join('')}</div>` : `<span>${esc(floor.name)}</span>`}
        </div>
        <div class="res-floor-preview__viewport">
          <div class="res-floor-preview__stagewrap">
            <div class="fp-stage res-floor-preview__stage">${floorHTML(floor, { tables, objects, employees })}</div>
          </div>
        </div>`;
      fitPreview();
    };

    const openPreview = trigger => {
      clearTimeout(closeTimer);
      if (activeTrigger?.isConnected) activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger = trigger;
      activeTrigger.setAttribute('aria-expanded', 'true');
      preview.hidden = false;
      renderPreview();
      positionPreview();
      fitPreview();
    };

    const scheduleClose = () => {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!preview.matches(':hover') && !activeTrigger?.matches(':hover')) closePreview();
      }, 180);
    };

    app.addEventListener('pointerover', e => {
      const trigger = e.target.closest('.res-floor-trigger');
      if (trigger && !trigger.contains(e.relatedTarget)) openPreview(trigger);
    });
    app.addEventListener('pointerout', e => {
      const trigger = e.target.closest('.res-floor-trigger');
      if (trigger && !trigger.contains(e.relatedTarget)) scheduleClose();
    });
    app.addEventListener('focusin', e => {
      const trigger = e.target.closest('.res-floor-trigger');
      if (trigger) openPreview(trigger);
    });
    app.addEventListener('focusout', e => {
      if (e.target.closest('.res-floor-trigger') && !e.target.closest('.res-floor-trigger').contains(e.relatedTarget)) scheduleClose();
    });
    app.addEventListener('click', e => {
      const trigger = e.target.closest('.res-floor-trigger');
      if (trigger) openPreview(trigger);
    });
    preview.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    preview.addEventListener('pointerleave', scheduleClose);
    preview.addEventListener('click', e => {
      const button = e.target.closest('[data-preview-floor]');
      if (!button) return;
      activeFloorId = button.dataset.previewFloor;
      renderPreview();
      positionPreview();
    });
    document.addEventListener('click', e => {
      if (!preview.hidden && !preview.contains(e.target) && !activeTrigger?.contains(e.target)) closePreview();
    }, { signal });
    addEventListener('resize', debounce(positionPreview, 100), { signal });
    addEventListener('scroll', debounce(positionPreview, 100), { capture: true, signal });
    onLeave(() => { closePreview(); preview.remove(); });

    const load = async () => {
      const { data: restaurant } = await sb.from('restaurants').select('timezone').eq('id', ctx.rid).maybeSingle();
      if (restaurant?.timezone) timeZone = restaurant.timezone;
      let q = sb.from('reservations').select('*').eq('restaurant_id', ctx.rid);
      const today = restaurantToday();
      if (range === 'next') q = q.gte('date', today).neq('status', 'cancelada').order('date').order('time');
      if (range === 'today') q = q.eq('date', today).order('time');
      if (range === 'pending') q = q.eq('status', 'pendiente').gte('date', today).order('date').order('time');
      if (range === 'past') q = q.lt('date', today).order('date', { ascending: false }).order('time').limit(300);
      const [reservations, layout] = await Promise.all([
        q,
        layoutLoaded ? null : Promise.all([
          sb.from('dining_tables').select('*').eq('restaurant_id', ctx.rid).eq('active', true).order('number'),
          sb.from('floors').select('*').eq('restaurant_id', ctx.rid).order('sort').order('id'),
          sb.from('floor_objects').select('*').eq('restaurant_id', ctx.rid),
          sb.from('employees').select('*').eq('restaurant_id', ctx.rid).eq('active', true)
        ])
      ]);
      const { data, error } = reservations;
      if (error) return toast('No se pudieron cargar las reservas.', true);
      rows = data;
      const currentIds = new Set(rows.map(r => String(r.id)));
      selected.forEach(id => { if (!currentIds.has(id)) selected.delete(id); });
      if (layout) {
        const [tableResult, floorResult, objectResult, employeeResult] = layout;
        if (tableResult.error || floorResult.error || objectResult.error || employeeResult.error) {
          toast('No se pudo cargar la vista previa del salón.', true);
          layoutLoaded = true;
        } else {
          tables = tableResult.data || [];
          floors = floorResult.data || [];
          objects = objectResult.data || [];
          employees = employeeResult.data || [];
          activeFloorId = floors[0]?.id ?? null;
          layoutLoaded = true;
        }
      }
      draw();
    };

    const draw = () => {
      if (!preview.hidden) closePreview();
      syncBulk();
      const visibleRows = rows.filter(r => {
        if (!searchQuery) return true;
        return [r.name, r.phone, r.email].some(v => String(v || '').toLowerCase().includes(searchQuery));
      });
      if (!visibleRows.length) {
        $('#list').innerHTML = `<p class="empty">${searchQuery ? 'Ninguna reserva coincide con la búsqueda.' : 'No hay reservas en esta vista.'}</p>`;
        return;
      }
      if (innerWidth < 760) {
        $('#list').innerHTML = `<div class="reservation-mobile">${visibleRows.map(r => `
          <article class="reservation-card">
            <header><strong>${esc(r.name)}</strong><span>${esc(r.time.slice(0,5))}</span></header>
            <p>${esc(r.date)} · ${r.people} personas</p>
            <p><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}</p>
            ${manage ? `<label class="field">Mesa<select class="input" data-id="${r.id}" data-f="table_id"><option value="">—</option>${tables.map(t => `<option value="${t.id}" ${t.id === r.table_id ? 'selected' : ''}>Mesa ${t.number}</option>`).join('')}</select></label>
            <label class="field">Estado<select class="input" data-id="${r.id}" data-f="status">${Object.entries(STATUS).map(([k,v]) => `<option value="${k}" ${k===r.status?'selected':''}>${v}</option>`).join('')}</select></label>
            <button class="btn btn--line btn--sm" type="button" data-edit="${r.id}">Editar</button>` : `<p>${STATUS[r.status]}</p>`}
          </article>`).join('')}</div>`;
        return;
      }
      const byDay = {};
      visibleRows.forEach(r => (byDay[r.date] ||= []).push(r));
      $('#list').innerHTML = Object.entries(byDay).map(([d, list]) => `
        <section class="card" style="margin-bottom:1rem">
          <h2>${dateLong(d).replace(/\bde\b/g, 'de')} <small class="muted" style="font-family:var(--sans);font-size:.75rem">· ${list.filter(r => r.status !== 'cancelada').reduce((t, r) => t + r.people, 0)} personas</small></h2>
          <div class="scroll-x reservation-scroll"><table class="table reservation-table">
            <thead><tr>${manage ? '<th></th>' : ''}<th>Hora</th><th>Nombre</th><th class="num">Pers.</th><th>Contacto</th><th>Nota</th><th><button class="res-floor-trigger" type="button" aria-controls="resFloorPreview" aria-expanded="false">Mesa <span aria-hidden="true">⌄</span></button></th><th>Estado</th>${manage ? '<th></th>' : ''}</tr></thead>
            <tbody>${list.map(r => {
              const wa = normalizeWhatsApp(r.phone);
              return `<tr>
                ${manage ? `<td><input type="checkbox" data-select value="${r.id}" aria-label="Seleccionar reserva de ${esc(r.name)}" ${selected.has(String(r.id)) ? 'checked' : ''}></td>` : ''}
                <td><strong>${esc(r.time.slice(0, 5))}</strong></td>
                <td>${esc(r.name)}</td>
                <td class="num">${r.people}</td>
                <td><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a> · <a href="https://wa.me/${wa}" target="_blank" rel="noopener">WhatsApp</a>${r.email ? `<br><a class="muted" href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}</td>
                <td class="muted">${esc(r.note || '')}</td>
                <td>${manage ? `<select class="input" data-id="${r.id}" data-f="table_id"><option value="">—</option>${tables.map(t => `<option value="${t.id}" ${t.id === r.table_id ? 'selected' : ''}>Mesa ${t.number}</option>`).join('')}</select>` : r.table_id ? `Mesa ${tables.find(t => t.id === r.table_id)?.number || ''}` : '—'}</td>
                <td>${manage ? `<select class="input" data-id="${r.id}" data-f="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select>` : STATUS[r.status]}</td>
                ${manage ? `<td><button class="btn btn--line btn--sm" type="button" data-edit="${r.id}">Editar</button></td>` : ''}
              </tr>`;
            }).join('')}</tbody>
          </table></div>
        </section>`).join('');
    };

    const syncBulk = () => {
      const bulk = $('#bulk');
      const count = selected.size;
      bulk.hidden = !manage || !rows.length;
      bulk.innerHTML = manage && rows.length ? `
        <label><input type="checkbox" data-select-all aria-label="Seleccionar todas las reservas de esta vista"> Seleccionar todas</label>
        <span>${count} seleccionadas</span>
        <label class="bulk-actions__status">Cambiar estado
          <select class="input" id="bulkStatus">${Object.entries(STATUS).map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select>
        </label>
        <button class="btn btn--sm" type="button" data-bulk-status ${count ? '' : 'disabled'}>Aplicar</button>` : '';
      const all = rows.length > 0 && rows.every(r => selected.has(String(r.id)));
      const allInput = bulk.querySelector('[data-select-all]');
      if (allInput) {
        allInput.checked = all;
        allInput.indeterminate = !all && rows.some(r => selected.has(String(r.id)));
      }
      $('#list').querySelectorAll('[data-select]').forEach(x => { x.checked = selected.has(x.value); });
    };

    $('#bulk').addEventListener('change', e => {
      if (!e.target.matches('[data-select-all]')) return;
      rows.forEach(r => e.target.checked ? selected.add(String(r.id)) : selected.delete(String(r.id)));
      syncBulk();
    });
    $('#bulk').addEventListener('click', async e => {
      if (!e.target.closest('[data-bulk-status]')) return;
      const ids = [...selected];
      if (!ids.length) return;
      const status = $('#bulkStatus').value;
      if (status === 'cancelada' && !(await confirmDialog(`¿Cancelar ${ids.length} reservas seleccionadas?`, { title: 'Cancelar reservas', confirmLabel: 'Cancelar', cancelLabel: 'Volver' }))) return;
      const { data, error } = await sb.from('reservations').update({ status }).eq('restaurant_id', ctx.rid).in('id', ids).select('id');
      if (error) return toast('No se pudo actualizar el estado de las reservas seleccionadas.', true);
      if ((data || []).length !== ids.length) {
        selected.clear();
        toast(`Se actualizó el estado de ${data?.length || 0} de ${ids.length} reservas.`, true);
        load();
        return;
      }
      selected.clear();
      toast(`${ids.length} reservas actualizadas a ${STATUS[status].toLowerCase()}.`);
      load();
    });

    $('#list').addEventListener('focusin', e => {
      const s = e.target.closest('select[data-id]');
      if (s) s.dataset.previous = s.value;
    });
    $('#list').addEventListener('change', async e => {
      const checkbox = e.target.closest('[data-select]');
      if (checkbox) {
        if (checkbox.checked) selected.add(checkbox.value);
        else selected.delete(checkbox.value);
        syncBulk();
        return;
      }
      const s = e.target.closest('select[data-id]'); if (!s) return;
      const previous = s.dataset.previous || '';
      if (s.dataset.f === 'table_id' && s.value) {
        const reservation = rows.find(r => String(r.id) === s.dataset.id);
        const minutes = time => { const [h,m] = String(time || '00:00').split(':').map(Number); return h*60+m; };
        const conflict = rows.find(r => r.id !== reservation?.id && r.date === reservation?.date && r.table_id === Number(s.value)
          && Math.abs(minutes(r.time) - minutes(reservation.time)) <= 120 && r.status !== 'cancelada');
        if (conflict) {
          s.value = previous;
          toast(`La mesa ya está reservada cerca de esa hora para ${esc(conflict.name)}.`, true);
          return;
        }
      }
      const { data, error } = await sb.from('reservations')
        .update({ [s.dataset.f]: s.value || null }).eq('restaurant_id', ctx.rid).eq('id', s.dataset.id).select('id').maybeSingle();
      if (error || !data) {
        s.value = previous;
        toast(dbErrorMessage(error, 'No se pudo guardar; se restauró el valor anterior.'), true);
        return;
      }
      toast('Reserva actualizada.');
    });

    $('#range').addEventListener('click', e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      range = b.dataset.r; selected.clear(); $$('#range button').forEach(x => x.setAttribute('aria-pressed', x === b)); load();
    });

    $('#reservationSearch').addEventListener('input', debounce(e => {
      searchQuery = e.target.value.trim().toLowerCase();
      draw();
    }, 150));

    $('#list').addEventListener('click', e => {
      const button = e.target.closest('[data-edit]');
      if (!button) return;
      const reservation = rows.find(r => String(r.id) === button.dataset.edit);
      if (!reservation) return;
      editingId = reservation.id;
      const form = $('#newRes');
      $('#reservationFormTitle').textContent = 'Editar reserva';
      Object.entries(reservation).forEach(([key, value]) => {
        if (form.elements[key] && value != null) form.elements[key].value = value;
      });
      form.hidden = false;
      form.name.focus();
    });

    const form = $('#newRes');
    $('#add')?.addEventListener('click', () => {
      editingId = null;
      form.reset();
      form.date.value = restaurantToday();
      form.time.value = '21:00';
      form.people.value = '2';
      $('#reservationFormTitle').textContent = 'Nueva reserva';
      form.hidden = false;
      form.name.focus();
    });
    $('#cancelNew').onclick = () => { editingId = null; form.reset(); form.hidden = true; };
    form.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form)); d.people = +d.people;
      d.email = d.email?.trim() || null;
      d.phone = d.phone.trim();
      d.name = d.name.trim();
      if (!editingId) d.status = 'confirmada';
      if (!d.note) delete d.note;
      const query = editingId
        ? sb.from('reservations').update(d).eq('restaurant_id', ctx.rid).eq('id', editingId).select('id').maybeSingle()
        : sb.from('reservations').insert({ ...d, restaurant_id: ctx.rid, source: 'admin' }).select('id').maybeSingle();
      const { data, error } = await query;
      if (error || (!editingId && !data)) return toast(dbErrorMessage(error, 'No se pudo guardar la reserva.'), true);
      toast(editingId ? 'Reserva actualizada.' : 'Reserva creada.');
      editingId = null;
      form.reset();
      form.hidden = true;
      load();
    };

    $('#csv')?.addEventListener('click', () => downloadCSV(`reservas-${range}-${restaurantToday()}.csv`,
      [['Fecha', 'Hora', 'Nombre', 'Teléfono', 'Correo', 'Personas', 'Estado', 'Nota'],
       ...rows.map(r => [r.date, r.time.slice(0, 5), r.name, r.phone, r.email, r.people, STATUS[r.status], r.note])]));

    await load();
    const ch = sb.channel('reservas')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reservations', filter: `restaurant_id=eq.${ctx.rid}` }, ({ new: r }) => {
        chime(); toast(`Nueva reserva: <strong>${esc(r.name)}</strong> · ${r.people} pers.`); load();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reservations', filter: `restaurant_id=eq.${ctx.rid}` }, debounce(load, 500))
      .subscribe();
    onLeave(() => sb.removeChannel(ch));
  }
});
