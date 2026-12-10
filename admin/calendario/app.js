import { boot, ctx, sb, can, hasPermission, $, $$, esc, toast, isoDay, debounce, ROLE_LABEL, confirmDialog } from '../assets/admin.js';
import '../../assets/js/fechas.js';                               // window.PenacchiFechas (feriados, festivos, comerciales)

const F = window.PenacchiFechas;
const KIND = {
  block:   { label: 'Fecha bloqueada', short: 'Bloqueo', hint: 'Nadie puede reservar ese día desde la web.' },
  special: { label: 'Fecha especial',  short: 'Especial', hint: 'Se destaca con color (evento, menú especial, show…).' },
  note:    { label: 'Nota',            short: 'Nota', hint: 'Recordatorio interno para el equipo.' }
};
const SWATCHES = ['#9A7420', '#7a2b3a', '#4d6b3a', '#2f5d6b', '#b5651d', '#6b4c8a', '#c45c52', '#181310'];
const ROLES = ['owner', 'admin', 'staff', 'kitchen'];
const TEMPLATES = {
  block: [
    { group: 'Feriados y cierres', items: [
      { title: 'Cerrado por feriado', message: 'Por el feriado, el restaurante permanecerá cerrado. ¡Te esperamos otro día!', is_public: true },
      { title: 'Cerrado por feriado puente', message: 'No abrimos durante el feriado puente. ¡Volvemos pronto!', is_public: true },
      { title: 'Vacaciones del equipo', message: 'El restaurante permanecerá cerrado por vacaciones. ¡Gracias por acompañarnos!', is_public: true },
      { title: 'Descanso del equipo', message: 'Hoy el equipo descansa. Retomamos la atención próximamente.', is_public: true }
    ] },
    { group: 'Operación y eventos', items: [
      { title: 'Pre-inauguración', message: 'Estamos preparando la apertura. Todavía no tomamos reservas para este día. ¡Muy pronto te esperamos!', is_public: true },
      { title: 'Mantenimiento del local', message: 'No tomamos reservas por tareas de mantenimiento. Gracias por tu comprensión.', is_public: true },
      { title: 'Fumigación', message: 'El restaurante permanecerá cerrado por tareas de fumigación.', is_public: true },
      { title: 'Evento privado', message: 'El restaurante estará reservado para un evento privado. ¡Te esperamos otro día!', is_public: true },
      { title: 'Capacitación del equipo', message: 'No habrá atención por una capacitación interna del equipo.', is_public: true },
      { title: 'Cierre excepcional', message: 'Por un imprevisto, hoy no podremos recibir reservas. Disculpá las molestias.', is_public: true }
    ] }
  ],
  special: [
    { group: 'Celebraciones', items: [
      { title: 'Cena de San Valentín', message: 'Celebrá San Valentín con nuestro menú especial. Consultanos por disponibilidad.', color: '#7a2b3a' },
      { title: 'Día de la Madre', message: 'Festejá el Día de la Madre con una propuesta especial. Reservá tu mesa.', color: '#c45c52' },
      { title: 'Día del Padre', message: 'Celebrá el Día del Padre con nosotros. Reservá con anticipación.', color: '#2f5d6b' },
      { title: 'Día del Amigo', message: 'Juntate con tus amigos y celebrá con una propuesta especial.', color: '#6b4c8a' },
      { title: 'Aniversario del restaurante', message: 'Celebramos un nuevo aniversario con ustedes. ¡Gracias por acompañarnos!', color: '#9A7420' },
      { title: 'Noche de Navidad', message: 'Celebrá Navidad con nuestro menú especial. Consultá disponibilidad y detalles.', color: '#4d6b3a' },
      { title: 'Cena de Año Nuevo', message: 'Recibí el Año Nuevo con una propuesta especial. Reservá tu lugar.', color: '#9A7420' }
    ] },
    { group: 'Experiencias y propuestas', items: [
      { title: 'Menú degustación', message: 'Probá nuestro menú degustación por pasos. Consultanos por el menú y las reservas.', color: '#6b4c8a' },
      { title: 'Menú de temporada', message: 'Descubrí los sabores de temporada en nuestra propuesta especial.', color: '#4d6b3a' },
      { title: 'Noche de música en vivo', message: 'Disfrutá una noche especial con música en vivo. Reservá tu mesa.', color: '#2f5d6b' },
      { title: 'Noche temática', message: 'Te esperamos para una noche temática con platos y detalles especiales.', color: '#b5651d' },
      { title: 'Brunch especial', message: 'Disfrutá nuestro brunch especial. Consultá horarios y disponibilidad.', color: '#b5651d' },
      { title: 'Horario especial', message: 'Ese día tendremos una propuesta y un horario de atención especiales.', color: '#9A7420' }
    ] }
  ],
  note: [
    { group: 'Equipo y coordinación', items: [
      { title: 'Reunión de equipo', message: 'Coordinar horarios, temas a tratar y responsables de la reunión.', roles: ['owner', 'admin', 'staff', 'kitchen'] },
      { title: 'Capacitación del equipo', message: 'Preparar materiales y confirmar quiénes participan.', roles: ['owner', 'admin', 'staff', 'kitchen'] },
      { title: 'Organizar turnos', message: 'Revisar disponibilidad y confirmar la cobertura de cada turno.', roles: ['owner', 'admin', 'staff'] },
      { title: 'Preparar el salón', message: 'Revisar distribución de mesas, limpieza y detalles antes del servicio.', roles: ['owner', 'admin', 'staff'] },
      { title: 'Preparar la cocina', message: 'Revisar mise en place, equipos y coordinación de cocina.', roles: ['owner', 'admin', 'kitchen'] }
    ] },
    { group: 'Preparación y seguimiento', items: [
      { title: 'Confirmar proveedor', message: 'Contactar al proveedor y confirmar horario y productos de entrega.', roles: ['owner', 'admin', 'kitchen'] },
      { title: 'Revisar stock', message: 'Controlar existencias y dejar listo el pedido de reposición.', roles: ['owner', 'admin', 'kitchen'] },
      { title: 'Confirmar reserva especial', message: 'Confirmar cantidad de personas, horario y requerimientos del cliente.', roles: ['owner', 'admin', 'staff'] },
      { title: 'Preparar torta o celebración', message: 'Confirmar pedido, dedicatoria y momento de entrega durante el servicio.', roles: ['owner', 'admin', 'staff', 'kitchen'] },
      { title: 'Revisar mantenimiento', message: 'Verificar tareas pendientes del local y confirmar que estén resueltas.', roles: ['owner', 'admin'] },
      { title: 'Comprar decoración', message: 'Preparar la decoración y dejarla lista antes de la fecha.', roles: ['owner', 'admin', 'staff'] },
      { title: 'Seguimiento de evento', message: 'Confirmar detalles, responsables y necesidades para el evento.', roles: ['owner', 'admin', 'staff', 'kitchen'] }
    ] }
  ]
};
const templatePicker = (kind, id, emptyLabel) => `
  <div class="calx__template-picker" data-template-picker data-kind="${kind}">
    <input type="hidden" name="template" value="">
    <button class="calx__template-trigger" type="button" data-template-toggle aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}">
      <span data-template-label>${esc(emptyLabel)}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
    </button>
    <div class="calx__template-menu" id="${id}" role="listbox" aria-label="${esc(emptyLabel)}" hidden>
      ${TEMPLATES[kind].map((group, groupIndex) => `
        <div class="calx__template-group" role="group" aria-label="${esc(group.group)}">
          <span class="calx__template-group-title">${esc(group.group)}</span>
          ${group.items.map((t, itemIndex) => `
            <button type="button" class="calx__template-option" role="option" aria-selected="false" data-template-option="${groupIndex}:${itemIndex}">
              <strong>${esc(t.title)}</strong><small>${esc(t.message)}</small>
            </button>`).join('')}
        </div>`).join('')}
    </div>
  </div>`;
