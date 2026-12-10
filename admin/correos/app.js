import { boot, ctx, sb, $, esc, toast, downloadCSV, isoDay, debounce, hasPermission, confirmDialog } from '../assets/admin.js';

boot({
  page: 'correos',
  title: 'Correos',
  subtitle: 'Personas que dejaron su correo en "Avisame". Usalos para anunciar la apertura, eventos y novedades.',
  actions: () => `<button class="btn btn--line btn--sm" id="copy" type="button">Copiar todos</button>
            <button class="btn btn--sm" id="csv" type="button">Exportar CSV</button>`,
  async render(app) {
    const manage = hasPermission('correos.manage');
    let rows = [], q = '';
    const selected = new Set();
    app.innerHTML = `
      <section class="kpis" id="kpis"></section>
      <section class="card">
        <input class="input" id="search" type="search" placeholder="Buscar correo…" style="max-width:320px;margin-bottom:1rem">
        <div class="bulk-actions" id="bulk" hidden></div>
        <div class="scroll-x" id="list"></div>
      </section>`;

    const load = async () => {
      const { data, error } = await sb.from('subscribers').select('*').eq('restaurant_id', ctx.rid).order('created_at', { ascending: false });
      if (error) return toast('No se pudieron cargar los correos.', true);
      rows = data; draw();
    };
    const draw = () => {
      const week = Date.now() - 7 * 864e5;
      $('#kpis').innerHTML = `
        <div class="kpi"><span>Total</span><strong>${rows.length}</strong><small>correos</small></div>
        <div class="kpi"><span>Últimos 7 días</span><strong>${rows.filter(r => new Date(r.created_at) > week).length}</strong><small>nuevos</small></div>`;
      const list = rows.filter(r => r.email.toLowerCase().includes(q));
      const currentIds = new Set(rows.map(r => String(r.id)));
      selected.forEach(id => { if (!currentIds.has(id)) selected.delete(id); });
      $('#list').innerHTML = list.length ? `<table class="table emails-table">
        <thead><tr><th><input type="checkbox" data-select-all aria-label="Seleccionar correos filtrados"></th><th>Correo</th><th>Origen</th><th>Fecha</th><th></th></tr></thead>
        <tbody>${list.map(r => `<tr>
          <td><input type="checkbox" data-select value="${r.id}" aria-label="Seleccionar ${esc(r.email)}" ${selected.has(String(r.id)) ? 'checked' : ''}></td>
          <td><a href="mailto:${esc(r.email)}">${esc(r.email)}</a></td><td class="muted">${esc(r.source)}</td>
          <td class="muted">${new Date(r.created_at).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })}</td>
          <td class="num">${manage ? `<button class="btn btn--danger btn--sm" data-del="${r.id}" data-email="${esc(r.email)}">Quitar</button>` : ''}</td></tr>`).join('')}</tbody></table>`
        : `<p class="empty">${q ? 'Ningún correo coincide con la búsqueda.' : 'Todavía no hay correos.'}</p>`;
      syncBulk(list);
    };

    const syncBulk = list => {
      const bulk = $('#bulk');
      const count = selected.size;
      bulk.hidden = !list.length;
      bulk.innerHTML = list.length ? `
        <label><input type="checkbox" data-select-all aria-label="Seleccionar correos filtrados"> Seleccionar filtrados</label>
        <span>${count} seleccionados</span>
        <button class="btn btn--line btn--sm" type="button" data-copy-selected ${count ? '' : 'disabled'}>Copiar seleccionados</button>
        ${manage ? `<button class="btn btn--danger btn--sm" type="button" data-del-selected ${count ? '' : 'disabled'}>Quitar seleccionados</button>` : ''}` : '';
      const all = list.length > 0 && list.every(r => selected.has(String(r.id)));
      bulk.querySelector('[data-select-all]').checked = all;
      bulk.querySelector('[data-select-all]').indeterminate = !all && list.some(r => selected.has(String(r.id)));
      const tableAll = $('#list [data-select-all]');
      if (tableAll) {
        tableAll.checked = all;
        tableAll.indeterminate = !all && list.some(r => selected.has(String(r.id)));
      }
    };

    $('#search').oninput = debounce(e => {
      const next = e.target.value.trim().toLowerCase();
      if (next !== q) selected.clear();
      q = next;
      draw();
    }, 150);
    app.addEventListener('change', e => {
      if (e.target.matches('[data-select-all]')) {
        const visible = rows.filter(r => r.email.toLowerCase().includes(q));
        visible.forEach(r => e.target.checked ? selected.add(String(r.id)) : selected.delete(String(r.id)));
      } else if (e.target.matches('[data-select]')) {
        if (e.target.checked) selected.add(e.target.value);
        else selected.delete(e.target.value);
      } else return;
      syncBulk(rows.filter(r => r.email.toLowerCase().includes(q)));
      $('#list [data-select-all]').checked = selected.size > 0 && rows.filter(r => r.email.toLowerCase().includes(q)).every(r => selected.has(String(r.id)));
      $('#list [data-select-all]').indeterminate = !$('#list [data-select-all]').checked && rows.some(r => r.email.toLowerCase().includes(q) && selected.has(String(r.id)));
      $('#list [data-select]').forEach(x => { x.checked = selected.has(x.value); });
    });
    app.addEventListener('click', async e => {
      if (e.target.closest('[data-copy-selected]')) {
        const emails = rows.filter(r => selected.has(String(r.id))).map(r => r.email);
        try { await navigator.clipboard.writeText(emails.join(', ')); toast(`${emails.length} correos copiados.`); }
        catch (err) { toast('No se pudo copiar.', true); }
        return;
      }
      if (e.target.closest('[data-del-selected]')) {
        const ids = [...selected];
        if (!ids.length || !(await confirmDialog(`¿Quitar ${ids.length} correos seleccionados de la lista?`, { title: 'Quitar correos', confirmLabel: 'Quitar', cancelLabel: 'Cancelar' }))) return;
        const { data, error } = await sb.from('subscribers').delete().eq('restaurant_id', ctx.rid).in('id', ids).select('id');
        if (error) return toast('No se pudieron quitar los correos seleccionados.', true);
        if ((data || []).length !== ids.length) {
          selected.clear();
          toast(`Se quitaron ${data?.length || 0} de ${ids.length} correos; la lista se actualizará.`, true);
          load();
          return;
        }
        selected.clear(); toast(`${ids.length} correos quitados.`); load(); return;
      }
      const b = e.target.closest('[data-del]'); if (!b) return;
      if (!(await confirmDialog(`¿Quitar ${b.dataset.email} de la lista?`, { title: 'Quitar correo', confirmLabel: 'Quitar', cancelLabel: 'Cancelar' }))) return;
      const { error } = await sb.from('subscribers').delete().eq('restaurant_id', ctx.rid).eq('id', b.dataset.del);
      if (error) toast('No se pudo quitar.', true); else { toast('Correo quitado.'); load(); }
    });
    $('#copy').onclick = async () => {
      const filtered = rows.filter(r => r.email.toLowerCase().includes(q));
      try { await navigator.clipboard.writeText(filtered.map(r => r.email).join(', ')); toast(`${filtered.length} correos copiados.`); }
      catch (e) { toast('No se pudo copiar.', true); }
    };
    $('#csv').onclick = () => {
      const filtered = rows.filter(r => r.email.toLowerCase().includes(q));
      downloadCSV(`correos-${ctx.restaurant?.slug || 'restaurante'}-${isoDay()}.csv`,
        [['Correo', 'Origen', 'Fecha'], ...filtered.map(r => [r.email, r.source, r.created_at])]);
    };

    await load();
  }
});
