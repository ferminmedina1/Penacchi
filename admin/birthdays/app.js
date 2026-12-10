import { boot, ctx, sb, hasPermission, $, $$, esc, toast, isoDay, debounce, downloadCSV, confirmDialog } from '../assets/admin.js';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MON3 = MONTHS.map(m => m.slice(0, 3));
const pad = n => String(n).padStart(2, '0');
const DEFAULT_MSG = '¡Feliz cumpleaños, {nombre}! 🎂 Todo el equipo de {restaurante} te desea un gran día. Te esperamos para celebrarlo: {regalo}. ¡Salud!';
const TEMPLATES = {
  'Clásico': DEFAULT_MSG,
  'Con regalo': '¡Hola {nombre}! Hoy es tu día y en {restaurante} lo queremos festejar con vos: {regalo} si venís a celebrar esta semana. Reservá respondiendo este mensaje. ¡Feliz cumple! 🥂',
  'Breve': '¡Feliz cumpleaños, {nombre}! Que lo disfrutes mucho. Un abrazo de todo {restaurante}.',
  'Formal': 'Estimado/a {nombre_completo}: en nombre de {restaurante} le deseamos un muy feliz cumpleaños. Será un placer recibirle para celebrarlo; le espera {regalo}.'
};
const ASK_MSG = '¡Hola {nombre}! Somos {restaurante}. Queremos saludarte en tu cumpleaños con una sorpresa: ¿nos contás qué día es? 🎂';

/* Número para wa.me: solo dígitos, con código de país (Argentina: 549 + área + número) */
const waNumber = phone => {
  let n = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (!n) return '';
  if (n.startsWith('54')) return n;
  return '549' + n;
};

