import { boot, ctx, sb, $, $$, esc, money, int, isoDay, toast, downloadCSV } from '../assets/admin.js';

const CATS = { entradas: 'Entradas', pastas: 'Pastas', principales: 'Principales', postres: 'Postres', bebidas: 'Cava & Bar' };

boot({
  page: 'reportes',
  title: 'Reportes',
  subtitle: 'Se calculan con los pedidos no anulados.',
  actions: `<div class="tabs" id="range">
      <button aria-pressed="false" data-d="0">Hoy</button>
      <button aria-pressed="true" data-d="6">7 días</button>
      <button aria-pressed="false" data-d="29">30 días</button>
      <button aria-pressed="false" data-d="89">90 días</button>
    </div>
    <div class="report-date-range">
      <label>Desde<input class="input" type="date" id="reportFrom"></label>
      <label>Hasta<input class="input" type="date" id="reportTo"></label>
      <button class="btn btn--line btn--sm" type="button" id="reportApply">Aplicar</button>
    </div>
    <button class="btn btn--line btn--sm" id="csv" type="button">Exportar pedidos</button>`,
  async render(app) {
    let days = 6, orders = [];
    let customFrom = '', customTo = '';
    const partsIn = (d, timeZone) => Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(d).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)])
    );
    const isoIn = (d, timeZone) => {
      const p = partsIn(d, timeZone);
      return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    };

    const load = async () => {
      const { data: restaurant } = await sb.from('restaurants').select('timezone').eq('id', ctx.rid).maybeSingle();
      const timeZone = restaurant?.timezone || 'America/Argentina/Buenos_Aires';
      let from, to;
      if (customFrom && customTo) {
        from = new Date(`${customFrom}T00:00:00`);
        to = new Date(`${customTo}T23:59:59.999`);
      } else {
        const nowParts = partsIn(new Date(), timeZone);
        to = new Date(`${nowParts.year}-${String(nowParts.month).padStart(2, '0')}-${String(nowParts.day).padStart(2, '0')}T23:59:59.999`);
        from = new Date(to);
        from.setDate(from.getDate() - days);
        from.setHours(0, 0, 0, 0);
      }
      const allOrders = [];
      let page = 0, chunk;
      do {
        const fromIndex = page * 1000;
        chunk = await sb.from('orders').select('id,total,status,created_at,table_id,order_items(name,category,qty,unit_price)')
          .eq('restaurant_id', ctx.rid).gte('created_at', from.toISOString()).lte('created_at', to.toISOString())
          .order('created_at').range(fromIndex, fromIndex + 999);
        if (chunk.error) return toast('No se pudieron cargar los reportes.', true);
        allOrders.push(...(chunk.data || []));
        page++;
      } while ((chunk.data || []).length === 1000);
      const [o, r] = await Promise.all([
        Promise.resolve({ data: allOrders, error: null }),
        sb.from('reservations').select('people,status').eq('restaurant_id', ctx.rid)
          .gte('date', customFrom || isoIn(from, timeZone)).lte('date', customTo || isoIn(to, timeZone))
      ]);
      if (o.error) return toast('No se pudieron cargar los reportes.', true);
      orders = o.data;
      draw(from, to, r.data || [], timeZone);
    };

    const draw = (from, to, res, timeZone) => {
      const ok = orders.filter(o => o.status !== 'cancelado');
      const cancel = orders.length - ok.length;
      const sales = ok.reduce((t, o) => t + +o.total, 0);
      const items = ok.flatMap(o => o.order_items);
      const units = items.reduce((t, i) => t + i.qty, 0);

      // ventas por día
      const byDay = [];
      for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate() + 1)) byDay.push({ k: isoIn(d, timeZone), label: d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }), v: 0 });
      const dayIdx = Object.fromEntries(byDay.map((d, i) => [d.k, i]));
      ok.forEach(o => { const i = dayIdx[isoIn(new Date(o.created_at), timeZone)]; if (i != null) byDay[i].v += +o.total; });

      // pedidos por hora
      const byHour = Array.from({ length: 24 }, (_, h) => ({ label: String(h).padStart(2, '0') + 'h', v: 0 }));
      ok.forEach(o => byHour[partsIn(new Date(o.created_at), timeZone).hour].v++);
      const hours = byHour.filter((h, i) => i >= 11 || h.v); // horario de servicio + madrugada si hubo

      // platos y categorías
      const dish = {}, cat = {};
      items.forEach(i => {
        (dish[i.name] ||= { u: 0, s: 0 }); dish[i.name].u += i.qty; dish[i.name].s += i.qty * i.unit_price;
        cat[i.category] = (cat[i.category] || 0) + i.qty * i.unit_price;
      });
      const top = Object.entries(dish).sort((a, b) => b[1].u - a[1].u).slice(0, 10);
      const cats = Object.entries(cat).sort((a, b) => b[1] - a[1]);

      app.innerHTML = `
        <section class="kpis">
          <div class="kpi"><span>Ventas</span><strong>${money(sales)}</strong><small>${int(ok.length)} pedidos</small></div>
          <div class="kpi"><span>Ticket promedio</span><strong>${money(ok.length ? sales / ok.length : 0)}</strong><small>por pedido</small></div>
          <div class="kpi"><span>Platos vendidos</span><strong>${int(units)}</strong><small>unidades</small></div>
          <div class="kpi"><span>Reservas</span><strong>${int(res.filter(r => r.status !== 'cancelada').length)}</strong><small>${int(res.filter(r => r.status !== 'cancelada').reduce((t, r) => t + r.people, 0))} personas</small></div>
          <div class="kpi"><span>Anulados</span><strong>${int(cancel)}</strong><small>pedidos</small></div>
        </section>
        <div class="charts">
          <section class="card"><h2>Ventas por día</h2>${bars(byDay, money)}</section>
          <section class="card"><h2>Pedidos por hora</h2>${bars(hours, int)}</section>
          <section class="card"><h2>Platos más pedidos</h2>${hbars(top.map(([n, x]) => ({ label: n, v: x.u, note: money(x.s) })), v => int(v) + ' u.')}</section>
          <section class="card"><h2>Ventas por categoría</h2>${hbars(cats.map(([k, v]) => ({ label: CATS[k] || k, v })), money)}</section>
        </div>`;
      wireTips();
    };

    /* Barras verticales en SVG (una sola serie, con tooltip y tabla de datos) */
    const bars = (data, f) => {
      if (!data.some(d => d.v)) return '<p class="empty">Sin datos en este período.</p>';
      const W = 600, H = 220, P = { l: 8, r: 8, t: 10, b: 24 };
      const max = Math.max(...data.map(d => d.v)) || 1;
      const bw = (W - P.l - P.r) / data.length;
      const y = v => H - P.b - (v / max) * (H - P.t - P.b);
      const every = Math.ceil(data.length / 10);
      const r0 = Math.max(0, Math.min(4, (bw - 2) / 2));
      return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de barras">
        ${[.5, 1].map(p => `<line class="grid-line" x1="${P.l}" x2="${W - P.r}" y1="${y(max * p)}" y2="${y(max * p)}"/>`).join('')}
        ${data.map((d, i) => {
          const x = P.l + i * bw + 1, w = Math.max(bw - 2, 1), top = y(d.v), h = H - P.b - top, r = Math.min(r0, h);
          return `<g><rect class="hit" x="${x}" y="${P.t}" width="${w}" height="${H - P.t - P.b}" data-tip="${esc(d.label)}: ${esc(f(d.v))}"/>
            ${d.v ? `<path class="bar" d="M${x},${H - P.b} v${-(h - r)} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} v${h - r} z"/>` : ''}
            ${i % every === 0 ? `<text class="axis" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${esc(d.label)}</text>` : ''}</g>`;
        }).join('')}
        <line class="grid-line" x1="${P.l}" x2="${W - P.r}" y1="${H - P.b}" y2="${H - P.b}" style="stroke:var(--sand-2)"/>
      </svg><div class="tip"></div>
      <details class="data"><summary>Ver tabla</summary><table class="table">${data.filter(d => d.v).map(d => `<tr><td>${esc(d.label)}</td><td class="num">${esc(f(d.v))}</td></tr>`).join('')}</table></details></div>`;
    };

    const hbars = (data, f) => {
      if (!data.length) return '<p class="empty">Sin datos en este período.</p>';
      const max = Math.max(...data.map(d => d.v)) || 1;
      return data.map(d => `<div class="hbar"><span>${esc(d.label)}</span><div class="hbar__track"><div class="hbar__fill" style="width:${(d.v / max * 100).toFixed(1)}%"></div></div><span class="num">${esc(f(d.v))}${d.note ? ` <small class="muted">· ${esc(d.note)}</small>` : ''}</span></div>`).join('');
    };

    const wireTips = () => $$('.chart', app).forEach(c => {
      const tip = $('.tip', c);
      c.addEventListener('pointermove', e => {
        const h = e.target.closest('.hit');
        if (!h) return tip.classList.remove('on');
        const box = c.getBoundingClientRect(), b = h.getBoundingClientRect();
        tip.textContent = h.dataset.tip; tip.style.left = (b.left - box.left + b.width / 2) + 'px'; tip.style.top = (e.clientY - box.top) + 'px';
        tip.classList.add('on');
      });
      c.addEventListener('pointerleave', () => tip.classList.remove('on'));
    });

    $('#range').addEventListener('click', e => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      days = +b.dataset.d; customFrom = ''; customTo = ''; $('#reportFrom').value = ''; $('#reportTo').value = '';
      $$('#range button').forEach(x => x.setAttribute('aria-pressed', x === b)); load();
    });
    $('#reportApply').addEventListener('click', () => {
      const from = $('#reportFrom').value, to = $('#reportTo').value;
      if (!from || !to) return toast('Elegí fecha desde y hasta.', true);
      if (from > to) return toast('La fecha desde no puede ser posterior a hasta.', true);
      customFrom = from; customTo = to;
      $$('#range button').forEach(x => x.setAttribute('aria-pressed', 'false'));
      load();
    });
    $('#csv').onclick = () => downloadCSV(`pedidos-${isoDay()}.csv`, [['Pedido', 'Fecha', 'Estado', 'Platos', 'Total'],
      ...orders.map(o => [o.id, new Date(o.created_at).toLocaleString('es-AR'), o.status, o.order_items.map(i => `${i.qty}x ${i.name}`).join(' | '), o.total])]);

    await load();
  }
});
