/* PENACCHI — fechas del calendario argentino (sin dependencias)
   Lo usan la web (selector de fecha de la reserva) y el panel (/admin/calendario).
   - holidays:   feriados nacionales (los "trasladables" se mueven al lunes según la Ley 27.399).
   - festive:    días festivos que llenan restaurantes (San Valentín, Día de la Madre, …).
   - commercial: fechas comerciales (Hot Sale, CyberMonday, Black Friday, aguinaldo, …).
   Los feriados puente los fija el Gobierno cada año por decreto: cargalos como "Fecha especial". */
(function () {
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const D = (y, m, d) => new Date(y, m - 1, d);
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  // Domingo de Pascua (algoritmo anónimo gregoriano)
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return D(y, month, day);
  }
  // n-ésimo día de la semana (0 = domingo) de un mes; n = -1 → el último
  function nth(y, m, weekday, n) {
    if (n < 0) { const last = D(y, m + 1, 0); return addDays(last, -((last.getDay() - weekday + 7) % 7)); }
    const first = D(y, m, 1);
    return addDays(first, ((weekday - first.getDay() + 7) % 7) + (n - 1) * 7);
  }
  // Feriado trasladable: martes/miércoles → lunes anterior; jueves/viernes → lunes siguiente
  function movable(d) {
    const w = d.getDay();
    if (w === 2 || w === 3) return addDays(d, -(w - 1));
    if (w === 4 || w === 5) return addDays(d, 8 - w);
    return d;
  }

  function forYear(y) {
    const e = easter(y);
    const out = [];
    const add = (cat, d, title, days = 1) => { for (let i = 0; i < days; i++) out.push({ cat, date: iso(addDays(d, i)), title }); };

    // Feriados nacionales
    add('holidays', D(y, 1, 1), 'Año Nuevo');
    add('holidays', addDays(e, -48), 'Carnaval', 2);
    add('holidays', D(y, 3, 24), 'Día de la Memoria');
    add('holidays', D(y, 4, 2), 'Día del Veterano y Caídos en Malvinas');
    add('holidays', addDays(e, -3), 'Jueves Santo (no laborable)');
    add('holidays', addDays(e, -2), 'Viernes Santo');
    add('holidays', D(y, 5, 1), 'Día del Trabajador');
    add('holidays', D(y, 5, 25), 'Revolución de Mayo');
    add('holidays', movable(D(y, 6, 17)), 'Paso a la Inmortalidad de Güemes');
    add('holidays', D(y, 6, 20), 'Día de la Bandera');
    add('holidays', D(y, 7, 9), 'Día de la Independencia');
    add('holidays', movable(D(y, 8, 17)), 'Paso a la Inmortalidad de San Martín');
    add('holidays', movable(D(y, 10, 12)), 'Día del Respeto a la Diversidad Cultural');
    add('holidays', movable(D(y, 11, 20)), 'Día de la Soberanía Nacional');
    add('holidays', D(y, 12, 8), 'Inmaculada Concepción');
    add('holidays', D(y, 12, 25), 'Navidad');

    // Días festivos (fechas para celebrar afuera)
    add('festive', D(y, 2, 14), 'San Valentín');
    add('festive', D(y, 3, 8), 'Día de la Mujer');
    add('festive', D(y, 4, 4), 'Aniversario de Tandil');
    add('festive', e, 'Pascua');
    add('festive', nth(y, 6, 0, 3), 'Día del Padre');
    add('festive', D(y, 7, 20), 'Día del Amigo');
    add('festive', nth(y, 8, 0, 3), 'Día de las Infancias');
    add('festive', D(y, 9, 21), 'Día de la Primavera y del Estudiante');
    add('festive', nth(y, 10, 0, 3), 'Día de la Madre');
    add('festive', D(y, 12, 24), 'Nochebuena');
    add('festive', D(y, 12, 31), 'Fin de Año');

    // Fechas comerciales
    add('commercial', D(y, 3, 15), 'Día del Consumidor');
    add('commercial', nth(y, 5, 1, 2), 'Hot Sale', 3);
    add('commercial', D(y, 6, 30), 'Cobro de aguinaldo (1.ª cuota)');
    add('commercial', nth(y, 11, 1, 1), 'CyberMonday', 3);
    add('commercial', nth(y, 11, 5, 4), 'Black Friday');
    add('commercial', D(y, 12, 18), 'Cobro de aguinaldo (2.ª cuota)');
    return out;
  }

  const cache = {};
  // Lista de { cat, date: 'AAAA-MM-DD', title } entre dos fechas ISO (incluidas)
  function between(fromISO, toISO, cats) {
    const y1 = +fromISO.slice(0, 4), y2 = +toISO.slice(0, 4), res = [];
    for (let y = y1; y <= y2; y++) {
      (cache[y] ||= forYear(y)).forEach(x => {
        if (x.date >= fromISO && x.date <= toISO && (!cats || cats.includes(x.cat))) res.push(x);
      });
    }
    return res.sort((a, b) => a.date.localeCompare(b.date));
  }

  window.PenacchiFechas = {
    between,
    CATS: {
      holidays:   { label: 'Feriados',          color: '#9b2c1c' },
      festive:    { label: 'Días festivos',     color: '#9A7420' },
      commercial: { label: 'Días comerciales',  color: '#4d6b3a' }
    }
  };
})();
