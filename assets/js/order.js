/* PENACCHI — "Tu cuenta": detalle de cada plato (opciones, extras, cantidad), QR de mesa y envío del pedido */
(() => {
  const API = window.PenacchiAPI;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dishImageObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
      if (!isIntersecting) return;
      target.src = target.dataset.src;
      target.removeAttribute('data-src');
      dishImageObserver.unobserve(target);
    }), { rootMargin: '250px 0px' })
    : null;
  const observeDishImages = (root = document) => {
    $$('img[data-src]', root).forEach(img => {
      if (dishImageObserver) dishImageObserver.observe(img);
      else {
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
      }
    });
  };
  const TABLE_TTL = 4 * 60 * 60 * 1000; // la mesa escaneada vale 4 horas
  const MAX_QTY = 20;
  const CATS = { entradas: 'Entradas', pastas: 'Pastas', principales: 'Principales', postres: 'Postres', bebidas: 'Cava & Bar' };

  /* ---------- Estado persistente ---------- */
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  // Cada línea de la cuenta es un plato con SUS opciones: { key, id, name, qty, opts:[ids], labels:[nombres], note }
  const lineKey = (id, opts, note) => `${id}|${[...opts].sort().join(',')}|${(note || '').trim()}`;
  let cart = {};
  Object.values(store.get('pn-cart', {})).forEach(i => {          // compatible con la cuenta guardada del formato anterior
    if (!i || !i.id) return;
    const l = { id: String(i.id), name: i.name, qty: i.qty, opts: i.opts || [], labels: i.labels || [], note: i.note || '' };
    l.key = lineKey(l.id, l.opts, l.note); cart[l.key] = l;
  });
  let table = store.get('pn-table', null);              // { code, number, label, prices, optionPrices, ts }
  let sent = store.get('pn-sent', []);                  // pedidos enviados en esta visita
  if (table && Date.now() - table.ts > TABLE_TTL) { table = null; sent = []; store.set('pn-table', null); store.set('pn-sent', null); }

  const menu = {};                                      // id → plato (con opciones) de la carta en pantalla
  const save = () => { store.set('pn-cart', cart); store.set('pn-table', table); store.set('pn-sent', sent.length ? sent : null); };
  const items = () => Object.values(cart);
  const count = () => items().reduce((n, i) => n + i.qty, 0);
  const qtyOf = id => items().reduce((n, i) => n + (i.id === String(id) ? i.qty : 0), 0);
  const priceOf = id => table && table.prices ? table.prices[id] : undefined;
  const optPrice = (id, cid) => (table && table.optionPrices && table.optionPrices[id] && table.optionPrices[id][cid]) || 0;
  const unitOf = l => { const p = priceOf(l.id); return p == null ? undefined : +p + l.opts.reduce((t, c) => t + +optPrice(l.id, c), 0); };
  const total = () => items().reduce((t, i) => t + (unitOf(i) || 0) * i.qty, 0);

  /* ---------- UI: botón de la cuenta + aviso ---------- */
  const btn = $('#cartBtn'), badge = $('#cartCount'), toastEl = $('#toast');
  let toastT;
  const toast = (html) => {
    toastEl.innerHTML = html; toastEl.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('is-on'), 2800);
  };
  const syncBadge = (bump) => {
    const n = count();
    const show = n > 0 || sent.length > 0;
    if (show && btn.hidden) { btn.hidden = false; btn.classList.add('is-new'); setTimeout(() => btn.classList.remove('is-new'), 900); }
    if (!show) btn.hidden = true;
    badge.textContent = n;
    badge.hidden = n === 0;
    btn.setAttribute('aria-label', `Ver tu cuenta (${n} ${n === 1 ? 'plato' : 'platos'})`);
    if (bump) { badge.classList.remove('bump'); void badge.offsetWidth; badge.classList.add('bump'); }
  };

  /* ---------- Carta: render desde la base + clicks ---------- */
  const syncDishes = () => {
    $$('.dish').forEach(d => {
      const n = qtyOf(d.dataset.id);
      d.classList.toggle('is-added', n > 0);
      $('.dish__add', d).textContent = n ? '×' + n : '+';
      const p = priceOf(d.dataset.id);
      $('.dish__price', d).textContent = p != null ? API.money(p) : '';
      d.setAttribute('aria-label', `${d.dataset.name}${n ? ', ' + n + ' en tu cuenta' : ''}. Ver opciones y agregar a tu cuenta`);
    });
  };

  // carta estática (sin conexión): igual se puede abrir el detalle
  $$('.dish').forEach(d => {
    menu[d.dataset.id] = { id: d.dataset.id, name: d.dataset.name, description: $('.dish__desc', d)?.textContent || '',
      category: d.closest('.panel')?.id.replace('t-', ''),       image_url: $('.dish__img img', d)?.getAttribute('data-src') || null, options: [], allow_note: true };
  });
  observeDishImages($('#carta'));

  // Una línea guardada sigue siendo válida si sus opciones existen y cumple mínimos/máximos actuales
  const validLine = l => {
    const d = menu[l.id]; if (!d) return false;
    const all = new Set(d.options.flatMap(g => g.choices.map(c => c.id)));
    if (!l.opts.every(c => all.has(c))) return false;
    return d.options.every(g => { const n = g.choices.filter(c => l.opts.includes(c.id)).length; return n >= g.min && n <= g.max; });
  };

  const renderMenu = async () => {
    if (!API.live) return;
    try {
      const dishes = await API.menu();
      const by = {};
      Object.keys(menu).forEach(k => delete menu[k]);
      dishes.forEach(d => { d.id = String(d.id); d.options ||= []; menu[d.id] = d; (by[d.category] ||= []).push(d); });
      const tablist = $('#carta [role="tablist"]');
      const menuSection = $('#carta');
      const categoryLabel = category => CATS[category]
        || String(category).replace(/[_-]+/g, ' ').replace(/(^|\s)[a-z]/g, part => part.toUpperCase());
      const categoryColumn = category => {
        const panelId = `t-${category}`;
        let panel = document.getElementById(panelId);
        if (!panel) {
          const button = document.createElement('button');
          button.type = 'button';
          button.id = `b-${category}`;
          button.setAttribute('role', 'tab');
          button.setAttribute('aria-selected', 'false');
          button.setAttribute('aria-controls', panelId);
          button.tabIndex = -1;
          button.textContent = categoryLabel(category);
          tablist.insertBefore(button, $('.tabs__ink', tablist));
          panel = document.createElement('div');
          panel.className = 'panel';
          panel.id = panelId;
          panel.setAttribute('role', 'tabpanel');
          panel.setAttribute('aria-labelledby', button.id);
          panel.hidden = true;
          panel.innerHTML = '<div class="menu__cols"></div>';
          menuSection.append(panel);
        }
        return $('.menu__cols', panel);
      };
      Object.entries(by).forEach(([cat, list]) => {
        const col = categoryColumn(cat);
        $$('img[data-src]', col).forEach(img => dishImageObserver?.unobserve(img));
        col.innerHTML = list.map(d => `
          <button type="button" class="dish${d.image_url ? ' has-img' : ''}" data-id="${d.id}" data-name="${esc(d.name)}" aria-haspopup="dialog">
            ${d.image_url ? `<span class="dish__img"><img data-src="${esc(d.image_url)}" alt="" loading="lazy" decoding="async" width="240" height="300"></span>` : ''}
            <span class="dish__body">
              <span class="dish__head"><span class="dish__name">${esc(d.name)}</span><span class="dish__price"></span></span>
              <span class="dish__desc">${esc(d.description)}</span>
              ${d.options.length ? `<span class="dish__more">${d.options.some(g => g.min > 0) ? 'Elegí tus opciones' : 'Con extras a elección'}</span>` : ''}
            </span>
            <span class="dish__add" aria-hidden="true"></span>
          </button>`).join('');
        observeDishImages(col);
      });
      // limpia de la cuenta platos u opciones que ya no existen
      Object.entries(cart).forEach(([k, l]) => {
        if (!validLine(l)) { delete cart[k]; return; }
        const d = menu[l.id];
        l.name = d.name;
        l.labels = d.options.flatMap(g => g.choices.filter(c => l.opts.includes(c.id)).map(c => c.name));
      });
      save();
    } catch (e) { /* si falla, queda la carta estática */ }
    syncDishes(); syncBadge();
  };

  $('#carta').addEventListener('click', e => {
    const d = e.target.closest('.dish');
    if (d) openPick(d.dataset.id);
  });
  toastEl.addEventListener('click', () => openCart());

  /* =====================================================================
     DETALLE DEL PLATO: opciones obligatorias, extras, preferencias,
     observaciones, cantidad y resumen de precio en vivo
     ===================================================================== */
  const pick = $('#pick'), pickForm = $('#pickForm');
  let P = null; // { dish, sel:Set, qty, note, editKey }

  const ruleText = g => {
    if (g.min > 0 && g.max === 1) return 'Obligatorio';
    if (g.min > 0) return g.min === g.max ? `Obligatorio · elegí ${g.max}` : `Obligatorio · hasta ${g.max}`;
    return g.max === 1 ? 'Opcional' : `Opcional · hasta ${g.max}`;
  };
  const choicePrice = (d, c) => {
    if (priceOf(d.id) != null) { const p = +optPrice(d.id, c.id); return p > 0 ? '+ ' + API.money(p) : ''; }
    return c.paid ? '+ adicional' : '';
  };
  const missing = () => P.dish.options.filter(g => g.choices.filter(c => P.sel.has(c.id)).length < g.min);

  function openPick(id, editKey) {
    const d = menu[id]; if (!d) return;
    const line = editKey ? cart[editKey] : null;
    P = { dish: d, sel: new Set(line ? line.opts : []), qty: line ? line.qty : 1, note: line ? line.note : '', editKey: editKey || null };
    const base = priceOf(d.id);
    pickForm.innerHTML = `
      <button class="pick__close" type="button" data-close aria-label="Cerrar">×</button>
      <div class="pick__scroll">
        ${d.image_url ? `<figure class="pick__media"><img src="${esc(d.image_url)}" alt="${esc(d.name)}" decoding="sync" width="960" height="1200"></figure>` : ''}
        <header class="pick__head${d.image_url ? '' : ' pick__head--plain'}">
          <p class="eyebrow">${esc(CATS[d.category] || 'La carta')}</p>
          <h2 class="pick__title" id="pickTitle">${esc(d.name)}</h2>
          ${d.description ? `<p class="pick__desc">${esc(d.description)}</p>` : ''}
          <p class="pick__base">${base != null ? API.money(base) : '<em>El precio se muestra al escanear el QR de tu mesa</em>'}</p>
        </header>
        ${d.options.map(g => {
          const single = g.max === 1, type = single && g.min > 0 ? 'radio' : 'checkbox';
          return `<fieldset class="pick__group" data-g="${esc(g.id)}">
            <legend class="pick__legend"><span>${esc(g.name)}</span><em class="pick__rule${g.min > 0 ? ' is-req' : ''}">${ruleText(g)}</em></legend>
            ${g.choices.map(c => `
              <label class="pick__opt">
                <input type="${type}" name="g-${esc(g.id)}" value="${esc(c.id)}" data-single="${single}" ${P.sel.has(c.id) ? 'checked' : ''}>
                <span class="pick__mark pick__mark--${type}" aria-hidden="true"></span>
                <span class="pick__oname">${esc(c.name)}</span>
                <span class="pick__oprice">${choicePrice(d, c)}</span>
              </label>`).join('')}
          </fieldset>`;
        }).join('')}
        ${d.allow_note !== false ? `
          <label class="pick__note">
            <span class="pick__legend"><span>Observaciones</span><em class="pick__rule">Opcional</em></span>
            <textarea name="note" maxlength="140" rows="2" placeholder="Alguna aclaración para la cocina…">${esc(P.note)}</textarea>
          </label>` : ''}
      </div>
      <footer class="pick__foot">
        <dl class="pick__sum" id="pickSum"></dl>
        <p class="pick__hint" id="pickHint" role="status"></p>
        <div class="pick__actions">
          <div class="qty qty--lg" role="group" aria-label="Cantidad">
            <button type="button" data-pq="-1" aria-label="Quitar uno">−</button>
            <span id="pickQty">1</span>
            <button type="button" data-pq="1" aria-label="Agregar uno">+</button>
          </div>
          <button class="btn btn--gold pick__add" type="submit" id="pickAdd"></button>
        </div>
      </footer>`;
    updatePick();
    if (!pick.open) pick.showModal();
    $('.pick__scroll', pickForm).scrollTop = 0;
  }

  function updatePick() {
    const d = P.dish, base = priceOf(d.id), known = base != null;
    // máximos: bloquea lo que no se puede sumar
    d.options.forEach(g => {
      const box = $(`[data-g="${CSS.escape(g.id)}"]`, pickForm); if (!box) return;
      const n = g.choices.filter(c => P.sel.has(c.id)).length;
      $$('input', box).forEach(i => {
        i.checked = P.sel.has(i.value);
        i.disabled = g.max > 1 && !i.checked && n >= g.max;
        i.closest('.pick__opt').classList.toggle('is-off', i.disabled);
      });
      if (n >= g.min) box.classList.remove('is-missing');
    });
    const extras = known ? [...P.sel].reduce((t, c) => t + +optPrice(d.id, c), 0) : 0;
    const unit = known ? +base + extras : null;
    $('#pickQty').textContent = P.qty;
    $('[data-pq="-1"]', pickForm).disabled = P.qty <= 1;
    $('[data-pq="1"]', pickForm).disabled = P.qty >= MAX_QTY;
    $('#pickSum').innerHTML = known ? `
      <div><dt>Precio base</dt><dd>${API.money(base)}</dd></div>
      ${extras ? `<div><dt>Adicionales</dt><dd>+ ${API.money(extras)}</dd></div>` : ''}
      ${P.qty > 1 ? `<div><dt>Cantidad</dt><dd>× ${P.qty}</dd></div>` : ''}
      <div class="pick__total"><dt>Total</dt><dd>${API.money(unit * P.qty)}</dd></div>` : '';
    const miss = missing();
    $('#pickHint').textContent = miss.length ? 'Falta elegir: ' + miss.map(g => g.name).join(', ') : '';
    const verb = P.editKey ? 'Guardar cambios' : 'Agregar a tu cuenta';
    $('#pickAdd').innerHTML = known ? `${verb} <span>· ${API.money(unit * P.qty)}</span>` : verb;
    $('#pickAdd').classList.toggle('is-wait', miss.length > 0);
  }

  pickForm.addEventListener('change', e => {
    const i = e.target; if (!i.matches('.pick__opt input')) return;
    const g = P.dish.options.find(x => x.id === i.closest('[data-g]').dataset.g);
    if (i.dataset.single === 'true') g.choices.forEach(c => P.sel.delete(c.id));  // selección única
    if (i.checked) P.sel.add(i.value); else P.sel.delete(i.value);
    updatePick();
  });
  pickForm.addEventListener('input', e => { if (e.target.name === 'note') P.note = e.target.value; });
  pickForm.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) return pick.close();
    const q = e.target.closest('[data-pq]');
    if (q) { P.qty = Math.max(1, Math.min(MAX_QTY, P.qty + +q.dataset.pq)); updatePick(); }
  });
  pick.addEventListener('click', e => { if (e.target === pick) pick.close(); });

  pickForm.addEventListener('submit', e => {
    e.preventDefault();
    const d = P.dish, miss = missing();
    if (miss.length) {
      const box = $(`[data-g="${CSS.escape(miss[0].id)}"]`, pickForm);
      box.classList.remove('is-missing'); void box.offsetWidth; box.classList.add('is-missing');
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    // orden de las opciones = orden de la carta
    const opts = d.options.flatMap(g => g.choices.filter(c => P.sel.has(c.id)).map(c => c.id));
    const labels = d.options.flatMap(g => g.choices.filter(c => P.sel.has(c.id)).map(c => c.name));
    const note = d.allow_note !== false ? P.note.trim().slice(0, 140) : '';
    const key = lineKey(d.id, opts, note);
    const first = count() === 0 && !sent.length;
    if (P.editKey) delete cart[P.editKey];
    const prev = cart[key];
    cart[key] = { key, id: d.id, name: d.name, opts, labels, note, qty: Math.min((prev ? prev.qty : 0) + P.qty, MAX_QTY) };
    save(); syncDishes(); syncBadge(true);
    const card = $(`.dish[data-id="${CSS.escape(d.id)}"]`);
    if (card) { card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop'); }
    const wasEdit = !!P.editKey;
    pick.close();
    if (wasEdit) { render(); if (!dlg.open) dlg.showModal(); }
    else toast(`<strong>${P.qty > 1 ? P.qty + ' × ' : ''}${esc(d.name)}</strong> se agregó a tu cuenta${first ? ' · <u>verla</u>' : ''}`);
  });

  /* ---------- Panel "Tu cuenta" ---------- */
  const dlg = $('#cart'), body = $('#cartBody'), foot = $('#cartFoot'), tableEl = $('#cartTable');
  let state = 'cart'; // cart | sending | done
  let lastResult = null;

  const render = () => {
    tableEl.textContent = table ? `Mesa ${table.number}${table.label ? ' · ' + table.label : ''}` : 'Sin mesa asignada';
    const list = items();

    if (state === 'done' && lastResult) {
      body.innerHTML = `
        <div class="cart__done">
          <img src="assets/img/ornament-gold.webp" alt="" width="180" height="36">
          <p class="cart__done-title">¡Pedido enviado!</p>
          <p>Pedido <strong>#${lastResult.order_id}</strong> a la <strong>Mesa ${lastResult.table}</strong>.<br>Ya lo recibió la cocina.</p>
          <p class="cart__done-total">${API.money(lastResult.total)}</p>
        </div>`;
      foot.innerHTML = `
        <button class="btn btn--gold" type="button" data-act="more">Seguir pidiendo</button>
        <button class="btn btn--ghost" type="button" data-act="bill">Pedir la cuenta al mozo</button>`;
      return;
    }

    if (!list.length) {
      body.innerHTML = `<p class="cart__empty">Tu cuenta está vacía.<br>Tocá cualquier plato de la carta para sumarlo.</p>
        ${sent.length ? `<p class="cart__sent">Ya enviaste ${sent.length} ${sent.length === 1 ? 'pedido' : 'pedidos'} · ${API.money(sent.reduce((t, s) => t + +s.total, 0))}</p>` : ''}`;
      foot.innerHTML = `<a class="btn btn--gold" href="#carta" data-act="close">Ver la carta</a>
        ${sent.length && table ? '<button class="btn btn--ghost" type="button" data-act="bill">Pedir la cuenta al mozo</button>' : ''}`;
      return;
    }

    body.innerHTML = `<ul class="cart__list">${list.map(i => {
      const p = unitOf(i), d = menu[i.id];
      const editable = d && (d.options.length || d.allow_note !== false);
      return `<li class="cart__item">
        <div class="cart__name">${esc(i.name)}
          ${i.labels.length ? `<span class="cart__opts">${i.labels.map(esc).join(' · ')}</span>` : ''}
          ${i.note ? `<span class="cart__inote">“${esc(i.note)}”</span>` : ''}
          ${p != null ? `<small>${API.money(p)} c/u</small>` : ''}
          ${editable ? `<button type="button" class="cart__edit" data-edit="${esc(i.key)}">Editar</button>` : ''}
        </div>
        <div class="qty" role="group" aria-label="Cantidad de ${esc(i.name)}">
          <button type="button" data-q="-1" data-key="${esc(i.key)}" aria-label="Quitar uno">−</button>
          <span>${i.qty}</span>
          <button type="button" data-q="1" data-key="${esc(i.key)}" aria-label="Agregar uno">+</button>
        </div>
        <div class="cart__line">${p != null ? API.money(p * i.qty) : ''}</div>
      </li>`;
    }).join('')}</ul>
    ${table ? `<label class="cart__note">Nota general para la cocina <small>(opcional)</small><textarea id="cartNote" maxlength="300" rows="2" placeholder="Traer todo junto, somos 4…"></textarea></label>` : ''}
    <p class="cart__err" id="cartErr" role="alert"></p>`;

    if (table) {
      foot.innerHTML = `
        <div class="cart__total"><span>Total</span><strong>${API.money(total())}</strong></div>
        <button class="btn btn--gold" type="button" data-act="send" ${state === 'sending' ? 'disabled' : ''}>${state === 'sending' ? 'Enviando…' : `Enviar pedido a la Mesa ${table.number}`}</button>
        <button class="btn btn--link" type="button" data-act="scan">Cambiar de mesa</button>`;
    } else {
      foot.innerHTML = `
        <div class="cart__total"><span>${count()} ${count() === 1 ? 'plato' : 'platos'}</span><em>Precio al escanear tu mesa</em></div>
        <button class="btn btn--gold" type="button" data-act="scan">Pedir la cuenta</button>`;
    }
  };

  function openCart() { if (state === 'done' && !lastResult) state = 'cart'; render(); if (!dlg.open) dlg.showModal(); }
  btn.addEventListener('click', openCart);

  dlg.addEventListener('click', async e => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const ed = e.target.closest('[data-edit]');
    if (ed) { const l = cart[ed.dataset.edit]; if (l) { dlg.close(); openPick(l.id, l.key); } return; }
    const q = e.target.closest('[data-q]');
    if (q) {
      const it = cart[q.dataset.key];
      if (!it) return;
      it.qty += +q.dataset.q;
      if (it.qty <= 0) delete cart[q.dataset.key];
      else it.qty = Math.min(it.qty, MAX_QTY);
      save(); syncDishes(); syncBadge(); render(); return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') dlg.close();
    if (act === 'scan') { dlg.close(); openScanner(); }
    if (act === 'more') { state = 'cart'; lastResult = null; dlg.close(); $('#carta').scrollIntoView({ behavior: 'smooth' }); }
    if (act === 'send') sendOrder();
    if (act === 'bill') {
      try { await API.requestBill(table.code); toast('Avisamos al mozo: <strong>enseguida te acerca la cuenta</strong>.'); dlg.close(); }
      catch (err) { toast('No pudimos avisar al mozo. Hacele una seña, por favor.'); }
    }
  });

  async function sendOrder() {
    if (!table || state === 'sending') return;
    const note = $('#cartNote')?.value.trim();
    state = 'sending'; render();
    try {
      const res = await API.placeOrder(table.code, items().map(i => ({ id: +i.id, qty: i.qty, opts: i.opts, note: i.note || null })), note);
      lastResult = res; sent.push({ id: res.order_id, total: res.total });
      cart = {}; state = 'done';
      save(); syncDishes(); syncBadge(); render();
    } catch (err) {
      state = 'cart'; render();
      $('#cartErr').textContent = err.code === 'NO_CONFIG' ? 'Los pedidos desde la mesa se habilitan con la apertura.'
        : err.code === 'P0001' ? err.message : 'No pudimos enviar el pedido. Revisá tu conexión e intentá de nuevo.';
    }
  }

  /* ---------- Mesa: aplicar código (QR o manual) ---------- */
  async function applyTable(raw) {
    let code = String(raw || '').trim();
    try { const u = new URL(code); code = u.searchParams.get('mesa') || ''; } catch (e) {}
    code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) throw new Error('Ese QR no es de una mesa de Penacchi.');
    let info;
    try { info = await API.tableInfo(code); }
    catch (err) { throw new Error(err.code === 'NO_CONFIG' ? 'Los pedidos desde la mesa se habilitan con la apertura.' : 'No pudimos verificar la mesa. Revisá tu conexión.'); }
    if (!info) throw new Error('Código de mesa inválido.');
    if (!table || table.code !== code) sent = [];
    table = { code, number: info.number, label: info.label, prices: info.prices || {}, optionPrices: info.option_prices || {}, ts: Date.now() };
    save(); syncDishes(); syncBadge();
    return table;
  }

  /* ---------- Escáner de QR ---------- */
  const scanDlg = $('#scan'), video = $('#scanVideo'), scanStatus = $('#scanStatus');
  let stream = null, raf = 0, detector = null, jsQR = null, canvas = null, busy = false;

  const loadJsQR = () => new Promise((ok, fail) => {
    if (window.jsQR) return ok(window.jsQR);
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    s.onload = () => ok(window.jsQR); s.onerror = fail;
    document.head.appendChild(s);
  });

  async function openScanner() {
    scanDlg.showModal();
    scanStatus.textContent = 'Activando cámara…';
    $('#scanCode').value = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = stream; await video.play();
      if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        detector = new BarcodeDetector({ formats: ['qr_code'] });
      } else {
        jsQR = await loadJsQR();
        canvas = canvas || document.createElement('canvas');
      }
      scanStatus.textContent = 'Buscando el código…';
      loop();
    } catch (e) {
      scanStatus.textContent = 'No pudimos usar la cámara. Ingresá el código de la mesa abajo.';
    }
  }

  async function loop() {
    if (!stream) return;
    if (!busy && video.readyState >= 2) {
      let value = null;
      try {
        if (detector) {
          const r = await detector.detect(video); value = r[0]?.rawValue;
        } else if (jsQR) {
          const w = canvas.width = Math.min(video.videoWidth, 640), h = canvas.height = Math.round(video.videoHeight * w / video.videoWidth);
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(video, 0, 0, w, h);
          value = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data;
        }
      } catch (e) {}
      if (value) await handleCode(value);
    }
    raf = requestAnimationFrame(loop);
  }

  async function handleCode(value) {
    busy = true; scanStatus.textContent = 'Verificando mesa…';
    try {
      await applyTable(value);
      scanDlg.close();
      toast(`Mesa <strong>${table.number}</strong> confirmada. Revisá tu pedido.`);
      openCart();
    } catch (err) { scanStatus.textContent = err.message; }
    busy = false;
  }

  const stopCam = () => { cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
  scanDlg.addEventListener('close', stopCam);
  scanDlg.addEventListener('click', e => { if (e.target === scanDlg || e.target.closest('[data-close]')) scanDlg.close(); });
  $('#scanManual').addEventListener('submit', e => { e.preventDefault(); handleCode($('#scanCode').value); });

  /* ---------- Llegada desde el QR con la cámara del teléfono (?mesa=CODIGO) ---------- */
  const fromUrl = new URLSearchParams(location.search).get('mesa');
  if (fromUrl) {
    history.replaceState(null, '', location.pathname + location.hash);
    applyTable(fromUrl).then(() => {
      if (count()) { toast(`Mesa <strong>${table.number}</strong> confirmada.`); openCart(); }
      else { toast(`Bienvenido a Penacchi · <strong>Mesa ${table.number}</strong>. Elegí tus platos de la carta.`); setTimeout(() => $('#carta').scrollIntoView({ behavior: 'smooth' }), 600); }
    }).catch(err => toast(esc(err.message)));
  }

  /* ---------- Preparación de imágenes críticas para la entrada ---------- */
  const decodeDomImg = el => {
    if (!el || !el.getAttribute('src')) return Promise.resolve();
    if (el.complete) return el.naturalWidth > 0 && el.decode ? el.decode().catch(() => {}) : Promise.resolve();
    return new Promise(done => {
      const finish = () => (el.decode ? el.decode().catch(() => {}) : Promise.resolve()).finally(done);
      el.addEventListener('load', finish, { once: true });
      el.addEventListener('error', () => done(), { once: true });
    });
  };

  syncDishes(); syncBadge();
  window.__penacchiAssetsReady = (async () => {
    renderMenu();
    if (table && API.live) {
      API.tableInfo(table.code).then(i => {
        if (i) { table.prices = i.prices; table.optionPrices = i.option_prices || {}; save(); syncDishes(); }
      }).catch(() => {});
    }
    const criticalImgs = ['#heroMedia img', '.hero__logo', '#intro .intro__orn']
      .map(selector => $(selector))
      .filter(Boolean);
    const tasks = criticalImgs.map(decodeDomImg);
    let doneCount = 0;
    const totalCount = tasks.length || 1;
    window.__onPenacchiProgress?.(0, totalCount);
    await Promise.all(tasks.map(p => p.finally(() => {
      doneCount++;
      window.__onPenacchiProgress?.(doneCount, totalCount);
    })));
  })();
})();