boot({
  page: 'birthdays',
  title: 'Cumpleaños',
  subtitle: 'Clientes que dejaron su cumpleaños al reservar (o que cargaste a mano). Saludalos por WhatsApp con un toque.',
  actions: () => `${hasPermission('birthdays.view') ? '<button class="btn btn--line btn--sm" id="cfgMsg" type="button">Mensaje de cumpleaños</button><button class="btn btn--line btn--sm" id="csv" type="button">Exportar CSV</button>' : ''}
    ${hasPermission('birthdays.manage') ? '<button class="btn btn--sm" id="addCli" type="button">+ Cliente</button>' : ''}`,
  async render(app, { onLeave }) {
    const manage = hasPermission('birthdays.manage');
    const canGreet = hasPermission('birthdays.greet');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const Y = today.getFullYear();
    let customers = [], greeted = new Map(), visits = new Map(), settings = {}, tab = 'next', month = null, q = '';

    app.innerHTML = `
      <section class="kpis" id="kpis"></section>
      <section class="bd-today" id="todayBox" hidden></section>
      <section class="card bd-months"><div class="bd-months__bars" id="months"></div></section>
      <section class="card">
        <div class="bd-tools">
          <div class="tabs" id="tabs">
            <button aria-pressed="true" data-t="next">Próximos 30 días</button>
            <button aria-pressed="false" data-t="month">Este mes</button>
            <button aria-pressed="false" data-t="pending">Pendientes de saludo</button>
            <button aria-pressed="false" data-t="all">Todo el año</button>
            <button aria-pressed="false" data-t="nodate">Sin fecha</button>
          </div>
          <input class="input bd-search" id="search" type="search" placeholder="Buscar por nombre o teléfono…">
        </div>
        <div class="scroll-x" id="list"></div>
      </section>
      <dialog class="dlg" id="msgDlg" aria-labelledby="msgTitle"></dialog>
      <dialog class="dlg dlg--narrow" id="cliDlg" aria-labelledby="cliTitle"></dialog>`;

    /* ---------- datos ---------- */
    const load = async () => {
      const [c, g, r, s] = await Promise.all([
        sb.from('customers').select('*').eq('restaurant_id', ctx.rid).order('name'),
        sb.from('birthday_greetings').select('customer_id,year,channel,greeted_at').eq('restaurant_id', ctx.rid).gte('year', Y - 1),
        sb.from('reservations').select('phone,date,time,people,status').eq('restaurant_id', ctx.rid).order('date', { ascending: false }).limit(5000),
        sb.from('restaurants').select('name,settings').eq('id', ctx.rid).single()
      ]);
      if (c.error) return toast('No se pudieron cargar los clientes.', true);
      customers = c.data || [];
      greeted = new Map((g.data || []).map(x => [`${x.customer_id}-${x.year}`, x]));
      settings = s.data?.settings || {};
      visits = new Map();
      const todayISO = isoDay();
      (r.data || []).forEach(x => {
        const k = x.phone.replace(/\D/g, ''); const v = visits.get(k) || { total: 0, came: 0, last: null, next: null };
        if (x.status !== 'cancelada') v.total++;
        if (x.status === 'asistio') v.came++;
        if (x.date < todayISO && x.status !== 'cancelada' && !v.last) v.last = x.date;
        if (x.date >= todayISO && x.status !== 'cancelada' && (!v.next || x.date < v.next.date)) v.next = x;
        visits.set(k, v);
      });
      draw();
    };

    /* Próximo cumpleaños (y el más reciente) de cada cliente */
    const occ = (c, year) => {
      let d = c.birth_day;
      if (c.birth_month === 2 && d === 29 && new Date(year, 1, 29).getMonth() !== 1) d = 28;   // 29/2 en año no bisiesto
      return new Date(year, c.birth_month - 1, d);
    };
    const info = c => {
      if (!c.birth_month) return null;
      let next = occ(c, Y); if (next < today) next = occ(c, Y + 1);
      let last = occ(c, Y); if (last > today) last = occ(c, Y - 1);
      const days = Math.round((next - today) / 864e5), ago = Math.round((today - last) / 864e5);
      return { next, last, days, ago, age: c.birth_year ? next.getFullYear() - c.birth_year : null, ageLast: c.birth_year ? last.getFullYear() - c.birth_year : null };
    };
    const isGreeted = (c, year) => greeted.has(`${c.id}-${year}`);
    const vis = c => visits.get(c.phone_key) || { total: 0, came: 0, last: null, next: null };

    /* Mensaje con las variables reemplazadas */
    const msgCfg = () => ({ message: DEFAULT_MSG, gift: 'una copa de bienvenida', ...(settings.birthdays || {}) });
    const fill = (tpl, c, i) => tpl
      .replaceAll('{nombre_completo}', c.name)
      .replaceAll('{nombre}', c.name.split(' ')[0])
      .replaceAll('{edad}', i?.age ?? '')
      .replaceAll('{restaurante}', ctx.restaurant?.name || 'Restaurant')
      .replaceAll('{regalo}', msgCfg().gift || '')
      .replaceAll('{dia}', i ? `${i.next.getDate()} de ${MONTHS[i.next.getMonth()]}` : '');
    const waLink = (c, text) => { const n = waNumber(c.phone); return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null; };

    /* ---------- dibujo ---------- */
    const draw = () => { drawKpis(); drawToday(); drawMonths(); drawList(); };

    const withBd = () => customers.filter(c => c.birth_month);
    const drawKpis = () => {
      const all = withBd().map(c => [c, info(c)]);
      const todayN = all.filter(([, i]) => i.days === 0).length;
      const week = all.filter(([, i]) => i.days <= 7).length;
      const monthN = all.filter(([c]) => c.birth_month === today.getMonth() + 1).length;
      const greetedN = [...greeted.values()].filter(g => g.year === Y).length;
      const pend = all.filter(([c, i]) => i.ago <= 14 && !isGreeted(c, i.last.getFullYear())).length;
      $('#kpis').innerHTML = `
        <div class="kpi${todayN ? ' kpi--alert' : ''}"><span>Hoy</span><strong>${todayN}</strong><small>${todayN === 1 ? 'cumpleaños' : 'cumpleaños'}</small></div>
        <div class="kpi"><span>Próximos 7 días</span><strong>${week}</strong><small>incluye hoy</small></div>
        <div class="kpi"><span>En ${MONTHS[today.getMonth()]}</span><strong>${monthN}</strong><small>este mes</small></div>
        <div class="kpi${pend ? ' kpi--alert' : ''}"><span>Pendientes de saludo</span><strong>${pend}</strong><small>últimos 14 días</small></div>
        <div class="kpi"><span>Saludados en ${Y}</span><strong>${greetedN}</strong><small>de ${withBd().length} con fecha · ${customers.length} clientes</small></div>`;
    };

    const drawToday = () => {
      const list = withBd().map(c => [c, info(c)]).filter(([, i]) => i.days === 0);
      const box = $('#todayBox'); box.hidden = !list.length;
      if (!list.length) return;
      box.innerHTML = `
        <div class="bd-today__head"><span class="bd-today__cake" aria-hidden="true">🎂</span><div><p class="muted">Hoy cumplen años</p>
          <h2>${list.map(([c]) => esc(c.name.split(' ')[0])).join(', ')}</h2></div></div>
        <div class="bd-today__list">${list.map(([c, i]) => `
          <div class="bd-today__item"><strong>${esc(c.name)}</strong>${i.age ? `<small>Cumple ${i.age}</small>` : ''}
            ${actions(c, i, true)}</div>`).join('')}</div>`;
    };

    const drawMonths = () => {
      const counts = Array(12).fill(0); withBd().forEach(c => counts[c.birth_month - 1]++);
      const max = Math.max(1, ...counts);
      $('#months').innerHTML = counts.map((n, k) => `
        <button type="button" class="bd-month${month === k ? ' is-on' : ''}${k === today.getMonth() ? ' is-now' : ''}" data-month="${k}" title="${n} en ${MONTHS[k]}">
          <span class="bd-month__bar"><i style="height:${Math.round(n / max * 100)}%"></i></span><b>${n}</b><span>${MON3[k]}</span></button>`).join('');
    };

    const actions = (c, i, big = false) => {
      const year = i ? (i.days === 0 || i.ago > 14 ? i.next.getFullYear() : i.last.getFullYear()) : Y;
      const done = i && isGreeted(c, year);
      const text = i ? fill(msgCfg().message, c, i) : fill(ASK_MSG, c, null);
      const wa = waLink(c, text);
      return `<div class="bd-acts">
        ${wa && canGreet ? `<a class="btn ${big ? '' : 'btn--sm'} bd-wa" href="${wa}" target="_blank" rel="noopener" data-wa="${c.id}" data-year="${year}" ${i ? '' : 'data-ask="1"'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11 11 0 0 0 3.3 17.1L2 22l5-1.3A11 11 0 1 0 20.5 3.5zM12 20.1a9 9 0 0 1-4.6-1.3l-.3-.2-3 .8.8-2.9-.2-.3A9 9 0 1 1 12 20.1zm5-6.7c-.3-.1-1.6-.8-1.9-.9s-.4-.1-.6.1-.7.9-.8 1.1-.3.2-.6.1a7.4 7.4 0 0 1-3.7-3.2c-.3-.5.3-.5.8-1.5.1-.2 0-.3 0-.5l-.9-2c-.2-.6-.5-.5-.6-.5h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.6-.3z"/></svg>
          ${i ? 'WhatsApp' : 'Pedir fecha'}</a>` : '<span class="muted">Sin teléfono</span>'}
        ${i && canGreet ? `<button type="button" class="opt__x" title="Copiar mensaje" aria-label="Copiar mensaje" data-copy="${c.id}">⧉</button>
          <button type="button" class="bd-check${done ? ' is-on' : ''}" data-greet="${c.id}" data-year="${year}" aria-pressed="${!!done}" title="${done ? 'Saludado' : 'Marcar como saludado'}">✓</button>` : ''}
        ${manage ? `<button type="button" class="opt__x" title="Editar" aria-label="Editar" data-edit="${c.id}">✎</button>` : ''}
      </div>`;
    };

    const when = i => i.days === 0 ? '<span class="chip chip--busy">Hoy</span>'
      : i.days === 1 ? '<span class="chip chip--nuevo">Mañana</span>'
      : i.ago > 0 && i.ago <= 14 && tab !== 'next' ? `<span class="chip">hace ${i.ago} días</span>`
      : `<span class="chip${i.days <= 7 ? ' chip--nuevo' : ''}">en ${i.days} días</span>`;

    const drawList = () => {
      const s = q.toLowerCase();
      const match = c => !s || c.name.toLowerCase().includes(s) || c.phone_key.includes(s.replace(/\D/g, '') || '§');
      let rows;
      if (tab === 'nodate') {
        rows = customers.filter(c => !c.birth_month && match(c));
        $('#list').innerHTML = rows.length ? `
          <p class="muted bd-hint">Clientes que todavía no dejaron su cumpleaños. Cargalo a mano o pedíselo por WhatsApp.</p>
          <table class="table"><thead><tr><th>Cliente</th><th>Contacto</th><th class="num">Reservas</th><th></th></tr></thead>
          <tbody>${rows.map(c => `<tr><td><strong>${esc(c.name)}</strong>${c.email ? `<br><small class="muted">${esc(c.email)}</small>` : ''}</td>
            <td><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></td><td class="num">${vis(c).total}</td><td class="num">${actions(c, null)}</td></tr>`).join('')}</tbody></table>`
          : '<p class="empty">Todos los clientes tienen su cumpleaños cargado.</p>';
        return;
      }
      rows = withBd().filter(match).map(c => [c, info(c)]);
      if (month !== null) rows = rows.filter(([c]) => c.birth_month === month + 1);
      else if (tab === 'next') rows = rows.filter(([, i]) => i.days <= 30);
      else if (tab === 'month') rows = rows.filter(([c]) => c.birth_month === today.getMonth() + 1);
      else if (tab === 'pending') rows = rows.filter(([c, i]) => (i.days === 0 || i.ago <= 14) && !isGreeted(c, i.days === 0 ? i.next.getFullYear() : i.last.getFullYear()));
      rows.sort(([a, i], [b, j]) => (month !== null || tab === 'month') ? a.birth_day - b.birth_day : tab === 'pending' ? i.ago - j.ago : i.days - j.days);
      const label = month !== null ? `Cumpleaños de ${MONTHS[month]}` : '';
      $('#list').innerHTML = rows.length ? `
        ${label ? `<p class="bd-hint">${label} · <button type="button" class="linkbtn" data-month="clear">ver todos</button></p>` : ''}
        <table class="table bd-table">
          <thead><tr><th>Fecha</th><th>Cliente</th><th>Cuándo</th><th>Historial</th><th>Próxima reserva</th><th class="num">Saludo</th></tr></thead>
          <tbody>${rows.map(([c, i]) => {
            const v = vis(c);
            const nearRes = v.next && Math.abs((new Date(v.next.date + 'T00:00') - i.next) / 864e5) <= 7;
            return `<tr class="${i.days === 0 ? 'is-today' : ''}">
              <td><span class="bd-date"><b>${c.birth_day}</b><span>${MON3[c.birth_month - 1]}</span></span></td>
              <td><strong>${esc(c.name)}</strong>${i.age ? ` <span class="muted">· cumple ${i.age}</span>` : ''}
                <br><small class="muted"><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>${c.email ? ` · ${esc(c.email)}` : ''}</small>
                ${c.notes ? `<br><small class="bd-note">${esc(c.notes)}</small>` : ''}</td>
              <td>${when(i)}<br><small class="muted">${i.next.toLocaleDateString('es-AR', { weekday: 'long' })}</small></td>
              <td>${v.total ? `${v.total} reserva${v.total > 1 ? 's' : ''}${v.came ? ` · ${v.came} visita${v.came > 1 ? 's' : ''}` : ''}${v.last ? `<br><small class="muted">última: ${new Date(v.last + 'T00:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' })}</small>` : ''}` : '<span class="muted">—</span>'}</td>
              <td>${v.next ? `${new Date(v.next.date + 'T00:00').toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' })} · ${v.next.time.slice(0, 5)} · ${v.next.people} pers.
                ${nearRes ? '<br><span class="chip chip--confirmada">Viene a festejar</span>' : ''}` : '<span class="muted">—</span>'}</td>
              <td class="num">${actions(c, i)}</td>
            </tr>`;
          }).join('')}</tbody></table>`
        : `<p class="empty">${{ next: 'No hay cumpleaños en los próximos 30 días.', month: 'No hay cumpleaños este mes.', pending: 'Saludaste a todos. ¡Bien!', all: 'Todavía no hay clientes con cumpleaños.' }[tab] || 'Sin resultados.'}</p>`;
    };

    /* ---------- saludos ---------- */
    const setGreeted = async (id, year, on, channel = 'whatsapp') => {
      const key = `${id}-${year}`;
      if (on) {
        const { error } = await sb.from('birthday_greetings').upsert({ restaurant_id: ctx.rid, customer_id: id, year, channel }, { onConflict: 'restaurant_id,customer_id,year' });
        if (error) return toast('No se pudo marcar.', true);
        greeted.set(key, { customer_id: id, year, channel });
      } else {
        const { error } = await sb.from('birthday_greetings').delete().eq('restaurant_id', ctx.rid).eq('customer_id', id).eq('year', year);
        if (error) return toast('No se pudo desmarcar.', true);
        greeted.delete(key);
      }
      draw();
    };

    /* ---------- configurar mensaje ---------- */
    const msgDlg = $('#msgDlg');
    const openMsg = () => {
      const cfg = msgCfg();
      const sample = customers.find(c => c.birth_month) || { id: 0, name: 'Lucía Fernández', phone: '', birth_day: today.getDate(), birth_month: today.getMonth() + 1, birth_year: 1990 };
      msgDlg.innerHTML = `
        <form class="dlg__box" id="msgForm">
          <header class="dlg__head"><div><p class="muted dlg__eyebrow">Cumpleaños</p><h2 id="msgTitle">Mensaje de cumpleaños</h2></div>
            <button type="button" class="opt__x" data-x aria-label="Cerrar">×</button></header>
          <div class="dlg__body bd-msg">
            <div class="bd-msg__edit">
              <div class="bd-msg__tpls"><span class="muted">Plantillas:</span>${Object.keys(TEMPLATES).map(k => `<button type="button" class="btn btn--line btn--sm" data-tpl="${esc(k)}">${k}</button>`).join('')}</div>
              <label class="field">Mensaje<textarea name="message" rows="6" maxlength="700" ${manage ? '' : 'readonly'}>${esc(cfg.message)}</textarea></label>
              <div class="bd-msg__vars"><span class="muted">Insertar:</span>${['{nombre}', '{nombre_completo}', '{edad}', '{dia}', '{restaurante}', '{regalo}'].map(v => `<button type="button" class="chip" data-var="${v}">${v}</button>`).join('')}</div>
              <label class="field">Regalo o beneficio <small class="muted" style="letter-spacing:0;text-transform:none">(reemplaza {regalo})</small><input name="gift" maxlength="120" value="${esc(cfg.gift)}" placeholder="Ej.: un postre de la casa" ${manage ? '' : 'readonly'}></label>
              ${manage ? '' : '<p class="muted">Solo el dueño o el encargado pueden cambiar el mensaje.</p>'}
            </div>
            <div class="bd-msg__preview"><p class="muted dlg__eyebrow">Vista previa · ${esc(sample.name)}</p>
              <div class="wa-chat"><div class="wa-bubble" id="msgPreview"></div></div></div>
          </div>
          <footer class="dlg__foot"><button type="button" class="btn btn--line" data-x>Cancelar</button>${manage ? '<button type="submit" class="btn">Guardar mensaje</button>' : ''}</footer>
        </form>`;
      const f = $('#msgForm', msgDlg);
      const preview = () => {
        const saved = settings.birthdays; settings.birthdays = { message: f.message.value, gift: f.gift.value };
        $('#msgPreview', msgDlg).textContent = fill(f.message.value, sample, info(sample));
        settings.birthdays = saved;
      };
      f.addEventListener('input', preview); preview();
      msgDlg.onclick = e => {
        if (e.target === msgDlg || e.target.closest('[data-x]')) msgDlg.close();
        const t = e.target.closest('[data-tpl]'); if (t && manage) { f.message.value = TEMPLATES[t.dataset.tpl]; preview(); }
        const v = e.target.closest('[data-var]');
        if (v && manage) { const ta = f.message, a = ta.selectionStart, b = ta.selectionEnd; ta.setRangeText(v.dataset.var, a, b, 'end'); ta.focus(); preview(); }
      };
      f.onsubmit = async e => {
        e.preventDefault();
        const { data } = await sb.from('restaurants').select('settings').eq('id', ctx.rid).single();
        const s = data?.settings || {};
        s.birthdays = { ...(s.birthdays || {}), message: f.message.value.trim() || DEFAULT_MSG, gift: f.gift.value.trim() };
        const { error } = await sb.from('restaurants').update({ settings: s }).eq('id', ctx.rid);
        if (error) return toast('No se pudo guardar el mensaje.', true);
        settings = s; toast('Mensaje guardado.'); msgDlg.close(); draw();
      };
      msgDlg.showModal();
    };

    /* ---------- alta / edición de cliente ---------- */
    const cliDlg = $('#cliDlg');
    const openCli = (c = null) => {
      const d = c || { name: '', phone: '', email: '', birth_day: null, birth_month: null, birth_year: null, notes: '' };
      cliDlg.innerHTML = `
        <form class="dlg__box" id="cliForm" novalidate>
          <header class="dlg__head"><div><p class="muted dlg__eyebrow">Cliente</p><h2 id="cliTitle">${c ? esc(c.name) : 'Nuevo cliente'}</h2></div>
            <button type="button" class="opt__x" data-x aria-label="Cerrar">×</button></header>
          <div class="dlg__body grid">
            <label class="field">Nombre y apellido<input name="name" required minlength="2" maxlength="80" value="${esc(d.name)}"></label>
            <div class="grid" style="grid-template-columns:1fr 1fr">
              <label class="field">Teléfono / WhatsApp<input name="phone" required minlength="6" maxlength="30" inputmode="tel" value="${esc(d.phone)}"></label>
              <label class="field">Correo<input name="email" type="email" maxlength="120" value="${esc(d.email || '')}"></label>
            </div>
            <div class="grid" style="grid-template-columns:1fr 1.4fr 1fr">
              <label class="field">Día<select name="birth_day"><option value="">—</option>${Array.from({ length: 31 }, (_, k) => `<option ${d.birth_day === k + 1 ? 'selected' : ''}>${k + 1}</option>`).join('')}</select></label>
              <label class="field">Mes<select name="birth_month"><option value="">—</option>${MONTHS.map((m, k) => `<option value="${k + 1}" ${d.birth_month === k + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
              <label class="field">Año <small class="muted" style="letter-spacing:0;text-transform:none">(opcional)</small><input name="birth_year" inputmode="numeric" maxlength="4" value="${d.birth_year || ''}" placeholder="aaaa"></label>
            </div>
            <label class="field">Notas<textarea name="notes" rows="2" maxlength="500" placeholder="Le gusta el Malbec, mesa junto a la ventana…">${esc(d.notes || '')}</textarea></label>
            <p class="opt__err" id="cliErr"></p>
          </div>
          <footer class="dlg__foot">
            ${c && manage ? '<button type="button" class="btn btn--danger" data-del style="margin-right:auto">Eliminar</button>' : ''}
            <button type="button" class="btn btn--line" data-x>Cancelar</button>${manage ? '<button type="submit" class="btn">Guardar</button>' : ''}</footer>
        </form>`;
      const f = $('#cliForm', cliDlg);
      cliDlg.onclick = async e => {
        if (e.target === cliDlg || e.target.closest('[data-x]')) cliDlg.close();
        if (e.target.closest('[data-del]')) {
          if (!(await confirmDialog(`¿Eliminar a ${c.name} de la lista de clientes? (Sus reservas no se borran.)`, { title: 'Eliminar cliente', confirmLabel: 'Eliminar', cancelLabel: 'Cancelar' }))) return;
          const { error } = await sb.from('customers').delete().eq('id', c.id);
          if (error) return toast('No se pudo eliminar.', true);
          toast('Cliente eliminado.'); cliDlg.close(); load();
        }
      };
      f.onsubmit = async e => {
        e.preventDefault();
        const err = $('#cliErr', cliDlg); err.textContent = '';
        const day = +f.birth_day.value || null, mon = +f.birth_month.value || null, yr = +f.birth_year.value || null;
        if (f.elements.name.value.trim().length < 2) { err.textContent = 'Poné el nombre.'; return; }
        if (f.phone.value.replace(/\D/g, '').length < 6) { err.textContent = 'Revisá el teléfono.'; return; }
        if (!!day !== !!mon) { err.textContent = 'Completá día y mes del cumpleaños (o dejá los dos vacíos).'; return; }
        if (day && new Date(2000, mon - 1, day).getMonth() !== mon - 1) { err.textContent = 'Esa fecha no existe.'; return; }
        if (yr && (yr < 1900 || yr > Y || !day)) { err.textContent = 'Revisá el año.'; return; }
        const row = { name: f.elements.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim() || null,
          birth_day: day, birth_month: mon, birth_year: yr, notes: f.notes.value.trim() || null };
        const { error } = c ? await sb.from('customers').update(row).eq('id', c.id)
          : await sb.from('customers').insert({ ...row, restaurant_id: ctx.rid, source: 'admin' });
        if (error) { err.textContent = error.code === '23505' ? 'Ya hay un cliente con ese teléfono.' : 'No se pudo guardar.'; return; }
        toast(c ? 'Cliente actualizado.' : 'Cliente agregado.'); cliDlg.close(); load();
      };
      cliDlg.showModal();
      setTimeout(() => f.elements.name.focus(), 50);
    };

    /* ---------- eventos ---------- */
    $('#cfgMsg')?.addEventListener('click', openMsg);
    $('#addCli')?.addEventListener('click', () => openCli());
    $('#csv')?.addEventListener('click', () => downloadCSV(`cumpleanos-${isoDay()}.csv`, [['Nombre', 'Teléfono', 'Correo', 'Día', 'Mes', 'Año', 'Próximo', 'Saludado ' + Y, 'Notas'],
      ...customers.map(c => { const i = info(c); return [c.name, c.phone, c.email, c.birth_day, c.birth_month, c.birth_year, i ? isoDay(i.next) : '', isGreeted(c, Y) ? 'sí' : '', c.notes]; })]));
    $('#tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b) return;
      tab = b.dataset.t; month = null; $$('#tabs button').forEach(x => x.setAttribute('aria-pressed', x === b)); drawMonths(); drawList();
    });
    $('#search').oninput = debounce(e => { q = e.target.value.trim(); drawList(); }, 150);
    app.addEventListener('click', async e => {
      const m = e.target.closest('[data-month]');
      if (m) { month = m.dataset.month === 'clear' || +m.dataset.month === month ? null : +m.dataset.month; drawMonths(); drawList(); return; }
      const wa = e.target.closest('[data-wa]');
      if (wa && !wa.dataset.ask) { if (canGreet && !isGreeted({ id: +wa.dataset.wa }, +wa.dataset.year)) setGreeted(+wa.dataset.wa, +wa.dataset.year, true); return; }
      const g = e.target.closest('[data-greet]');
      if (g) { setGreeted(+g.dataset.greet, +g.dataset.year, g.getAttribute('aria-pressed') !== 'true', 'en persona'); return; }
      const cp = e.target.closest('[data-copy]');
      if (cp) {
        const c = customers.find(x => x.id === +cp.dataset.copy);
        try { await navigator.clipboard.writeText(fill(msgCfg().message, c, info(c))); toast('Mensaje copiado.'); } catch (err) { toast('No se pudo copiar.', true); }
        return;
      }
      const ed = e.target.closest('[data-edit]');
      if (ed) openCli(customers.find(x => x.id === +ed.dataset.edit));
    });

    await load();
    const ch = sb.channel('cumples')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reservations', filter: `restaurant_id=eq.${ctx.rid}` }, debounce(load, 800))
      .subscribe();
    onLeave(() => sb.removeChannel(ch));
  }
});
