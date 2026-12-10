/* PENACCHI — cliente mínimo de la API de Supabase para el sitio público (sin librerías) */
(() => {
  const C = window.PENACCHI_CONFIG || {};
  const live = !!(C.supabaseUrl && C.supabaseKey && C.restaurant);

  async function rest(path, { method = 'GET', body, prefer } = {}) {
    if (!live) throw Object.assign(new Error('Sistema no configurado'), { code: 'NO_CONFIG' });
    const headers = { apikey: C.supabaseKey, 'Content-Type': 'application/json' };
    if (C.supabaseKey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + C.supabaseKey; // clave anon legacy (JWT)
    if (prefer) headers.Prefer = prefer;
    const r = await fetch(C.supabaseUrl.replace(/\/$/, '') + '/rest/v1/' + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw Object.assign(new Error(e.message || r.statusText), { code: e.code, status: r.status });
    }
    return r.status === 204 || r.headers.get('content-length') === '0' ? null : r.json();
  }

  // Todas las llamadas públicas van a funciones /rpc con el slug del restaurante (tenant)
  const rpc = (fn, args) => rest('rpc/' + fn, { method: 'POST', body: { p_slug: C.restaurant, ...args } });

  const fmt =new Intl.NumberFormat('es-AR', { style: 'currency', currency: C.currency || 'ARS', maximumFractionDigits: 0 });

  window.PenacchiAPI = {
    live,
    money: n => fmt.format(Number(n) || 0),
    menu: () => rpc('public_menu', {}),
    tableInfo: code => rpc('table_info', { p_code: code }),
    placeOrder: (code, items, note) => rpc('place_order', { p_code: code, p_items: items, p_note: note || null }),
    requestBill: code => rpc('request_bill', { p_code: code }),
    subscribe: email => rpc('subscribe', { p_email: email }),
    // Calendario público: bloqueos, fechas especiales y qué feriados/festivos mostrar
    calendar: (from, to) => rpc('public_calendar', { p_from: from, p_to: to }),
    reserve: d => rpc('create_reservation', {
      p_name: d.name, p_phone: d.phone, p_date: d.date, p_time: d.time, p_people: d.people,
      p_email: d.email || null, p_note: d.note || null,
      p_birth_day: d.birth_day || null, p_birth_month: d.birth_month || null, p_birth_year: d.birth_year || null
    })
  };
})();