const templateAt = (kind, key) => {
  if (!key) return null;
  const [groupIndex, itemIndex] = key.split(':').map(Number);
  return TEMPLATES[kind][groupIndex]?.items[itemIndex];
};
const pad = n => String(n).padStart(2, '0');
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dOf = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const longDate = s => cap(dOf(s).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }));
const shortRange = (a, b) => a === b ? dOf(a).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })
  : `${dOf(a).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })} → ${dOf(b).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })}`;

boot({
  page: 'calendario',
  title: 'Calendario',
  subtitle: 'Consultá el calendario por <strong>mes</strong>, <strong>semana</strong> o <strong>día</strong>, en modo interno o como lo ve el cliente al reservar.',
  actions: () => `<div class="tabs" id="mode" role="tablist">
      ${hasPermission('calendario.internal.view') ? '<button aria-pressed="true" data-m="internal">Interno</button>' : ''}
      ${hasPermission('calendario.web.view') ? `<button aria-pressed="${hasPermission('calendario.internal.view') ? 'false' : 'true'}" data-m="public">Web pública</button>` : ''}
    </div>
    ${hasPermission('calendario.internal.manage') || hasPermission('calendario.web.manage') || hasPermission('calendario.note') ? '<button class="btn btn--sm" id="add" type="button">+ Nueva</button>' : ''}`,
  async render(app, { onLeave }) {
    const manageInternal = hasPermission('calendario.internal.manage');
    const manageWeb = hasPermission('calendario.web.manage');
    const canNote = hasPermission('calendario.note');
    const seesInternal = hasPermission('calendario.internal.view');
    const seesBirthdays = hasPermission('birthdays.view');
    const seesReservations = hasPermission('reservas.view');
    const canCreateEntries = manageWeb || manageInternal || canNote;
    // Selección múltiple: en la vista interna con cualquier permiso de carga; en la web, solo con el permiso web
    const canSelect = () => mode === 'public' ? manageWeb : canCreateEntries;
    let mode = seesInternal ? 'internal' : 'public', calendarView = 'month', view = new Date(), sel = isoDay(), entries = [], births = [], resCount = {}, settings = {};
    let selectionMode = false;
    const selectedDates = new Set();
    let pressTimer = 0, suppressClickDate = null;
    view = new Date(view.getFullYear(), view.getMonth(), 1);

    // Qué se muestra en la vista interna: preferencia de cada persona (en este navegador)
    const LS_KEY = 'adm-cal-show';
    let showIn = { holidays: true, festive: true, commercial: false, birthdays: true, reservations: true, notes: true };
    try { Object.assign(showIn, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) {}
    const showPub = () => ({ holidays: false, festive: false, commercial: false, ...(settings.calendar?.public || {}) });
    const show = () => mode === 'public' ? showPub() : showIn;
    const closeTemplatePickers = except => $$('.calx__template-picker', app).forEach(picker => {
      if (picker === except) return;
      picker.querySelector('.calx__template-menu').hidden = true;
      picker.querySelector('[data-template-toggle]').setAttribute('aria-expanded', 'false');
    });
    const toggleTemplatePicker = picker => {
      const menu = picker.querySelector('.calx__template-menu');
      const opening = menu.hidden;
      closeTemplatePickers(picker);
      menu.hidden = !opening;
      picker.querySelector('[data-template-toggle]').setAttribute('aria-expanded', String(opening));
    };
    const chooseTemplate = (picker, key) => {
      const template = templateAt(picker.dataset.kind, key);
      if (!template) return null;
      picker.querySelector('[name="template"]').value = key;
      picker.querySelector('[data-template-label]').textContent = template.title;
      picker.querySelectorAll('[data-template-option]').forEach(option => {
        option.setAttribute('aria-selected', String(option.dataset.templateOption === key));
      });
      picker.querySelector('.calx__template-menu').hidden = true;
      picker.querySelector('[data-template-toggle]').setAttribute('aria-expanded', 'false');
      return template;
    };

    app.innerHTML = `
      <div class="calx">
        <section class="card calx__main">
          <p class="calx__banner" id="pubBanner" hidden>Vista previa de la web: así ve el calendario un cliente al reservar. Solo aparecen los <strong>bloqueos</strong>, las <strong>fechas especiales públicas</strong> y lo que marques en “Mostrar en la web”.</p>
          <header class="calx__head">
            <div class="calx__nav">
              <button class="opt__x" type="button" data-nav="-1" aria-label="Período anterior">‹</button>
              <h2 id="calTitle"></h2>
              <button class="opt__x" type="button" data-nav="1" aria-label="Período siguiente">›</button>
            </div>
            <div class="calx__toolbar">
              <div class="tabs" id="calendarView" role="tablist" aria-label="Tipo de vista">
                <button type="button" data-view="month" aria-pressed="true">Mes</button>
                <button type="button" data-view="week" aria-pressed="false">Semana</button>
                <button type="button" data-view="day" aria-pressed="false">Día</button>
              </div>
              <button class="btn btn--line btn--sm" type="button" data-nav="0">Hoy</button>
            </div>
          </header>
          <div class="calx__multi" id="multiActions" hidden></div>
          <div class="calx__week">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => `<span>${d}</span>`).join('')}</div>
          <div class="calx__grid" id="calGrid"></div>
        </section>
        <aside class="calx__side">
          <section class="card calx__show">
            <h2 id="showTitle">Mostrar</h2>
            <div id="showChecks"></div>
            <p class="muted calx__showhint" id="showHint"></p>
          </section>
          <section class="card calx__day" id="dayCard"></section>
          <section class="card calx__next"><h2>Próximas fechas</h2><div id="nextList"></div></section>
        </aside>
      </div>
      <dialog class="dlg dlg--narrow" id="entryDlg" aria-labelledby="entryTitle"></dialog>`;

    /* ---------- datos ---------- */
    const visible = e => mode === 'public'
      ? e.kind === 'block' || (e.kind === 'special' && e.is_public)
      : seesInternal && ((ctx.role === 'owner' && !ctx.viewAs) || e.roles.includes(ctx.role) || e.created_by === ctx.uid);
    const load = async () => {
      const from = isoOf(new Date(view.getFullYear(), view.getMonth() - 1, 1));
      const to = isoOf(new Date(view.getFullYear(), view.getMonth() + 3, 0));
      const [e, s, c, r] = await Promise.all([
        sb.from('calendar_entries').select('*').eq('restaurant_id', ctx.rid).lte('date_from', to).gte('date_to', isoDay(new Date(Date.now() - 400 * 864e5))).order('date_from'),
        sb.from('restaurants').select('settings').eq('id', ctx.rid).single(),
        seesBirthdays ? sb.from('customers').select('id,name,birth_day,birth_month,birth_year').eq('restaurant_id', ctx.rid).not('birth_month', 'is', null) : { data: [] },
        seesReservations ? sb.from('reservations').select('date,people').eq('restaurant_id', ctx.rid).gte('date', from).lte('date', to).neq('status', 'cancelada') : { data: [] }
      ]);
      if (e.error) return toast('No se pudo cargar el calendario.', true);
      entries = (e.data || []).filter(visible);
      settings = s.data?.settings || {};
      births = c.data || [];
      resCount = {};
      (r.data || []).forEach(x => { const k = resCount[x.date] ||= { n: 0, p: 0 }; k.n++; k.p += x.people; });
      draw();
    };

    /* Todo lo que cae en un día, según la vista y los filtros */
    const itemsOf = iso => {
      const sh = show(), out = [];
      entries.filter(e => e.date_from <= iso && e.date_to >= iso).forEach(e => {
        if (mode === 'public' && !(e.kind === 'block' || (e.kind === 'special' && e.is_public))) return;
        if (mode === 'internal' && e.kind === 'note' && !showIn.notes) return;
        out.push({ type: e.kind, entry: e, title: mode === 'public' && e.kind === 'block' && !e.is_public ? 'No disponible' : e.title, color: e.kind === 'block' ? '#9b2c1c' : e.color || (e.kind === 'note' ? '#87837C' : '#9A7420') });
      });
      const cats = Object.keys(F.CATS).filter(k => sh[k]);
      if (cats.length) F.between(iso, iso, cats).forEach(f => out.push({ type: f.cat, title: f.title, color: F.CATS[f.cat].color }));
      if (mode === 'internal') {
        const d = dOf(iso);
        if (seesBirthdays && showIn.birthdays) births.filter(b => b.birth_day === d.getDate() && b.birth_month === d.getMonth() + 1)
          .forEach(b => out.push({ type: 'birthday', title: `Cumple de ${b.name.split(' ')[0]}`, color: '#b5651d', who: b }));
        if (seesReservations && showIn.reservations && resCount[iso]) out.push({ type: 'res', title: `${resCount[iso].n} reserva${resCount[iso].n > 1 ? 's' : ''} · ${resCount[iso].p} pers.`, color: '#181310' });
      }
      const order = { block: 0, special: 1, holidays: 2, festive: 3, commercial: 4, birthday: 5, note: 6, res: 7 };
      return out.sort((a, b) => order[a.type] - order[b.type]);
    };

    /* ---------- dibujo ---------- */
    const draw = () => { drawGrid(); drawChecks(); drawDay(); drawNext(); };

    const drawGrid = () => {
      const y = view.getFullYear(), m = view.getMonth();
      const startOfWeek = date => {
        const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        start.setDate(start.getDate() - (start.getDay() + 6) % 7);
        return start;
      };
      let days, start;
      if (calendarView === 'month') {
        $('#calTitle').textContent = cap(view.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }));
        const lead = (new Date(y, m, 1).getDay() + 6) % 7;
        start = new Date(y, m, 1 - lead);
        days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
        $('.calx__week').innerHTML = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => `<span>${d}</span>`).join('');
        $('.calx__week').hidden = false;
      } else if (calendarView === 'week') {
        start = startOfWeek(dOf(sel));
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
        const startLabel = start.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
        const endLabel = end.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
        $('#calTitle').textContent = `${cap(startLabel)} – ${endLabel} ${end.getFullYear()}`;
        days = Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
        $('.calx__week').innerHTML = days.map(d => `<span>${cap(d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' }))}</span>`).join('');
        $('.calx__week').hidden = false;
      } else {
        start = dOf(sel);
        $('#calTitle').textContent = longDate(sel);
        days = [start];
        $('.calx__week').hidden = true;
      }
      const today = isoDay();
      let html = '';
      for (const d of days) {
        const iso = isoOf(d);
        const its = itemsOf(iso), blocked = its.some(x => x.type === 'block'), special = its.find(x => x.type === 'special');
        const limit = calendarView === 'month' ? 3 : 10;
        const selected = selectedDates.has(iso);
        html += `<button type="button" class="calx__cell${calendarView === 'month' && d.getMonth() !== m ? ' is-out' : ''}${calendarView === 'day' ? ' is-day' : ''}${iso === today ? ' is-today' : ''}${iso === sel ? ' is-sel' : ''}${selected ? ' is-multi-selected' : ''}${blocked ? ' is-blocked' : ''}"
          data-d="${iso}" ${special ? `style="--c:${special.color}"` : ''} aria-pressed="${selected}" aria-label="${longDate(iso)}${its.length ? `: ${esc(its.map(x => x.title).join(', '))}` : ''}">
          <span class="calx__num">${d.getDate()}</span>
          <span class="calx__items">${its.slice(0, limit).map(x => `<span class="calx__it calx__it--${x.type}" style="--c:${x.color}">${esc(x.title)}</span>`).join('')}
          ${its.length > limit ? `<span class="calx__more">+${its.length - limit} más</span>` : ''}</span>
        </button>`;
      }
      $('#calGrid').className = `calx__grid calx__grid--${calendarView}`;
      $('#calGrid').innerHTML = html;
      $('#pubBanner').hidden = mode !== 'public';
      const multiActions = $('#multiActions');
      const count = selectedDates.size;
      multiActions.hidden = !canSelect() || !count;
      multiActions.innerHTML = canSelect() && count ? `
        <span>${count} ${count === 1 ? 'fecha seleccionada' : 'fechas seleccionadas'}</span>
        <small>PC: Shift+clic inicia · Ctrl+clic agrega o quita. iPhone: mantené pulsada una fecha y tocá las demás.</small>
        <button class="btn btn--line btn--sm" type="button" data-create-selected>Crear en estas fechas</button>
        <button class="btn btn--line btn--sm" type="button" data-clear-selected>Limpiar selección</button>` : '';
    };

    const CHECKS_IN = [['holidays', 'Feriados'], ['festive', 'Días festivos'], ['commercial', 'Días comerciales'],
      ...(seesBirthdays ? [['birthdays', 'Cumpleaños de clientes']] : []),
      ...(seesReservations ? [['reservations', 'Reservas del día']] : []), ['notes', 'Notas']];
    const CHECKS_PUB = [['holidays', 'Feriados'], ['festive', 'Días festivos'], ['commercial', 'Días comerciales']];
    const drawChecks = () => {
      const pub = mode === 'public', list = pub ? CHECKS_PUB : CHECKS_IN, sh = show();
      $('#showTitle').textContent = pub ? 'Mostrar en la web' : 'Mostrar';
      $('#showChecks').innerHTML = list.map(([k, label]) => {
        const color = F.CATS[k]?.color || { birthdays: '#b5651d', reservations: '#181310', notes: '#87837C' }[k];
        return `<label class="check"><input type="checkbox" data-show="${k}" ${sh[k] ? 'checked' : ''} ${pub && !manageWeb ? 'disabled' : ''}>
          <span class="check__box"></span><span class="check__dot" style="--c:${color}"></span>${label}</label>`;
      }).join('');
      $('#showHint').textContent = pub
        ? (manageWeb ? 'Se guarda para todos: es lo que ven los clientes en el selector de fecha.' : 'Solo quien administra el calendario web puede cambiarlo.')
        : 'Solo cambia tu vista. Los feriados puente que fije el Gobierno cargalos como fecha especial.';
    };

    const roleTags = e => ROLES.every(r => e.roles.includes(r)) ? 'Todo el equipo' : ['owner', ...e.roles.filter(r => r !== 'owner')].map(r => ROLE_LABEL[r]).join(' · ');
    const canEdit = e => e.kind === 'note'
      ? canNote && e.created_by === ctx.uid
      : (e.kind === 'block' || e.is_public ? manageWeb : manageInternal);
    const drawDay = () => {
      const its = itemsOf(sel);
      $('#dayCard').innerHTML = `
        <h2>${longDate(sel)}</h2>
        ${its.length ? `<ul class="calx__list">${its.map(x => {
          const e = x.entry;
          return `<li class="calx__li calx__li--${x.type}" style="--c:${x.color}">
            <div><strong>${esc(x.title)}</strong>
              <small>${e ? `${KIND[e.kind].short}${e.date_from !== e.date_to ? ` · ${shortRange(e.date_from, e.date_to)}` : ''} · ${e.kind === 'note' ? 'Interna' : e.is_public ? 'Visible en la web' : e.kind === 'block' ? 'Bloquea la web (sin motivo)' : 'Solo interna'} · Ven: ${roleTags(e)}`
                : { holidays: 'Feriado nacional', festive: 'Día festivo', commercial: 'Fecha comercial', birthday: x.who?.birth_year ? `Cumple ${dOf(sel).getFullYear() - x.who.birth_year}` : 'Cliente', res: 'Reservas' }[x.type] || ''}</small>
              ${e?.message && (mode === 'internal' || e.is_public) ? `<p>${esc(e.message)}</p>` : ''}</div>
            ${e && canEdit(e) ? `<button type="button" class="btn btn--line btn--sm" data-edit="${e.id}">Editar</button>` : ''}
            ${x.type === 'res' ? `<a class="btn btn--line btn--sm" href="../reservas/">Ver</a>` : ''}
            ${x.type === 'birthday' ? `<a class="btn btn--line btn--sm" href="../birthdays/">Ver</a>` : ''}
          </li>`;
        }).join('')}</ul>` : '<p class="muted calx__empty">Nada cargado para este día.</p>'}
        ${mode === 'internal' && canNote ? `
        <form class="calx__note" id="quickNote">
          <div class="calx__quick-template"><span>Plantilla de nota (opcional)</span>${templatePicker('note', 'quickNoteTemplates', 'Elegí una plantilla')}</div>
          <div class="calx__note-actions"><input class="input" name="title" maxlength="80" placeholder="Dejar una nota para este día…" required>
            <button class="btn btn--sm" type="submit">Anotar</button></div>
        </form>` : ''}
        ${mode === 'internal' && (manageWeb || manageInternal) ? `<div class="calx__dayacts">
          ${manageWeb ? '<button type="button" class="btn btn--line btn--sm" data-new="block">Bloquear este día</button>' : ''}
          ${manageInternal ? '<button type="button" class="btn btn--line btn--sm" data-new="special">Marcar como especial</button>' : ''}
        </div>` : ''}`;
    };

    const drawNext = () => {
      const today = isoDay(), lim = isoOf(new Date(Date.now() + 120 * 864e5));
      const list = entries.filter(e => e.date_to >= today && e.date_from <= lim && (mode === 'internal' || e.kind === 'block' || e.is_public)).slice(0, 10);
      $('#nextList').innerHTML = list.length ? `<ul class="calx__next">${list.map(e => `
        <li><button type="button" data-goto="${e.date_from}" style="--c:${e.kind === 'block' ? '#9b2c1c' : e.color || '#87837C'}">
          <span class="calx__nextd">${shortRange(e.date_from, e.date_to)}</span><span>${esc(e.title)}</span><em>${KIND[e.kind].short}${e.is_public ? ' · web' : ''}</em></button></li>`).join('')}</ul>`
        : '<p class="muted">No hay fechas cargadas en los próximos meses.</p>';
    };

    /* ---------- editor ---------- */
    const dlg = $('#entryDlg');
    const openEditor = (e = null, preset = {}) => {
      const kinds = mode === 'public'
        ? (manageWeb ? ['block', 'special'] : [])
        : [...(manageWeb ? ['block'] : []), ...(manageInternal ? ['special'] : []), ...(manageInternal || canNote ? ['note'] : [])];
      if (e && !canEdit(e)) return;
      if (!e && !kinds.length) return;
      const defaultKind = preset.kind || (mode === 'public' ? 'special' : manageInternal ? 'special' : kinds[0]);
      const dates = e ? [] : (preset.dates || [...selectedDates].sort());
      const d = e || { kind: defaultKind, date_from: dates[0] || sel, date_to: dates.length ? dates[0] : sel, title: '', message: '', color: '#9A7420', is_public: manageWeb && (defaultKind === 'block' || defaultKind === 'special'), roles: [...ROLES] };
      dlg.innerHTML = `
        <form class="dlg__box" id="entryForm" novalidate>
          <header class="dlg__head">
            <div><p class="muted dlg__eyebrow">${e ? 'Editar' : 'Nueva'}</p><h2 id="entryTitle">${KIND[d.kind].label}</h2></div>
            <button type="button" class="opt__x" data-x aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body calx__form">
            <div class="seg" role="radiogroup" aria-label="Tipo">${kinds.map(k => `
              <label><input type="radio" name="kind" value="${k}" ${d.kind === k ? 'checked' : ''}><span>${KIND[k].label}</span></label>`).join('')}</div>
            <p class="muted calx__kindhint" id="kindHint">${KIND[d.kind].hint}</p>
            ${e ? '' : `<div class="field" id="templateField"><span>Plantillas para ${KIND[d.kind].label.toLowerCase()}</span>
              ${templatePicker(d.kind, 'entryTemplates', 'Elegí una plantilla')}</div>`}
            <label class="field">Título<input name="title" required maxlength="80" value="${esc(d.title)}" placeholder="Ej.: Cena de San Valentín"></label>
            ${dates.length ? `<p class="calx__multi-hint">Se creará una entrada independiente en cada una de las ${dates.length} fechas seleccionadas.</p>` : ''}
            <div class="grid calx__dates" ${dates.length ? 'hidden' : ''}>
              <label class="field">Desde<input name="date_from" type="date" required value="${d.date_from}"></label>
              <label class="field">Hasta<input name="date_to" type="date" required value="${d.date_to}"></label>
            </div>
            <label class="field"><span id="msgLabel">Mensaje</span><textarea name="message" rows="3" maxlength="400" placeholder="Opcional">${esc(d.message || '')}</textarea></label>
            <div class="field" id="colorField">Color
              <div class="swatches">${SWATCHES.map(c => `<label><input type="radio" name="color" value="${c}" ${d.color === c ? 'checked' : ''}><span style="--c:${c}"></span></label>`).join('')}
                <label class="swatches__custom" title="Otro color"><input type="color" name="color_custom" value="${SWATCHES.includes(d.color) ? '#9A7420' : d.color || '#9A7420'}"><span>Otro</span></label></div>
            </div>
            <label class="toggle" id="pubField"><span class="switch"><input type="checkbox" name="is_public" ${d.is_public ? 'checked' : ''}><span></span></span>
              <span><strong id="pubLabel">Visible en la web</strong><small id="pubHint"></small></span></label>
            <fieldset class="field calx__roles"><legend>Quién lo ve en el panel</legend>
              <div>${ROLES.map(r => `<label class="check"><input type="checkbox" name="roles" value="${r}" ${r === 'owner' || d.roles.includes(r) ? 'checked' : ''} ${r === 'owner' ? 'disabled' : ''}><span class="check__box"></span>${ROLE_LABEL[r]}</label>`).join('')}</div>
              <small class="muted">El dueño ve todo siempre.</small>
            </fieldset>
            <p class="opt__err" id="entryErr"></p>
          </div>
          <footer class="dlg__foot">
            ${e && canEdit(e) ? '<button type="button" class="btn btn--danger" data-del style="margin-right:auto">Eliminar</button>' : ''}
            <button type="button" class="btn btn--line" data-x>Cancelar</button>
            <button type="submit" class="btn">Guardar</button>
          </footer>
        </form>`;
      const f = $('#entryForm', dlg);
      const sync = () => {
        const k = f.kind.value || 'note';
        $('#entryTitle', dlg).textContent = KIND[k].label;
        $('#kindHint', dlg).textContent = KIND[k].hint;
        $('#colorField', dlg).hidden = k === 'block';
        $('#pubField', dlg).hidden = k === 'note' || !manageWeb;
        $('#msgLabel', dlg).textContent = k === 'block' ? 'Mensaje para el cliente (si es visible)' : k === 'special' ? 'Detalle (se muestra al elegir el día)' : 'Detalle';
        $('#pubLabel', dlg).textContent = k === 'block' ? 'Mostrar el motivo en la web' : 'Visible en la web';
        $('#pubHint', dlg).textContent = k === 'block'
          ? 'El día queda bloqueado igual. Apagado: el cliente solo ve "No disponible".'
          : 'Aparece destacado en el calendario de reservas, con su color y detalle.';
      };
      f.addEventListener('change', e2 => {
        if (e2.target.name === 'kind' && f.elements.template) {
          $('#templateField', dlg).innerHTML = `<span>Plantillas para ${KIND[f.kind.value].label.toLowerCase()}</span>
            ${templatePicker(f.kind.value, 'entryTemplates', 'Elegí una plantilla')}`;
        }
        if (e2.target.name === 'color_custom') { $$('input[name="color"]', f).forEach(r => { r.checked = false; }); }
        if (e2.target.name === 'date_from' && f.date_to.value < f.date_from.value) f.date_to.value = f.date_from.value;
        sync();
      });
      f.color_custom.addEventListener('input', () => $$('input[name="color"]', f).forEach(r => { r.checked = false; }));
      sync();
      dlg.onclick = async ev => {
        if (ev.target === dlg || ev.target.closest('[data-x]')) dlg.close();
        if (ev.target.closest('[data-del]')) {
          if (!(await confirmDialog(`¿Eliminar "${e.title}"?`, { title: 'Eliminar fecha', confirmLabel: 'Eliminar', cancelLabel: 'Cancelar' }))) return;
          const { error } = await sb.from('calendar_entries').delete().eq('id', e.id);
          if (error) return toast('No se pudo eliminar.', true);
          toast('Eliminado.'); dlg.close(); load();
        }
      };
      f.onsubmit = async ev => {
        ev.preventDefault();
        const err = $('#entryErr', dlg); err.textContent = '';
        const kind = f.kind.value;
        if (!f.elements.title.value.trim()) { err.textContent = 'Poné un título.'; f.elements.title.focus(); return; }
        if (!dates.length && (!f.date_from.value || !f.date_to.value || f.date_to.value < f.date_from.value)) { err.textContent = 'Revisá las fechas.'; return; }
        const roles = ['owner', ...$$('input[name="roles"]:checked:not([disabled])', f).map(x => x.value)];
        const row = {
          kind, title: f.elements.title.value.trim(), date_from: f.date_from.value, date_to: f.date_to.value,
          message: f.message.value.trim() || null,
          color: kind === 'block' ? null : (f.querySelector('input[name="color"]:checked')?.value || f.color_custom.value),
          is_public: kind !== 'note' && f.is_public.checked, roles: [...new Set(roles)]
        };
        const q = e ? sb.from('calendar_entries').update(row).eq('id', e.id)
          : sb.from('calendar_entries').insert(dates.length
            ? dates.map(date => ({ ...row, date_from: date, date_to: date, restaurant_id: ctx.rid }))
            : { ...row, restaurant_id: ctx.rid });
        const { error } = await q;
        if (error) { err.textContent = 'No se pudo guardar.'; return; }
        toast(e ? 'Cambios guardados.' : dates.length ? `${KIND[kind].label} agregada en ${dates.length} ${dates.length === 1 ? 'fecha' : 'fechas'}.` : `${KIND[kind].label} agregada.`);
        sel = dates[0] || row.date_from;
        selectedDates.clear(); selectionMode = false;
        dlg.close(); load();
      };
      dlg.showModal();
      setTimeout(() => f.elements.title.focus(), 50);
    };

    /* ---------- eventos ---------- */
    $('#mode').addEventListener('click', ev => {
      const b = ev.target.closest('[data-m]'); if (!b) return;
      mode = b.dataset.m; $$('#mode button').forEach(x => x.setAttribute('aria-pressed', x === b));
      selectedDates.clear();
      selectionMode = false;
      const add = $('#add');
      if (add) add.hidden = mode === 'public' ? !manageWeb : !(manageInternal || manageWeb || canNote);
      draw();
    });
    $('#calendarView').addEventListener('click', ev => {
      const b = ev.target.closest('[data-view]'); if (!b) return;
      calendarView = b.dataset.view;
      $$('#calendarView button').forEach(x => x.setAttribute('aria-pressed', x === b));
      drawGrid();
    });
    const add = $('#add');
    if (add) add.hidden = mode === 'public' ? !manageWeb : !(manageInternal || manageWeb || canNote);
    add?.addEventListener('click', () => openEditor());
    app.addEventListener('click', ev => {
      const picker = ev.target.closest('[data-template-picker]');
      if (!picker) closeTemplatePickers();
      const toggle = ev.target.closest('[data-template-toggle]');
      if (toggle) {
        toggleTemplatePicker(toggle.closest('[data-template-picker]'));
        return;
      }
      const option = ev.target.closest('[data-template-option]');
      if (option) {
        const selectedPicker = option.closest('[data-template-picker]');
        const template = chooseTemplate(selectedPicker, option.dataset.templateOption);
        if (!template) return;
        const quickNote = option.closest('#quickNote');
        if (quickNote) {
          quickNote.elements.title.value = template.title;
          return;
        }
        const form = option.closest('#entryForm');
        if (!form) return;
        form.elements.title.value = template.title;
        form.elements.message.value = template.message || '';
        if (template.color) {
          const swatch = form.querySelector(`input[name="color"][value="${template.color}"]`);
          if (swatch) swatch.checked = true;
          form.color_custom.value = template.color;
        }
        form.elements.is_public.checked = manageWeb && template.is_public === true;
        if (template.roles) $$('input[name="roles"]', form).forEach(r => { r.checked = template.roles.includes(r.value); });
        return;
      }
      if (ev.target.closest('[data-clear-selected]')) {
        selectedDates.clear();
        selectionMode = false;
        drawGrid();
        return;
      }
      if (ev.target.closest('[data-create-selected]')) {
        if (selectedDates.size) openEditor();
        return;
      }
      const nav = ev.target.closest('[data-nav]');
      if (nav) {
        const n = +nav.dataset.nav;
        if (!n) sel = isoDay();
        else if (calendarView === 'month') {
          const day = dOf(sel).getDate();
          view = new Date(view.getFullYear(), view.getMonth() + n, 1);
          sel = isoOf(new Date(view.getFullYear(), view.getMonth(), Math.min(day, new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate())));
        }
        else {
          const d = dOf(sel);
          d.setDate(d.getDate() + n * (calendarView === 'week' ? 7 : 1));
          sel = isoOf(d);
          view = new Date(d.getFullYear(), d.getMonth(), 1);
        }
        if (!n) {
          const d = dOf(sel);
          view = new Date(d.getFullYear(), d.getMonth(), 1);
        }
        load(); return;
      }
      const cell = ev.target.closest('.calx__cell');
      if (cell) {
        if (suppressClickDate === cell.dataset.d) {
          suppressClickDate = null;
          return;
        }
        sel = cell.dataset.d;
        if (canSelect() && (selectionMode || ev.shiftKey || ev.ctrlKey || ev.metaKey)) {
          selectionMode = true;
          if (selectedDates.has(sel)) selectedDates.delete(sel);
          else selectedDates.add(sel);
        }
        const d = dOf(sel);
        view = new Date(d.getFullYear(), d.getMonth(), 1);
        drawGrid(); drawDay(); return;
      }
      const ed = ev.target.closest('[data-edit]');
      if (ed) { openEditor(entries.find(x => x.id === +ed.dataset.edit)); return; }
      const nw = ev.target.closest('[data-new]');
      if (nw) { openEditor(null, { kind: nw.dataset.new }); return; }
      const go = ev.target.closest('[data-goto]');
      if (go) {
        selectedDates.clear(); selectionMode = false;
        sel = go.dataset.goto;
        const d = dOf(sel); view = new Date(d.getFullYear(), d.getMonth(), 1);
        drawGrid(); drawDay();
      }
    });
    app.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
      const picker = ev.target.closest('[data-template-picker]');
      if (!picker) return;
      const menu = picker.querySelector('.calx__template-menu');
      if (menu.hidden) return;
      ev.preventDefault();
      menu.hidden = true;
      picker.querySelector('[data-template-toggle]').setAttribute('aria-expanded', 'false');
      picker.querySelector('[data-template-toggle]').focus();
    });
    $('#calGrid').addEventListener('pointerdown', ev => {
      if (ev.pointerType !== 'touch' || !canSelect()) return;
      const cell = ev.target.closest('.calx__cell');
      if (!cell) return;
      clearTimeout(pressTimer);
      const date = cell.dataset.d;
      pressTimer = setTimeout(() => {
        const wasSelecting = selectionMode;
        selectionMode = true;
        selectedDates.add(date);
        sel = date;
        const d = dOf(date);
        view = new Date(d.getFullYear(), d.getMonth(), 1);
        suppressClickDate = date;
        drawGrid(); drawDay();
        if (!wasSelecting) toast('Selección activada. Tocá otras fechas para agregarlas.');
        setTimeout(() => { if (suppressClickDate === date) suppressClickDate = null; }, 800);
      }, 550);
    });
    $('#calGrid').addEventListener('pointerup', () => { clearTimeout(pressTimer); pressTimer = 0; });
    $('#calGrid').addEventListener('pointercancel', () => { clearTimeout(pressTimer); pressTimer = 0; });
    app.addEventListener('dblclick', ev => {
      const cell = ev.target.closest('.calx__cell');
      if (cell && !selectionMode && canSelect()) openEditor();
    });
    app.addEventListener('change', async ev => {
      const c = ev.target.closest('[data-show]'); if (!c) return;
      if (mode === 'internal') {
        showIn[c.dataset.show] = c.checked;
        try { localStorage.setItem(LS_KEY, JSON.stringify(showIn)); } catch (e) {}
        drawGrid(); drawDay(); return;
      }
      // vista pública: se guarda en restaurants.settings.calendar.public (lo lee la web)
      const { data } = await sb.from('restaurants').select('settings').eq('id', ctx.rid).single();
      const s = data?.settings || {};
      s.calendar = { ...(s.calendar || {}), public: { ...showPub(), ...(s.calendar?.public || {}), [c.dataset.show]: c.checked } };
      const { error } = await sb.from('restaurants').update({ settings: s }).eq('id', ctx.rid);
      if (error) { c.checked = !c.checked; return toast('No se pudo guardar.', true); }
      settings = s; toast(c.checked ? 'Ahora se muestra en la web.' : 'Ya no se muestra en la web.'); drawGrid(); drawDay();
    });
    app.addEventListener('submit', async ev => {
      if (ev.target.id !== 'quickNote') return;
      ev.preventDefault();
      const form = ev.target;
      const t = form.elements.title.value.trim(); if (!t) return;
      const template = templateAt('note', form.elements.template.value);
      const dates = [...selectedDates].sort();
      const rows = (dates.length ? dates : [sel]).map(date => ({
        restaurant_id: ctx.rid, kind: 'note', title: t, message: template?.message || null,
        date_from: date, date_to: date, is_public: false, roles: template?.roles || [...ROLES]
      }));
      const { error } = await sb.from('calendar_entries').insert(rows);
      if (error) return toast('No se pudo guardar la nota.', true);
      toast(dates.length > 1 ? `Nota guardada en ${dates.length} fechas.` : 'Nota guardada.');
      selectedDates.clear(); selectionMode = false; load();
    });

    await load();
    const ch = sb.channel('calendario')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_entries', filter: `restaurant_id=eq.${ctx.rid}` }, debounce(load, 400))
      .subscribe();
    onLeave(() => sb.removeChannel(ch));
  }
});
