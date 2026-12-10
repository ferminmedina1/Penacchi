/* PENACCHI — interacciones (sin dependencias) */
(() => {
  const root = document.documentElement;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Intro: abre el telón recién cuando la carta y todas las imágenes están decodificadas ---------- */
  const intro = $('#intro');
  const introBar = intro;                            // --p se hereda a las barras de ambas mitades
  const ready = () => root.classList.add('is-ready', 'intro-done');
  const wait = ms => new Promise(r => setTimeout(r, ms));

  window.__onPenacchiProgress = (done, total) => {
    if (introBar && total > 0) introBar.style.setProperty('--p', Math.min(1, done / total).toFixed(3));
  };

  if (root.classList.contains('has-intro') && intro) {
    const word = $('[data-split]', intro);
    word.innerHTML = [...word.textContent].map((c, i) => `<span class="ch" style="--i:${i}">${c}</span>`).join('');

    // Cada hoja del telón lleva su propia copia del contenido, recortada a su mitad:
    // al abrirse, el logo y todo lo demás se parten al medio y se van con cada hoja.
    const inner = $('.intro__inner', intro);
    $$('.intro__curtain', intro).forEach(curtain => {
      const half = document.createElement('div');
      half.className = 'intro__half';
      const copy = inner.cloneNode(true);
      copy.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      half.appendChild(copy);
      curtain.appendChild(half);
    });
    inner.remove();

    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      if (introBar) introBar.style.setProperty('--p', '1');
      try { sessionStorage.setItem('pn-intro', '1'); } catch (e) {}
      intro.classList.remove('is-armed');           // el resto del recorrido lo termina la transición CSS
      intro.classList.add('is-leaving');
      root.classList.add('intro-lock');             // el scroll sigue trabado mientras se abre el telón
      root.classList.remove('has-intro');
      scrollTo(0, 0);
      setTimeout(ready, 280);
      lockScrollUntil(1250).then(() => intro.remove());
      // Precarga en segundo plano las fotos grandes del lightbox
      const idle = window.requestIdleCallback || (fn => setTimeout(fn, 800));
      idle(() => $$('.g[data-full]').forEach(g => { const im = new Image(); im.src = g.dataset.full; }));
    };

    /* Bloquea todo scroll hasta que termine la transición y, además, hasta que se agote
       la inercia del trackpad/rueda (sin eventos durante 180ms), así el gesto que abrió
       el telón no arrastra la página hacia abajo. */
    function lockScrollUntil(ms) {
      return new Promise(resolve => {
        let lastInput = 0, done = false;
        const block = e => { lastInput = performance.now(); e.preventDefault(); };
        const keys = e => { if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes(e.key)) e.preventDefault(); };
        const opts = { passive: false };
        addEventListener('wheel', block, opts);
        addEventListener('touchmove', block, opts);
        addEventListener('keydown', keys);
        const release = () => {
          if (done) return;
          if (performance.now() - lastInput < 180) return void setTimeout(release, 60);
          done = true;
          removeEventListener('wheel', block, opts);
          removeEventListener('touchmove', block, opts);
          removeEventListener('keydown', keys);
          root.classList.remove('intro-lock');
          resolve();
        };
        setTimeout(release, ms);
      });
    }

    const isRepeat = root.classList.contains('is-repeat');
    const minHold = wait(reduced ? 150 : isRepeat ? 420 : 1850);
    const fontsReady = document.fonts ? document.fonts.ready.catch(() => {}) : Promise.resolve();

    // Espera a que terminen de ejecutarse todos los scripts defer (incluido order.js) para leer __penacchiAssetsReady
    const afterDefer = document.readyState === 'loading'
      ? new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }))
      : new Promise(r => setTimeout(r, 0));

    afterDefer.then(() => {
      const assetsReady = window.__penacchiAssetsReady || new Promise(r => addEventListener('load', r, { once: true }));
      return Promise.race([
        Promise.all([minHold, assetsReady, fontsReady]),
        wait(9000)                                  // resguardo ante conexiones muy lentas
      ]);
    }).then(arm);

    /* Carga lista: el telón queda cerrado y se abre siguiendo el scroll / gesto del usuario */
    function arm() {
      if (introBar) introBar.style.setProperty('--p', '1');
      intro.classList.add('is-armed');
      if (reduced) {                                // sin animación: cualquier gesto entra directo
        const go = () => close();
        ['wheel', 'touchstart', 'keydown', 'click'].forEach(ev => intro.ownerDocument.addEventListener(ev, go, { once: true, passive: true }));
        return;
      }

      const dist = () => Math.max(260, innerHeight * .55);   // recorrido de scroll para abrir del todo
      let target = 0, cur = 0, raf = 0, idleT = 0, touchY = null;

      const tick = () => {
        cur += (target - cur) * .14;
        if (Math.abs(target - cur) < .001) cur = target;
        intro.style.setProperty('--o', cur.toFixed(4));
        if (cur >= .995) return finish();
        raf = cur !== target ? requestAnimationFrame(tick) : 0;
      };
      const push = d => {
        if (closed) return;
        target = Math.min(1, Math.max(0, target + d / dist()));
        if (!raf) raf = requestAnimationFrame(tick);
        clearTimeout(idleT);
        idleT = setTimeout(settle, 220);            // al soltar: completa si pasó el 40%, si no vuelve
      };
      const settle = () => { target = target > .4 ? 1 : 0; if (!raf) raf = requestAnimationFrame(tick); };
      const finish = () => { detach(); cancelAnimationFrame(raf); clearTimeout(idleT); close(); };

      const onWheel = e => { e.preventDefault(); push(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1)); };
      const onTouchStart = e => { touchY = e.touches[0].clientY; };
      const onTouchMove = e => {
        if (touchY == null) return;
        e.preventDefault();
        const y = e.touches[0].clientY; push((touchY - y) * 1.6); touchY = y;
      };
      const onTouchEnd = () => { touchY = null; };
      const onKey = e => {
        if (['ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); push(dist() * .5); }
        if (['ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); push(-dist() * .5); }
      };
      const onClick = () => { target = 1; if (!raf) raf = requestAnimationFrame(tick); };

      const opts = { passive: false };
      addEventListener('wheel', onWheel, opts);
      addEventListener('touchstart', onTouchStart, { passive: true });
      addEventListener('touchmove', onTouchMove, opts);
      addEventListener('touchend', onTouchEnd, { passive: true });
      addEventListener('keydown', onKey);
      intro.addEventListener('click', onClick);
      function detach() {
        removeEventListener('wheel', onWheel, opts);
        removeEventListener('touchstart', onTouchStart);
        removeEventListener('touchmove', onTouchMove, opts);
        removeEventListener('touchend', onTouchEnd);
        removeEventListener('keydown', onKey);
        intro.removeEventListener('click', onClick);
      }
    }
  } else {
    intro && intro.remove();
    requestAnimationFrame(ready);
  }

  /* ---------- Nav: fondo al hacer scroll + menú móvil ---------- */
  const nav = $('#nav');
  const burger = $('#burger');
  const onScroll = () => nav.classList.toggle('is-solid', scrollY > 60);
  onScroll();

  const navLinks = $('#navLinks');
  const mobileNav = matchMedia('(max-width: 900px)');
  const isOpen = () => root.classList.contains('nav-open');
  const setMenu = open => {
    if (open === isOpen()) return;
    root.classList.toggle('nav-open', open);
    burger.setAttribute('aria-expanded', open);
    burger.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
    if (open) navLinks.scrollTop = 0;
  };
  burger.addEventListener('click', () => setMenu(!isOpen()));
  // Cualquier link del header (secciones, marca, "Reservar") cierra el menú
  $$('#nav a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  // Tocar el fondo de la capa (fuera de los links) también lo cierra
  navLinks.addEventListener('click', e => { if (e.target === navLinks) setMenu(false); });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && isOpen()) { setMenu(false); burger.focus(); }
  });
  // Si se agranda la ventana (o se gira el teléfono) por encima del breakpoint, no queda trabado el scroll
  mobileNav.addEventListener('change', e => { if (!e.matches) setMenu(false); });

  /* ---------- Parallax del hero (rAF, solo transform) ---------- */
  const heroMedia = $('#heroMedia');
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      onScroll();
      const y = scrollY;
      if (!reduced && y < innerHeight * 1.2) heroMedia.style.transform = `translate3d(0,${y * 0.28}px,0)`;
      ticking = false;
    });
  }, { passive: true });

  /* ---------- Reveal on scroll ---------- */
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
  $$('.reveal').forEach(el => io.observe(el));

  /* ---------- Link activo según sección ---------- */
  const links = $$('#navLinks a');
  const spy = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      links.forEach(l => l.classList.toggle('is-current', l.getAttribute('href') === '#' + en.target.id));
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  $$('main section[id]').forEach(s => spy.observe(s));

  /* ---------- Historia: "Seguir leyendo" (solo visible en mobile) ---------- */
  const storyMore = $('#storyMore');
  if (storyMore) storyMore.addEventListener('click', () => {
    const open = $('#historia').classList.toggle('is-open');
    storyMore.setAttribute('aria-expanded', open);
    storyMore.textContent = open ? 'Leer menos' : 'Seguir leyendo';
  });

  /* ---------- Pestañas de la carta (accesibles con teclado) ---------- */
  const tablist = $('#carta [role="tablist"]');
  const ink = $('.tabs__ink');
  const tabs = () => $$('[role="tab"]', tablist);
  const moveInk = btn => { ink.style.width = btn.offsetWidth + 'px'; ink.style.transform = `translateX(${btn.offsetLeft}px)`; };
  const select = btn => {
    tabs().forEach(b => {
      const on = b === btn;
      b.setAttribute('aria-selected', on);
      b.tabIndex = on ? 0 : -1;
      const p = document.getElementById(b.getAttribute('aria-controls'));
      p.hidden = !on; p.classList.toggle('is-active', on);
    });
    moveInk(btn);
  };
  tablist.addEventListener('click', e => {
    const btn = e.target.closest('[role="tab"]');
    if (btn) select(btn);
  });
  tablist.addEventListener('keydown', e => {
    const btn = e.target.closest('[role="tab"]');
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!btn || !step) return;
    e.preventDefault();
    const options = tabs(), index = options.indexOf(btn);
    const next = options[(index + step + options.length) % options.length];
    next.focus(); select(next);
  });
  const initInk = () => {
    const active = tablist.querySelector('[aria-selected="true"]');
    if (active) moveInk(active);
  };
  document.fonts ? document.fonts.ready.then(initInk) : initInk();
  addEventListener('resize', initInk, { passive: true });

  /* ---------- Carrusel de espacios en "La Casa" ---------- */
  const hStage = $('#houseStage');
  const hTrack = $('#houseTrack');
  if (hStage && hTrack) {
    const hSlides = $$('.house__slide', hTrack);
    const hTabs = $$('[data-hslide]');
    const hPrev = $('.house__arrow--prev', hStage);
    let hIdx = 0;

    const goHouse = next => {
      hIdx = (next + hSlides.length) % hSlides.length;
      hTrack.style.transform = `translate3d(-${hIdx * 100}%,0,0)`;
      hSlides.forEach((s, i) => {
        const active = i === hIdx;
        s.setAttribute('aria-hidden', !active);
        s.inert = !active;
      });
      hTabs.forEach((b, i) => {
        const active = i === hIdx;
        b.setAttribute('aria-selected', active);
        b.tabIndex = active ? 0 : -1;
      });
      if (hPrev) hPrev.hidden = hIdx === 0;
    };

    goHouse(0);
    $$('[data-hdir]', hStage).forEach(btn => btn.addEventListener('click', () => goHouse(hIdx + +btn.dataset.hdir)));
    hTabs.forEach((b, i) => {
      b.addEventListener('click', () => goHouse(i));
      b.addEventListener('keydown', e => {
        const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!k) return;
        const n = (i + k + hTabs.length) % hTabs.length;
        hTabs[n].focus();
        goHouse(n);
      });
    });

    let sx = 0, sy = 0;
    hTrack.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    hTrack.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) goHouse(hIdx + (dx < 0 ? 1 : -1));
    }, { passive: true });
  }

  /* ---------- Lightbox ---------- */
  const lb = $('#lightbox');
  const lbImg = $('img', lb);
  $$('.g[data-full]').forEach(g => g.addEventListener('click', () => {
    lbImg.src = g.dataset.full; lbImg.alt = g.dataset.alt || '';
    lb.showModal();
  }));
  $('.lightbox__close', lb).addEventListener('click', () => lb.close());
  lb.addEventListener('click', e => { if (e.target === lb) lb.close(); });

  /* ---------- Mapa: se carga solo cuando el usuario lo pide (ahorra ~1 MB) ---------- */
  const map = $('#map');
  $('.map__load', map).addEventListener('click', () => {
    const f = document.createElement('iframe');
    f.src = map.dataset.src; f.title = 'Mapa: Belgrano y Rodríguez, Tandil';
    f.loading = 'lazy'; f.referrerPolicy = 'no-referrer-when-downgrade';
    map.innerHTML = ''; map.appendChild(f);
  }, { once: true });

  /* ---------- Formulario "Avisame" ---------- */
  const form = $('#notify');
  const msg = $('#notifyMsg');
  const API = window.PenacchiAPI;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const email = form.email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = 'Revisá tu correo, por favor.'; form.email.focus(); return; }
    msg.textContent = 'Enviando…';
    try { await API.subscribe(email); }
    catch (err) { if (err.code !== '23505') { msg.textContent = 'No pudimos guardar tu correo. Probá de nuevo en un rato.'; return; } } // 23505 = ya estaba anotado
    msg.textContent = 'Gracias. Te avisaremos cuando abramos las puertas.';
    form.reset();
  });

  /* ---------- Pop-up de reserva: 4 pasos, controles propios, avanza solo al completar cada paso ---------- */
  const rModal = $('#reserveModal');
  const rf = $('#reserveForm');
  const rMsg = $('#reserveMsg');
  if (rModal && rf) {
    const steps = $$('.rstep', rf);
    const stage = $('.rstage', rf);
    const dots = $$('.rsteps li', rModal);
    const back = $('[data-rback]', rf);
    const sum = $('#reserveSum');
    const LAST_INPUT_STEP = 3, DONE = 4;
    let cur = 0, advanceT = 0, moreN = 9;

    /* Horarios que se ofrecen (se ajustan cuando estén definidos los de apertura) */
    const SLOTS = {
      'Mediodía': ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00'],
      'Noche': ['20:00', '20:30', '21:00', '21:30', '22:00', '22:30', '23:00', '23:30']
    };
    const MAX_DAYS = 180;
    const pad = n => String(n).padStart(2, '0');
    const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const dOf = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
    const longDate = s => dOf(s).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    const shortDate = s => dOf(s).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const minISO = isoOf(today);
    const maxISO = isoOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + MAX_DAYS));

    /* ---- Personas: 1 a 8 + "9 o más" con contador ---- */
    const peopleBox = $('#reservePeople');
    peopleBox.innerHTML = [1, 2, 3, 4, 5, 6, 7, 8].map(n =>
      `<label class="rchip"><input type="radio" name="people" value="${n}" required><span>${n}</span></label>`).join('') +
      `<label class="rchip"><input type="radio" name="people" value="more" required><span>9+</span></label>`;
    const more = $('#reserveMore');
    const setMore = n => { moreN = Math.max(9, Math.min(30, n)); $('#reserveMoreN').textContent = moreN; };
    more.addEventListener('click', e => {
      const b = e.target.closest('[data-more]'); if (b) setMore(moreN + +b.dataset.more);
      if (e.target.closest('[data-more-ok]')) go(2);
    });

    /* ---- Horarios (se recalculan según el día: hoy no ofrece horarios ya pasados) ---- */
    const timesBox = $('#reserveTimes');
    const drawTimes = () => {
      const prev = rf.querySelector('input[name="time"]:checked')?.value;
      const now = new Date(), isToday = rf.date.value === minISO;
      const limit = now.getHours() * 60 + now.getMinutes() + 60;      // con al menos una hora de anticipación
      timesBox.innerHTML = Object.entries(SLOTS).map(([group, list]) =>
        `<p class="rchips__sep">${group}</p>` + list.map(t => {
          const [h, m] = t.split(':').map(Number), off = isToday && h * 60 + m < limit;
          return `<label class="rchip"><input type="radio" name="time" value="${t}" required ${off ? 'disabled' : ''} ${t === prev && !off ? 'checked' : ''}><span>${t}</span></label>`;
        }).join('')).join('');
    };

    /* ---- Calendario público: bloqueos y fechas especiales del panel + feriados/festivos ---- */
    const cal = $('#reserveCal'), grid = $('.rcal__grid', cal), info = $('.rcal__info', cal);
    let view = new Date(today.getFullYear(), today.getMonth(), 1), calData = null, calAt = 0;
    const F = window.PenacchiFechas;
    const loadCalendar = async () => {
      if (calData && Date.now() - calAt < 5 * 60e3) return;
      try { calData = await API.calendar(minISO, maxISO) || { entries: [], show: {} }; calAt = Date.now(); }
      catch (e) { calData = calData || { entries: [], show: {} }; }
      drawCal();
    };
    const dayInfo = iso => {
      const entries = (calData?.entries || []).filter(e => e.from <= iso && e.to >= iso);
      const show = calData?.show || {};
      const cats = Object.keys(F?.CATS || {}).filter(k => show[k]);
      return {
        block: entries.find(e => e.kind === 'block'),
        specials: entries.filter(e => e.kind === 'special'),
        fechas: F && cats.length ? F.between(iso, iso, cats) : []
      };
    };
    const describe = iso => {
      const d = dayInfo(iso);
      const tags = [...d.specials.map(s => s.title), ...d.fechas.map(f => f.title)];
      if (d.block) return { warn: true, html: `<strong>${longDate(iso)}</strong> · ${d.block.message || d.block.title || 'No tomamos reservas ese día.'}` };
      const extra = d.specials.find(s => s.message)?.message;
      return { html: `<strong>${longDate(iso)}</strong>${tags.length ? ' · ' + tags.join(' · ') : ''}${extra ? `<br>${extra}` : ''}` };
    };
    const showInfo = iso => {
      if (!iso) { const s = rf.date.value; info.classList.remove('is-warn'); info.innerHTML = s ? describe(s).html : 'Elegí el día de tu visita.'; return; }
      const r = describe(iso); info.classList.toggle('is-warn', !!r.warn); info.innerHTML = r.html;
    };
    const drawCal = (swap = false) => {
      const y = view.getFullYear(), m = view.getMonth();
      const mName = view.toLocaleDateString('es-AR', { month: 'long' });
      $('.rcal__month', cal).textContent = `${mName[0].toUpperCase()}${mName.slice(1)} ${y}`;
      $('[data-cal="-1"]', cal).disabled = y === today.getFullYear() && m === today.getMonth();
      $('[data-cal="1"]', cal).disabled = isoOf(new Date(y, m + 1, 1)) > maxISO;
      const lead = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
      let html = '<span></span>'.repeat(lead);
      for (let d = 1; d <= days; d++) {
        const iso = `${y}-${pad(m + 1)}-${pad(d)}`, out = iso < minISO || iso > maxISO;
        const di = out ? null : dayInfo(iso);
        const special = di?.specials[0];
        const dotsC = di ? [...di.specials.map(s => s.color || '#9A7420'), ...di.fechas.map(f => F.CATS[f.cat].color)].slice(0, 3) : [];
        const cls = ['rday', iso === minISO && 'is-today', di?.block && 'is-blocked', special && 'is-special', iso === rf.date.value && 'is-sel'].filter(Boolean).join(' ');
        const style = `--k:${lead + d}${special?.color ? `;--c:${special.color}` : ''}`;
        html += `<button type="button" class="${cls}" style="${style}" data-d="${iso}" ${out ? 'disabled' : ''}
          aria-label="${longDate(iso)}${di?.block ? ', no disponible' : ''}" aria-pressed="${iso === rf.date.value}">${d}${dotsC.length && !di.block ? `<i>${dotsC.map(c => `<b style="--c:${c}"></b>`).join('')}</i>` : ''}</button>`;
      }
      grid.innerHTML = html;
      if (swap) { grid.classList.remove('is-swap'); void grid.offsetWidth; grid.classList.add('is-swap'); }
      showInfo();
      if (cur === 0 && rModal.open) stage.style.height = steps[0].offsetHeight + 'px';   // 5 o 6 semanas
    };
    cal.addEventListener('click', e => {
      const nav = e.target.closest('[data-cal]');
      if (nav) { view = new Date(view.getFullYear(), view.getMonth() + +nav.dataset.cal, 1); drawCal(true); return; }
      const b = e.target.closest('.rday:not([disabled])'); if (!b) return;
      if (b.classList.contains('is-blocked')) { showInfo(b.dataset.d); return; }
      rf.date.value = b.dataset.d;
      $$('.rday', grid).forEach(x => { x.classList.toggle('is-sel', x === b); x.setAttribute('aria-pressed', x === b); });
      showInfo();
      drawTimes();
      rf.date.dispatchEvent(new Event('change', { bubbles: true }));
    });
    grid.addEventListener('mouseover', e => { const b = e.target.closest('.rday:not([disabled])'); if (b) showInfo(b.dataset.d); });
    grid.addEventListener('mouseleave', () => showInfo());
    grid.addEventListener('focusin', e => { const b = e.target.closest('.rday'); if (b) showInfo(b.dataset.d); });
    grid.addEventListener('keydown', e => {                       // flechas para moverse entre días
      const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!mv) return;
      const all = $$('.rday', grid), i = all.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault();
      const next = all[i + mv]; if (next && !next.disabled) next.focus();
    });

    /* ---- Cumpleaños: dd/mm o dd/mm/aaaa, se arma solo con las barras ---- */
    const bday = rf.birthday;
    const parseBday = v => {
      const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(v.trim()); if (!m) return null;
      const d = +m[1], mo = +m[2], y = m[3] ? +m[3] : null;
      const test = new Date(y || 2000, mo - 1, d);                 // 2000 es bisiesto: acepta 29/02 sin año
      if (test.getMonth() !== mo - 1 || test.getDate() !== d) return null;
      if (y && (y < 1900 || y > today.getFullYear())) return null;
      return { birth_day: d, birth_month: mo, birth_year: y };
    };
    bday.addEventListener('input', e => {
      if (e.inputType?.startsWith('delete')) return;
      let v = bday.value.replace(/[^\d]/g, '').slice(0, 8);
      if (v.length > 4) v = `${v.slice(0, 2)}/${v.slice(2, 4)}/${v.slice(4)}`;
      else if (v.length > 2) v = `${v.slice(0, 2)}/${v.slice(2)}`;
      bday.value = v;
    });
    const checkBday = () => bday.setCustomValidity(!bday.value || parseBday(bday.value) ? '' : 'Usá el formato dd/mm (por ejemplo 23/08).');
    bday.addEventListener('blur', checkBday);

    /* ---- Pasos ---- */
    const fieldsOf = i => $$('input', steps[i]).filter(f => f.name);
    const stepComplete = i => {
      checkBday();
      return fieldsOf(i).every(f => {
        if (f.type === 'radio') return !!rf.querySelector(`input[name="${f.name}"]:checked`);
        return f.required ? (f.value.trim() !== '' && f.checkValidity()) : f.checkValidity();
      });
    };
    const people = () => { const v = rf.querySelector('input[name="people"]:checked')?.value; return v === 'more' ? moreN : +v || 0; };

    const drawSum = () => {
      const parts = [];
      if (rf.date.value && cur > 0) {
        const tag = dayInfo(rf.date.value).specials[0];
        parts.push(`<button type="button" data-goto="0">${shortDate(rf.date.value)}</button>`);
        if (tag) parts.push(`<button type="button" class="is-tag" data-goto="0" style="--c:${tag.color || '#9A7420'}">${tag.title}</button>`);
      }
      const t = rf.querySelector('input[name="time"]:checked')?.value;
      if (t && cur > 1) parts.push(`<button type="button" data-goto="1">${t} h</button>`, `<button type="button" data-goto="1">${people()} ${people() === 1 ? 'persona' : 'personas'}</button>`);
      sum.innerHTML = parts.join('<span>·</span>');
      sum.hidden = !parts.length || cur === DONE;
    };
    sum.addEventListener('click', e => { const b = e.target.closest('[data-goto]'); if (b) go(+b.dataset.goto); });

    const go = i => {
      clearTimeout(advanceT);
      cur = Math.max(0, Math.min(DONE, i));
      steps.forEach((s, k) => {
        s.classList.toggle('is-on', k === cur);
        s.classList.toggle('is-past', k < cur);
        if (s.tagName === 'FIELDSET') s.disabled = k !== cur;     // solo el paso visible es enfocable
      });
      dots.forEach((d, k) => { d.classList.toggle('is-on', k === Math.min(cur, dots.length - 1)); d.classList.toggle('is-done', k < cur); });
      back.hidden = cur === 0 || cur === DONE;
      rMsg.textContent = '';
      more.hidden = rf.querySelector('input[name="people"]:checked')?.value !== 'more';
      drawSum();
      stage.style.height = steps[cur].offsetHeight + 'px';       // el panel se ajusta al alto del paso actual
      if (cur < DONE) setTimeout(() => {
        let el;
        if (cur === 0) el = $('.rday.is-sel', grid) || $('.rday:not([disabled]):not(.is-blocked)', grid);
        else if (cur === 1) el = rf.querySelector('input[name="time"]:checked') || rf.querySelector('input[name="time"]:not(:disabled)');
        else el = fieldsOf(cur).find(f => !f.value || !f.checkValidity()) || fieldsOf(cur)[0];
        el?.focus({ preventScroll: true });
      }, 420);
    };

    // Avance automático: al terminar un campo (change / Enter) con el paso completo
    const maybeAdvance = () => {
      clearTimeout(advanceT);
      if (cur >= LAST_INPUT_STEP || !stepComplete(cur)) return;
      if (cur === 1 && rf.querySelector('input[name="people"]:checked')?.value === 'more') return;   // elige cuántos y toca Continuar
      advanceT = setTimeout(() => go(cur + 1), cur === 0 ? 650 : 420);
    };
    rf.addEventListener('change', e => {
      const t = e.target;
      if (t.name === 'people') { more.hidden = t.value !== 'more'; stage.style.height = steps[cur].offsetHeight + 'px'; }
      if (t.closest('.rfield')) t.closest('.rfield').classList.toggle('is-bad', !!t.value && !t.checkValidity());
      maybeAdvance();
    });
    rf.addEventListener('input', e => { e.target.closest('.rfield')?.classList.remove('is-bad'); clearTimeout(advanceT); });
    rf.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || cur >= LAST_INPUT_STEP || cur < 2) return;
      e.preventDefault();
      const fs = fieldsOf(cur), i = fs.indexOf(e.target);
      if (stepComplete(cur)) go(cur + 1);
      else if (!e.target.value || !e.target.checkValidity()) { e.target.closest('.rfield')?.classList.add('is-bad'); e.target.reportValidity(); }
      else if (fs[i + 1]) fs[i + 1].focus();
    });
    back.addEventListener('click', () => go(cur - 1));

    // Abrir / cerrar (al cerrar se vuelve a plegar sobre la costura dorada)
    const open = () => {
      rModal.classList.remove('is-closing');
      if (!reduced) { rModal.classList.add('is-intro'); setTimeout(() => rModal.classList.remove('is-intro'), 2000); }
      drawCal(); drawTimes();
      rModal.showModal();
      stage.style.transition = 'none';                           // al abrir, el alto se fija sin animar
      go(0);                                                     // después de mostrarlo, para poder medir el paso
      void stage.offsetHeight; stage.style.transition = '';
      root.classList.add('has-modal');
      loadCalendar();
    };
    const afterClose = () => {
      root.classList.remove('has-modal');
      if (cur === DONE) {                                        // reserva enviada: la próxima arranca vacía
        rf.reset(); rf.date.value = ''; setMore(9);
        $$('.rfield', rf).forEach(f => f.classList.remove('is-bad'));
        view = new Date(today.getFullYear(), today.getMonth(), 1);
      }
    };
    const close = () => {
      if (!rModal.open || rModal.classList.contains('is-closing')) return;
      if (reduced) { rModal.close(); afterClose(); return; }
      rModal.classList.add('is-closing');
      setTimeout(() => { rModal.close(); rModal.classList.remove('is-closing'); afterClose(); }, 480);
    };
    $$('[data-open-reserve]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); open(); }));
    $('.rmodal__close', rModal).addEventListener('click', close);
    $$('[data-rclose]', rModal).forEach(b => b.addEventListener('click', close));
    rModal.addEventListener('cancel', e => { e.preventDefault(); close(); });        // Escape
    rModal.addEventListener('click', e => { if (e.target === rModal) close(); });   // clic en el fondo

    rf.addEventListener('submit', async e => {
      e.preventDefault();
      const bad = [0, 1, 2, 3].find(i => !stepComplete(i));
      if (bad !== undefined) {
        go(bad);
        if (bad === 3) { const f = fieldsOf(3).find(x => !x.checkValidity()); f?.closest('.rfield')?.classList.add('is-bad'); f?.reportValidity(); }
        return;
      }
      // Se leen de los campos (FormData omite los de los pasos deshabilitados)
      const v = n => String(rf.elements[n]?.value ?? '').trim();
      const d = {
        date: v('date'), time: v('time'), people: people(), name: v('name'), phone: v('phone'),
        email: v('email') || null, note: v('note') || null, ...(parseBday(v('birthday')) || {})
      };
      rMsg.textContent = 'Enviando…';
      const btn = rf.querySelector('[type="submit"]'); btn.disabled = true;
      try {
        await API.reserve(d);
        $('#reserveDone').textContent =
          `${d.name.split(' ')[0]}, recibimos tu pedido de mesa para ${d.people} el ${longDate(d.date)} a las ${d.time} h. Te confirmamos por teléfono o WhatsApp.`;
        go(DONE);
      } catch (err) {
        rMsg.textContent = err.code === 'NO_CONFIG' ? 'Las reservas online se habilitan muy pronto.'
          : err.code === 'P0001' ? err.message : 'No pudimos enviar la reserva. Probá más tarde.';
        if (err.code === 'P0001' && /día|fecha/i.test(err.message)) { calAt = 0; loadCalendar(); }
      } finally { btn.disabled = false; }
    });
  }

  /* ---------- Nuestra historia: slideshow pausado, solo mientras se ve ---------- */
  const slides = $('#storySlides');
  const storyCap = $('#storyCap');
  if (slides && storyCap && !reduced) {
    const pics = $$('picture', slides);
    let idx = 0, timer = 0;
    const step = () => {
      pics[idx].classList.remove('is-on');
      idx = (idx + 1) % pics.length;
      pics[idx].classList.add('is-on');
      storyCap.textContent = pics[idx].dataset.cap;
    };
    new IntersectionObserver(([e]) => {
      clearInterval(timer);
      if (e.isIntersecting) timer = setInterval(step, 9000);
    }).observe(slides);
  }

  /* ---------- Año ---------- */
  $('#year').textContent = new Date().getFullYear();
})();
