import { boot, ctx, sb, esc, time, ago, toast, chime, debounce, hasPermission, notify } from '../assets/admin.js';

const LATE_MIN = 20; // minutos para marcar una comanda como demorada

boot({
  page: 'cocina',
  title: 'Cocina',
  subtitle: 'Comandas en orden de llegada. Las demoradas (más de 20 min) se marcan en rojo.',
  actions: '<button class="btn btn--line btn--sm" id="kitchenSound" type="button">Activar avisos</button>',
  async render(app, { onLeave }) {
    let tables = {}, orders = [];
    const rejectDialog = document.createElement('dialog');
    rejectDialog.className = 'dlg dlg--narrow';
    rejectDialog.setAttribute('aria-labelledby', 'rejectTitle');
    document.body.appendChild(rejectDialog);

    const openRejectDialog = order => {
      rejectDialog.innerHTML = `
        <form class="dlg__box" id="rejectForm" data-order-id="${order.id}">
          <header class="dlg__head">
            <div><p class="muted dlg__eyebrow">Mesa ${tables[order.table_id] ?? '?'}</p><h2 id="rejectTitle">No aceptar pedido #${order.id}</h2></div>
            <button type="button" class="opt__x" data-reject-close aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body reject-order">
            <p class="muted">Al confirmar, se anula el pedido completo. Indicá los productos involucrados.</p>
            <fieldset class="reject-order__items">
              <legend>Productos <small>(elegí al menos uno)</small></legend>
              ${(order.order_items || []).map(i => `
                <label><input type="checkbox" name="items" value="${i.id}">
                  <span><b>${i.qty}×</b> ${esc(i.name)}${(i.options || []).length ? `<small>${i.options.map(o => esc(o.name)).join(' · ')}</small>` : ''}</span>
                </label>`).join('')}
            </fieldset>
            <label class="field">Nota para el salón (opcional)
              <textarea class="input" name="note" rows="3" maxlength="300" placeholder="Contá brevemente el motivo"></textarea>
            </label>
          </div>
          <footer class="dlg__foot">
            <button type="button" class="btn btn--line" data-reject-close>Volver</button>
            <button type="submit" class="btn btn--danger">Confirmar rechazo</button>
          </footer>
        </form>`;
      rejectDialog.showModal();
    };

    rejectDialog.addEventListener('click', e => {
      if (e.target === rejectDialog || e.target.closest('[data-reject-close]')) rejectDialog.close();
    });
    rejectDialog.addEventListener('submit', async e => {
      if (e.target.id !== 'rejectForm') return;
      e.preventDefault();
      const form = e.target;
      const orderId = form.dataset.orderId;
      const order = orders.find(item => String(item.id) === orderId);
      const selectedIds = [...new FormData(form).getAll('items')].map(String);
      if (!selectedIds.length) {
        toast('Seleccioná al menos un producto.', true);
        form.querySelector('[name="items"]')?.focus();
        return;
      }
      if (!order) {
        rejectDialog.close();
        return toast('El pedido ya no está disponible.', true);
      }
      const validIds = order.order_items.filter(item => selectedIds.includes(String(item.id))).map(item => item.id);
      if (validIds.length !== new Set(selectedIds).size) {
        rejectDialog.close();
        return toast('No se pudieron validar los productos del pedido.', true);
      }
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      const { data, error } = await sb.from('orders')
        .update({ status: 'cancelado', rejection_item_ids: validIds, rejection_note: form.elements.note.value.trim() || null })
        .eq('restaurant_id', ctx.rid).eq('id', orderId).in('status', ['nuevo', 'preparando'])
        .select('id').maybeSingle();
      if (error) {
        toast('No se pudo rechazar el pedido.', true);
        submit.disabled = false;
        return;
      }
      rejectDialog.close();
      if (!data) {
        toast('El pedido ya no está abierto.', true);
        $('#kitchenSound')?.addEventListener('click', () => {
          chime();
          Notification?.requestPermission?.();
          const button = $('#kitchenSound');
          button.textContent = 'Avisos activos';
          button.disabled = true;
        });
        await load();
        return;
      }
      toast(`Pedido #${orderId} rechazado.`);
      await load();
    });

    const load = async () => {
      const [t, o] = await Promise.all([
        sb.from('dining_tables').select('id,number').eq('restaurant_id', ctx.rid),
        sb.from('orders').select('id,table_id,status,note,created_at,preparing_started_at,order_items(id,name,qty,category,options,note)').eq('restaurant_id', ctx.rid).in('status', ['nuevo', 'preparando', 'listo']).order('created_at')
      ]);
      if (o.error) return toast('No se pudieron cargar las comandas.', true);
      tables = Object.fromEntries((t.data || []).map(x => [x.id, x.number]));
      orders = o.data || [];
      const col = (st, title, btn, next) => {
        const list = orders.filter(x => x.status === st);
        return `<section class="kds__col"><h2>${title}<span class="pill">${list.length}</span></h2>
          ${list.length ? list.map(x => `
            <article class="ticket ${(Date.now() - new Date(x.preparing_started_at || x.created_at)) / 6e4 > LATE_MIN ? 'is-late' : ''}">
              <div class="ticket__top"><strong>Mesa ${tables[x.table_id] ?? '?'}</strong><span class="muted">#${x.id} · ${time(x.created_at)} · ${ago(x.created_at)}</span></div>
              <ul>${x.order_items.map(i => `<li><b>${i.qty}×</b>${esc(i.name)}${(i.options || []).length ? `<small class="it-opts">${i.options.map(o => esc(o.name)).join(' · ')}</small>` : ''}${i.note ? `<small class="it-note">“${esc(i.note)}”</small>` : ''}</li>`).join('')}</ul>
              ${x.note ? `<p class="order__note">“${esc(x.note)}”</p>` : ''}
              ${hasPermission('cocina.manage') ? `<div class="ticket__actions"><button class="btn ${st === 'nuevo' ? '' : 'btn--dark'}" data-id="${x.id}" data-s="${next}">${btn}</button><button class="btn btn--danger" type="button" data-reject="${x.id}">No aceptar pedido</button></div>` : ''}
            </article>`).join('') : '<p class="empty">Nada por acá.</p>'}
        </section>`;
      };
      app.innerHTML = `<div class="kds">${col('nuevo', 'Nuevos', 'Empezar', 'preparando')}${col('preparando', 'En preparación', 'Listo para retirar', 'listo')}${col('listo', 'Listo para retirar', 'Marcar servido', 'servido')}</div>`;
    };

    app.addEventListener('click', e => {
      const b = e.target.closest('[data-reject]');
      if (!b) return;
      const order = orders.find(item => String(item.id) === b.dataset.reject);
      if (order) openRejectDialog(order);
    });

    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      b.disabled = true;
      const { error } = await sb.from('orders').update({ status: b.dataset.s }).eq('id', b.dataset.id);
      if (error) { toast('No se pudo actualizar.', true); b.disabled = false; } else load();
    });

    await load();
    const reload = debounce(load, 400);
    const ch = sb.channel('cocina')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${ctx.rid}` }, () => { chime(); notify('Nuevo pedido', 'Hay una comanda nueva en Cocina.'); setTimeout(load, 700); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${ctx.rid}` }, reload)
      .subscribe();
    const tick = setInterval(load, 60000);
    onLeave(() => { sb.removeChannel(ch); clearInterval(tick); rejectDialog.remove(); });
  }
});
