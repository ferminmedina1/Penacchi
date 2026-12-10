import qrcode from 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.mjs';
import { boot, ctx, sb, $, esc, toast, siteBase, hasPermission, confirmDialog } from '../assets/admin.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O/1/I para que no se confundan al tipear
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => ALPHA[b % ALPHA.length]).join('');
const urlFor = code => `${siteBase()}?mesa=${code}`;
const svg = text => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); };

boot({
  page: 'qr',
  title: 'Mesas y QR',
  subtitle: 'Cada mesa tiene un código único. Para ubicarlas y diseñar el salón usá <a href="../salon/">Plano del salón</a>.',
  actions: () => `<button class="btn btn--line btn--sm" id="print" type="button">Imprimir QR</button>
            ${hasPermission('qr.manage') ? '<button class="btn btn--sm" id="add" type="button">+ Nueva mesa</button>' : ''}`,
  async render(app, { onLeave }) {
    const manage = hasPermission('qr.manage');
    onLeave(() => $('.print-sheet')?.remove());   // la hoja de impresión vive en <body>: se quita al salir
    let tables = [];
    const logo = new URL('../../assets/img/logo-dark.webp', location.href).href;

    const load = async () => {
      const { data, error } = await sb.from('dining_tables').select('*').eq('restaurant_id', ctx.rid).order('number');
      if (error) return toast('No se pudieron cargar las mesas.', true);
      tables = data; draw();
    };

    const draw = () => {
      app.innerHTML = `
        <p class="muted" style="margin-top:-.8rem">Dirección que abren los QR: <code>${esc(siteBase())}</code>${location.hostname === 'localhost' || location.protocol === 'file:' ? ' — ⚠ configurá <code>siteUrl</code> en config.js antes de imprimir.' : ''}</p>
        <div class="qrs">${tables.map(t => `
          <article class="qr ${t.active ? '' : 'is-off'}" data-id="${t.id}">
            <div class="qr__img">${svg(urlFor(t.code))}</div>
            <h3>Mesa ${t.number}</h3>
            <code>${esc(t.code)}</code>
            <div class="grid" style="grid-template-columns:1fr 1fr;gap:.5rem;text-align:left">
              <label class="field">Número<input class="input" type="number" min="1" name="number" value="${t.number}" ${manage ? '' : 'readonly'}></label>
              <label class="field">Lugares<input class="input" type="number" min="1" max="30" name="seats" value="${t.seats}" ${manage ? '' : 'readonly'}></label>
              <label class="field">Zona<input class="input" name="label" value="${esc(t.label || '')}" placeholder="${t.label ? '' : 'Sin zona'}" ${manage ? '' : 'readonly'}></label>
            </div>
            ${manage ? `<div class="row">
              <button class="btn btn--sm" data-act="save">Guardar</button>
              <button class="btn btn--line btn--sm" data-act="code" title="Invalida el QR anterior">Nuevo código</button>
              <button class="btn btn--line btn--sm" data-act="toggle">${t.active ? 'Desactivar' : 'Activar'}</button>
            </div>` : ''}
          </article>`).join('')}</div>`;

      // hoja de impresión
      let sheet = $('.print-sheet');
      if (!sheet) { sheet = document.createElement('div'); sheet.className = 'print-sheet'; document.body.appendChild(sheet); }
      sheet.innerHTML = tables.filter(t => t.active).map(t => `
        <div class="pcard"><img class="logo" src="${logo}" alt="${esc(ctx.restaurant?.name || 'Restaurant')}">
          <h3>Mesa ${t.number}</h3><div class="pcard__qr">${svg(urlFor(t.code))}</div>
          <p>Escaneá para pedir desde tu mesa</p><p>Código ${esc(t.code)}</p></div>`).join('');
    };

    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const card = b.closest('[data-id]'), id = card.dataset.id, t = tables.find(x => x.id == id);
      let patch;
      if (b.dataset.act === 'save') {
        const number = +card.querySelector('[name=number]').value;
        if (!Number.isInteger(number) || number < 1) return toast('El número de mesa debe ser mayor a cero.', true);
        patch = { number, seats: +card.querySelector('[name=seats]').value || t.seats, label: card.querySelector('[name=label]').value.trim() || null };
      }
      if (b.dataset.act === 'code') {
        if (!(await confirmDialog(`¿Generar un código nuevo para la Mesa ${t.number}? El QR impreso actual deja de funcionar.`, { title: 'Regenerar QR', confirmLabel: 'Generar', cancelLabel: 'Cancelar' }))) return;
        patch = { code: newCode() };
      }
      if (b.dataset.act === 'toggle') {
        if (t.active) {
          const { count, error } = await sb.from('orders').select('id', { count: 'exact', head: true })
            .eq('restaurant_id', ctx.rid).eq('table_id', id).in('status', ['nuevo', 'preparando', 'servido']);
          if (error) return toast('No se pudo comprobar los pedidos abiertos.', true);
          if (count) return toast(`La Mesa ${t.number} tiene pedidos abiertos. Cobralos o trasladalos antes de desactivarla.`, true);
        }
        patch = { active: !t.active };
      }
      const { error } = await sb.from('dining_tables').update(patch).eq('id', id);
      if (error) return toast('No se pudo guardar.', true);
      toast('Mesa actualizada.'); load();
    });

    $('#add')?.addEventListener('click', async () => {
      const number = Math.max(0, ...tables.map(t => t.number)) + 1;
      const { error } = await sb.from('dining_tables').insert({ restaurant_id: ctx.rid, number, seats: 4, code: newCode() });
      if (error) return toast('No se pudo crear la mesa.', true);
      toast(`Mesa ${number} creada.`); load();
    });
    $('#print').onclick = () => window.print();

    await load();
  }
});
