import { boot, ctx, sb, hasPermission, SECTIONS, icon, openViewAs, openClaudeDialog, money, int, isoDay, esc, time, debounce } from './assets/admin.js';

const localParts = (date, timeZone) => Object.fromEntries(
  new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)])
);

function atRestaurantTime(day, hour, timeZone) {
  const desired = Date.UTC(day.year, day.month - 1, day.day, hour);
  let timestamp = desired;
  for (let i = 0; i < 2; i++) {
    const local = localParts(new Date(timestamp), timeZone);
    timestamp += desired - Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
  }
  return new Date(timestamp).toISOString();
}

function businessDayWindow(now, timeZone) {
  const local = localParts(now, timeZone);
  const startDay = new Date(Date.UTC(local.year, local.month - 1, local.day));
  if (local.hour < 6) startDay.setUTCDate(startDay.getUTCDate() - 1);
  const start = { year: startDay.getUTCFullYear(), month: startDay.getUTCMonth() + 1, day: startDay.getUTCDate() };
  const endDay = new Date(startDay);
  endDay.setUTCDate(endDay.getUTCDate() + 1);
  const end = { year: endDay.getUTCFullYear(), month: endDay.getUTCMonth() + 1, day: endDay.getUTCDate() };
  return { start: atRestaurantTime(start, 6, timeZone), end: atRestaurantTime(end, 6, timeZone) };
}

boot({
  page: 'inicio',
  title: 'Buen servicio',
  subtitle: new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }),
  async render(app, { onLeave }) {
    const { data: restaurant, error: restaurantError } = await sb.from('restaurants')
      .select('timezone').eq('id', ctx.rid).single();
    if (restaurantError) return toast('No se pudo cargar la zona horaria del restaurante.', true);
    const timeZone = restaurant?.timezone || 'America/Argentina/Buenos_Aires';
    // Cocina no tiene acceso a reservas: no se muestran (antes aparecía "0 reservas")
    const seesRes = hasPermission('reservas.view');
    const canConnectClaudeCode = !ctx.viewAs && (ctx.isDeveloper || ['owner', 'admin'].includes(ctx.realRole));
    const acts = document.querySelector('.head__actions');
    if (canConnectClaudeCode) {
      acts.insertAdjacentHTML('beforeend', `<button class="btn btn--line btn--sm viewas-btn" type="button" id="claudeCode">${icon('claude')}Conectar a la IA</button>`);
      acts.querySelector('#claudeCode').onclick = openClaudeDialog;
    }
    // "Ver como": solo el dueño real (también mientras está previsualizando otro rol)
    if (ctx.realRole === 'owner') {
      acts.insertAdjacentHTML('beforeend', `<button class="btn btn--line btn--sm viewas-btn" type="button" id="viewAs">${icon('eye')}Ver como…</button>`);
      acts.querySelector('#viewAs').onclick = openViewAs;
    }
    app.innerHTML = `
      <section class="kpis" id="kpis"></section>
      <section class="shortcuts">
        ${SECTIONS.filter(s => s.key !== 'inicio').map(s => `
          <a class="shortcut" href="${s.href.replace('admin/', '')}">${icon(s.key)}<strong>${s.label}</strong><span>${s.desc}</span></a>`).join('')}
      </section>
      ${seesRes ? '<section class="card" style="margin-top:1.6rem"><h2>Próximas reservas de hoy</h2><div id="todayRes"></div></section>' : ''}`;

    const load = async () => {
      const { start, end } = businessDayWindow(new Date(), timeZone);
      const [openOrders, tables, sales, res] = await Promise.all([
        sb.from('orders').select('status,table_id').eq('restaurant_id', ctx.rid).in('status', ['nuevo', 'preparando', 'listo', 'servido']),
        sb.from('dining_tables').select('id,bill_requested_at').eq('restaurant_id', ctx.rid).eq('active', true),
        hasPermission('reportes.view')
          ? sb.from('orders').select('total,status').eq('restaurant_id', ctx.rid).eq('status', 'pagado').gte('created_at', start).lt('created_at', end)
          : { data: [], error: null },
        !seesRes ? { data: [] } : sb.from('reservations').select('name,time,people,status').eq('restaurant_id', ctx.rid).eq('date', isoDay()).neq('status', 'cancelada').order('time')
      ]);
      if (openOrders.error || tables.error || sales.error || res.error) return toast('No se pudieron cargar los datos del inicio.', true);
      const o = sales.data || [];
      const open = new Set((openOrders.data || []).map(x => x.table_id));
      const bills = (tables.data || []).filter(t => t.bill_requested_at).length;
      const nuevos = (openOrders.data || []).filter(x => x.status === 'nuevo').length;
      const r = res.data || [];
      document.getElementById('kpis').innerHTML = `
        ${hasPermission('reportes.view') ? `<a class="kpi kpi--link" href="reportes/" aria-label="Abrir reportes de ventas"><span>Ventas de hoy</span><strong>${money(o.reduce((t, x) => t + +x.total, 0))}</strong><small>${int(o.length)} pedidos</small></a>` : ''}
        <a class="kpi kpi--link ${nuevos ? 'kpi--alert' : ''}" href="cocina/" aria-label="Abrir cocina: pedidos nuevos"><span>Pedidos nuevos</span><strong>${nuevos}</strong><small>sin tomar por cocina</small></a>
        <a class="kpi kpi--link" href="mesas/" aria-label="Abrir mesas ocupadas"><span>Mesas ocupadas</span><strong>${open.size}/${(tables.data || []).length}</strong><small>con pedidos abiertos</small></a>
        <a class="kpi kpi--link ${bills ? 'kpi--alert' : ''}" href="mesas/" aria-label="Abrir mesas que piden la cuenta"><span>Piden la cuenta</span><strong>${bills}</strong><small>mesas esperando</small></a>
        ${seesRes ? `<a class="kpi kpi--link" href="reservas/" aria-label="Abrir reservas de hoy"><span>Reservas hoy</span><strong>${r.length}</strong><small>${int(r.reduce((t, x) => t + x.people, 0))} personas</small></a>` : ''}`;
      if (seesRes) document.getElementById('todayRes').innerHTML = r.length
        ? `<table class="table"><tbody>${r.map(x => `<tr><td>${esc(x.time.slice(0, 5))}</td><td>${esc(x.name)}</td><td class="num">${x.people} pers.</td><td><span class="chip chip--${x.status}">${x.status}</span></td></tr>`).join('')}</tbody></table>`
        : '<p class="empty">No hay reservas para hoy.</p>';
    };
    await load();
    const reload = debounce(load, 600);
    const ch = sb.channel('home')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${ctx.rid}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dining_tables', filter: `restaurant_id=eq.${ctx.rid}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations', filter: `restaurant_id=eq.${ctx.rid}` }, reload)
      .subscribe();
    onLeave(() => sb.removeChannel(ch));
  }
});
