import { boot, ctx, sb, $, $$, esc, toast, money, hasPermission, confirmDialog, dbErrorMessage } from '../assets/admin.js';

const CATS = { entradas: 'Entradas', pastas: 'Pastas', principales: 'Principales', postres: 'Postres', bebidas: 'Cava & Bar' };
const BUCKET = 'dish-images';

/* Tipos de grupo de opciones → min/max */
const KINDS = {
  'one-req':  { label: 'Obligatoria · elige una',      min: 1, multi: false },
  'many-req': { label: 'Obligatoria · elige varias',   min: 1, multi: true },
  'one-opt':  { label: 'Opcional · una',               min: 0, multi: false },
  'many-opt': { label: 'Opcional · varias (extras)',   min: 0, multi: true }
};
const kindOf = g => (g.min > 0 ? (g.max > 1 ? 'many-req' : 'one-req') : (g.max > 1 ? 'many-opt' : 'one-opt'));

/* Plantillas rápidas (el dueño después las ajusta) */
const TEMPLATES = {
  'Tamaño':            { kind: 'one-req',  choices: [['Chico', 0], ['Mediano', 0], ['Grande', 0]] },
  'Guarnición':        { kind: 'one-req',  choices: [['Papas fritas', 0], ['Puré', 0], ['Ensalada', 0]] },
  'Bebida':            { kind: 'one-req',  choices: [['Agua', 0], ['Gaseosa', 0], ['Limonada', 0]] },
  'Extras':            { kind: 'many-opt', choices: [['Queso', 0], ['Panceta', 0], ['Huevo', 0]] },
  'Salsas':            { kind: 'many-opt', choices: [['Chimichurri', 0], ['Criolla', 0]] },
  'Sin…':              { kind: 'many-opt', choices: [['Sin cebolla', 0], ['Sin tomate', 0], ['Sin sal', 0]] },
  'Término de cocción':{ kind: 'one-req',  choices: [['Jugoso', 0], ['A punto', 0], ['Cocido', 0]] }
};

const uid = p => p + Math.random().toString(36).slice(2, 9);

/* ---------- Foto: recorte automático 4:5 centrado + webp liviano ---------- */
async function cropToWebp(file) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('No pudimos leer esa imagen.');
  const R = 4 / 5, W = Math.min(960, bmp.width, Math.round(bmp.height * R));
  let sw = bmp.width, sh = bmp.height;
  if (sw / sh > R) sw = Math.round(sh * R); else sh = Math.round(sw / R);
  const sx = Math.round((bmp.width - sw) / 2), sy = Math.round((bmp.height - sh) * 0.45); // un poco hacia arriba: el plato suele estar al centro-abajo
  const c = document.createElement('canvas');
  c.width = W; c.height = Math.round(W / R);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(new Error('No pudimos procesar la imagen.')), 'image/webp', 0.84));
}
const pathFromUrl = url => { const m = String(url || '').match(new RegExp(`/object/public/${BUCKET}/(.+)$`)); return m ? decodeURIComponent(m[1]) : null; };

boot({
  page: 'carta',
  title: 'Carta y precios',
  subtitle: 'Los cambios se ven al instante en la web. Los precios solo los ve el cliente después de escanear el QR de su mesa.',
  actions: () => `${hasPermission('carta.manage') ? '<button class="btn btn--sm" id="add" type="button">+ Nuevo plato</button><button class="btn btn--line btn--sm" id="addCategory" type="button">+ Nueva categoría</button>' : ''}<button class="btn btn--line btn--sm" id="viewReal" type="button" aria-pressed="true">Ver tabla</button>`,
  async render(app, { onLeave }) {
    const main = app.closest('.main');
    main?.classList.add('main--carta');
    onLeave(() => main?.classList.remove('main--carta'));
    const manage = hasPermission('carta.manage');
    let dishes = [], customCategories = [];
    const selected = new Set();
    const categoryEntries = () => [...new Set([
      ...Object.keys(CATS),
      ...customCategories.map(([key]) => key),
      ...dishes.map(d => String(d.category || '').trim()).filter(Boolean)
    ])].map(key => [
      key,
      customCategories.find(([category]) => category === key)?.[1]
        || CATS[key] || key.replace(/[_-]+/g, ' ').replace(/(^|\s)[a-z]/g, part => part.toUpperCase())
    ]);
    const labelForCategory = category => categoryEntries().find(([key]) => key === category)?.[1] || category;
    const categoryOptions = selectedCategory => {
      const entries = categoryEntries();
      const selection = selectedCategory || entries[0]?.[0] || '';
      return entries.map(([key, label]) =>
        `<option value="${esc(key)}" ${key === selection ? 'selected' : ''}>${esc(label)}</option>`
      ).join('');
    };
    app.innerHTML = `
      <form class="card" id="newDish" hidden style="margin-bottom:1.2rem">
        <h2>Nuevo plato</h2>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
          <label class="field">Categoría<select class="input" name="category">${categoryOptions()}</select></label>
          <label class="field">Nombre<input class="input" name="name" required maxlength="120"></label>
          <label class="field" style="grid-column:span 2">Descripción<input class="input" name="description" maxlength="300"></label>
          <label class="field">Precio<input class="input" name="price" type="number" min="0" step="50" required></label>
        </div>
        <p class="muted" style="margin:.8rem 0 0;font-size:.8rem">La foto y las opciones (tamaño, guarnición, extras…) se cargan después, desde la fila del plato.</p>
        <div style="margin-top:1rem;display:flex;gap:.5rem"><button class="btn" type="submit">Agregar</button><button class="btn btn--line" type="button" id="cancelNew">Cancelar</button></div>
      </form>
      <div class="bulk-actions" id="bulk" hidden></div>
      <section class="real-menu" id="realMenu" aria-label="Vista de carta real">
        <div class="real-menu__toolbar">
          <div class="real-menu__nav">
            <button type="button" class="btn btn--line btn--sm" id="bookPrev" aria-label="Página anterior">← Anterior</button>
            <span id="bookPage" aria-live="polite"></span>
            <button type="button" class="btn btn--line btn--sm" id="bookNext" aria-label="Página siguiente">Siguiente →</button>
          </div>
          <div class="real-menu__filters" aria-label="Filtros de la carta">
            <label class="real-menu__filter">Categoría<select class="input" id="bookCategory"><option value="">Todas</option></select></label>
            <label class="real-menu__filter">Visibilidad<select class="input" id="bookAvailability"><option value="all">Todos</option><option value="visible">Visibles</option><option value="hidden">Ocultos</option></select></label>
            <label class="real-menu__search"><span>Buscar</span><input class="input" type="search" id="bookSearch" placeholder="Plato o descripción…" aria-label="Buscar platos"></label>
          </div>
        </div>
        <div id="bookStage"></div>
      </section>
      <div id="list" hidden></div>
      <dialog class="dlg dlg--narrow" id="photoDlg" aria-labelledby="photoTitle">
        <form class="dlg__box" id="photoForm">
          <header class="dlg__head">
            <div><p class="muted dlg__eyebrow">Imagen del plato</p><h2 id="photoTitle">Reemplazar foto</h2></div>
            <button type="button" class="opt__x" data-photo-close aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body">
            <p id="photoDishName" class="photo-upload__dish"></p>
            <div class="photo-upload__preview" id="photoPreview" aria-live="polite"><span>Vista previa</span></div>
            <label class="field photo-upload__file">Elegir imagen<input type="file" id="photoInput" accept="image/jpeg,image/png,image/webp"></label>
            <p class="photo-upload__conditions">Condiciones de la imagen: JPG, PNG o WebP; máximo 25 MB. Se recorta al centro en proporción 4:5, se optimiza y se guarda como WebP (hasta 960 px de ancho).</p>
            <p class="photo-upload__filename" id="photoFileName" aria-live="polite">Elegí una imagen para continuar.</p>
          </div>
          <footer class="dlg__foot">
            <button type="button" class="btn btn--line" data-photo-close>Cancelar</button>
            <button type="submit" class="btn" id="photoSubmit" disabled>Reemplazar imagen</button>
          </footer>
        </form>
      </dialog>
      <dialog class="dlg" id="optDlg" aria-labelledby="optTitle"></dialog>
      <dialog class="dlg dlg--narrow" id="categoryDlg" aria-labelledby="categoryTitle">
        <form class="dlg__box" id="categoryForm">
          <header class="dlg__head">
            <div><p class="muted dlg__eyebrow">Carta y precios</p><h2 id="categoryTitle">Crear categoría</h2></div>
            <button type="button" class="opt__x" data-category-close aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body category-create">
            <p class="muted">La categoría estará disponible para asignarla a un plato. Se guardará en la carta al guardar ese plato.</p>
            <label class="field">Nombre de la categoría
              <input class="input" id="categoryName" name="name" required maxlength="60" placeholder="Ej: Sin TACC" autocomplete="off">
            </label>
          </div>
          <footer class="dlg__foot">
            <button type="button" class="btn btn--line" data-category-close>Cancelar</button>
            <button type="submit" class="btn">Crear categoría</button>
          </footer>
        </form>
      </dialog>`;

    const load = async () => {
      const { data, error } = await sb.from('dishes').select('*').eq('restaurant_id', ctx.rid).order('category').order('sort').order('id');
      if (error) return toast('No se pudo cargar la carta.', true);
      dishes = data || [];
      customCategories = customCategories.filter(([key]) => dishes.some(d => d.category === key));
      const currentIds = new Set(dishes.map(d => String(d.id)));
      selected.forEach(id => { if (!currentIds.has(id)) selected.delete(id); });
      draw();
    };

    const optSummary = d => {
      const n = (d.options || []).length;
      return n ? `${n} ${n === 1 ? 'grupo' : 'grupos'}` : 'Sin opciones';
    };

    let bookPage = 0, bookQuery = '', bookCategory = '', bookAvailability = 'all';
    const bookStage = $('#bookStage');
    const matchingBookDishes = () => {
      const query = bookQuery.trim().toLocaleLowerCase('es');
      return dishes.filter(d => {
        if (bookCategory && d.category !== bookCategory) return false;
        if (bookAvailability === 'visible' && !d.available) return false;
        if (bookAvailability === 'hidden' && d.available) return false;
        return !query || [d.name, d.description, labelForCategory(d.category)]
          .some(value => String(value || '').toLocaleLowerCase('es').includes(query));
      });
    };
    const bookCategoryOptions = () => `<option value="">Todas</option>${categoryEntries()
      .map(([key, label]) => `<option value="${esc(key)}">${esc(label)}</option>`).join('')}`;
    const drawBook = () => {
      const categoryFilter = $('#bookCategory');
      const categories = categoryEntries();
      if (bookCategory && !categories.some(([key]) => key === bookCategory)) bookCategory = '';
      categoryFilter.innerHTML = bookCategoryOptions();
      categoryFilter.value = bookCategory;
      categoryFilter.dataset.previousCategory = bookCategory;
      const matching = matchingBookDishes();
      const totalPages = Math.max(1, Math.ceil(matching.length / 3));
      const spreads = Math.ceil(totalPages / 2);
      bookPage = Math.min(bookPage, spreads - 1);
      $('#bookPage').textContent = matching.length ? `Páginas ${bookPage * 2 + 1}–${Math.min(bookPage * 2 + 2, totalPages)} · ${matching.length} platos` : 'Sin resultados';
      $('#bookPrev').disabled = bookPage === 0;
      $('#bookNext').disabled = bookPage >= spreads - 1;
      const spread = matching.slice(bookPage * 6, bookPage * 6 + 6);
      const page = (items, number, side) => `<article class="real-menu__page real-menu__page--${side}">
        <p class="real-menu__eyebrow">${esc(ctx.restaurant?.name || 'Restaurant')} · Carta</p>
        ${items.length ? items.map(d => `<section class="real-menu__dish ${manage ? '' : 'real-menu__dish--readonly'}" data-book-id="${d.id}">
          <div class="real-menu__dish-head">
            ${manage ? `<button type="button" class="real-menu__photo-btn ${d.image_url ? '' : 'is-empty'}" data-book-photo aria-label="${d.image_url ? 'Cambiar' : 'Subir'} foto de ${esc(d.name)}" title="${d.image_url ? 'Cambiar foto' : 'Subir foto'}">${d.image_url ? `<img class="real-menu__photo" src="${esc(d.image_url)}" alt="" loading="lazy">` : '+ Foto'}</button>` : d.image_url ? `<img class="real-menu__photo" src="${esc(d.image_url)}" alt="" loading="lazy">` : ''}
            <div class="real-menu__dish-title">${manage ? `<input class="input" name="name" value="${esc(d.name)}" maxlength="120" aria-label="Nombre de ${esc(d.name)}">` : `<h2>${esc(d.name)}</h2>`}
              <span class="real-menu__category">${esc(labelForCategory(d.category) || 'Carta')}</span></div>
            ${manage ? `<label class="switch real-menu__availability" title="Mostrar en la carta"><input type="checkbox" name="available" ${d.available ? 'checked' : ''} aria-label="Visible en la carta"><span></span></label>` : `<span class="real-menu__status">${d.available ? 'Visible' : 'Oculto'}</span>`}
          </div>
          ${manage ? `<textarea class="input real-menu__description" name="description" maxlength="300" aria-label="Descripción de ${esc(d.name)}" placeholder="Descripción">${esc(d.description || '')}</textarea>` : `<p class="real-menu__description">${esc(d.description || '')}</p>`}
          <div class="real-menu__dish-foot">
            ${manage ? `<label class="real-menu__price"><span>$</span><input class="input w-price" type="number" name="price" min="0" step="50" value="${d.price}" aria-label="Precio de ${esc(d.name)}"></label>` : `<strong class="real-menu__price-text">${money(d.price)}</strong>`}
            ${manage ? `<div class="real-menu__actions"><button type="button" class="btn btn--line btn--sm" data-book-opts>${optSummary(d)}</button><button type="button" class="btn btn--sm" data-book-save disabled>Guardar</button></div>` : `<span class="real-menu__options">${esc(optSummary(d))}</span>`}
          </div>
        </section>`).join('') : '<p class="real-menu__empty">No se encontraron platos.</p>'}
        <span class="real-menu__number">${items.length ? number : ''}</span>
      </article>`;
      bookStage.innerHTML = `<div class="real-menu__spread" key="${bookPage}">${page(spread.slice(0, 3), bookPage * 2 + 1, 'left')}${page(spread.slice(3, 6), bookPage * 2 + 2, 'right')}</div>`;
    };

    const draw = () => {
      const newCategory = $('#newDish [name=category]');
      const selectedCategory = newCategory.value;
      newCategory.innerHTML = categoryOptions(selectedCategory);
      newCategory.dataset.previousCategory = newCategory.value;
      $('#list').innerHTML = categoryEntries().map(([k, label]) => {
        const list = dishes.filter(d => d.category === k);
        return `<section class="card" data-category="${esc(k)}" style="margin-bottom:1rem">
          <h2>${esc(label)} <small class="muted" style="font-family:var(--sans);font-size:.75rem">· ${list.length}</small></h2>
          ${list.length ? `<div class="scroll-x"><table class="table menu-edit">
            <thead><tr>${manage ? `<th><input type="checkbox" data-select-all="${esc(k)}" aria-label="Seleccionar todos los platos de ${esc(label)}"></th>` : ''}<th>Foto</th><th>Orden</th><th>Categoría</th><th>Plato</th><th>Descripción</th><th>Precio</th><th>Opciones</th><th>Visible</th><th></th></tr></thead>
            <tbody>${list.map(d => `<tr data-id="${d.id}">
              ${manage ? `<td><input type="checkbox" data-select value="${d.id}" aria-label="Seleccionar ${esc(d.name)}" ${selected.has(String(d.id)) ? 'checked' : ''}></td>` : ''}
              <td><div class="ph">
                ${manage ? `<button type="button" class="ph__img ${d.image_url ? '' : 'is-empty'}" data-photo title="${d.image_url ? 'Cambiar foto' : 'Subir foto'}">${d.image_url ? `<img src="${esc(d.image_url)}" alt="" loading="lazy">` : '+ Foto'}</button>
                ${d.image_url ? `<button type="button" class="ph__del" data-photo-del title="Quitar foto" aria-label="Quitar foto">×</button>` : ''}`
                  : d.image_url ? `<img class="ph__img" src="${esc(d.image_url)}" alt="" loading="lazy">` : '<span class="muted">—</span>'}
              </div></td>
              <td>${manage ? `<input class="input w-sort" type="number" name="sort" value="${d.sort}">` : d.sort}</td>
              <td>${manage ? `<select class="input" name="category">${categoryOptions(d.category)}</select>` : esc(labelForCategory(d.category))}</td>
              <td>${manage ? `<input class="input" name="name" value="${esc(d.name)}" maxlength="120" style="min-width:180px">` : esc(d.name)}</td>
              <td>${manage ? `<input class="input" name="description" value="${esc(d.description || '')}" maxlength="300" style="min-width:240px">` : esc(d.description || '—')}</td>
              <td>${manage ? `<input class="input w-price" type="number" name="price" min="0" step="50" value="${d.price}">` : money(d.price)}</td>
              <td>${manage ? `<button class="btn btn--line btn--sm" type="button" data-opts>${optSummary(d)}</button>` : esc(optSummary(d))}</td>
              <td>${manage ? `<label class="switch" title="Mostrar en la carta"><input type="checkbox" name="available" ${d.available ? 'checked' : ''}><span></span></label>` : d.available ? 'Visible' : 'Oculto'}</td>
              <td style="white-space:nowrap">${manage ? '<button class="btn btn--sm" data-save disabled>Guardar</button> <button class="btn btn--danger btn--sm" data-del>Borrar</button>' : ''}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted">Sin platos en esta categoría.</p>'}
        </section>`;
      }).join('');
      $('#list').querySelectorAll('select[name="category"]').forEach(select => {
        select.dataset.previousCategory = select.value;
      });
      syncBulk();
      drawBook();
    };

    /* ---------- Edición en la tabla ---------- */
    const list = $('#list');
    const realMenu = $('#realMenu');
    const viewReal = $('#viewReal');
    const categoryDlg = $('#categoryDlg');
    const categoryForm = $('#categoryForm');
    const categoryName = $('#categoryName');
    let categoryTarget = null;
    const refreshCategorySelects = () => {
      const selects = [$('#newDish [name="category"]'), ...list.querySelectorAll('select[name="category"]')];
      selects.filter(Boolean).forEach(select => {
        const value = select.value;
        select.innerHTML = categoryOptions(value);
        select.value = value;
        select.dataset.previousCategory = value;
      });
    };
    const openCategoryCreator = () => {
      categoryTarget = $('#newDish [name="category"]');
      categoryName.value = '';
      categoryDlg.showModal();
      categoryName.focus();
    };
    categoryDlg.querySelectorAll('[data-category-close]').forEach(button => button.addEventListener('click', () => categoryDlg.close()));
    categoryDlg.addEventListener('click', e => { if (e.target === categoryDlg) categoryDlg.close(); });
    categoryDlg.addEventListener('close', () => { categoryTarget = null; });
    categoryForm.addEventListener('submit', e => {
      e.preventDefault();
      const label = categoryName.value.trim();
      const key = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '');
      if (key.length < 2 || key.length > 30) return toast('Usá un nombre que permita crear una clave de 2 a 30 caracteres.', true);
      const existing = categoryEntries().find(([category, name]) =>
        category === key || name.toLocaleLowerCase('es') === label.toLocaleLowerCase('es'));
      if (!existing) customCategories.push([key, label]);
      const selectedCategory = existing?.[0] || key;
      refreshCategorySelects();
      if (categoryTarget) {
        categoryTarget.value = selectedCategory;
        categoryTarget.dataset.previousCategory = selectedCategory;
      }
      const form = $('#newDish');
      form.hidden = false;
      form.elements.category.value = selectedCategory;
      categoryDlg.close();
      form.elements.name.focus();
      toast(existing ? 'La categoría ya existía; quedó seleccionada.' : 'Categoría creada. Guardá el plato para conservarla.');
    });
    viewReal.addEventListener('click', () => {
      if (list.querySelector('.is-dirty') || bookStage.querySelector('.is-dirty')) {
        return toast('Guardá los cambios pendientes antes de cambiar la vista.', true);
      }
      const showing = realMenu.hidden;
      realMenu.hidden = !showing;
      list.hidden = showing;
      viewReal.textContent = showing ? 'Ver tabla' : 'Ver carta real';
      viewReal.setAttribute('aria-pressed', String(showing));
      if (showing) drawBook();
    });
    $('#bookSearch').addEventListener('input', e => {
      if (bookStage.querySelector('.is-dirty')) {
        e.target.value = bookQuery;
        return toast('Guardá los cambios pendientes antes de buscar.', true);
      }
      bookQuery = e.target.value;
      bookPage = 0;
      drawBook();
    });
    const updateBookFilter = e => {
      if (bookStage.querySelector('.is-dirty')) {
        e.target.value = e.target.id === 'bookCategory' ? bookCategory : bookAvailability;
        return toast('Guardá los cambios pendientes antes de cambiar los filtros.', true);
      }
      if (e.target.id === 'bookCategory') bookCategory = e.target.value;
      else bookAvailability = e.target.value;
      bookPage = 0;
      drawBook();
    };
    $('#bookCategory').addEventListener('change', updateBookFilter);
    $('#bookAvailability').addEventListener('change', updateBookFilter);
    $('#bookPrev').addEventListener('click', () => {
      if (bookStage.querySelector('.is-dirty')) return toast('Guardá los cambios pendientes antes de cambiar de página.', true);
      if (bookPage > 0) { bookPage--; drawBook(); }
    });
    $('#bookNext').addEventListener('click', () => {
      if (bookStage.querySelector('.is-dirty')) return toast('Guardá los cambios pendientes antes de cambiar de página.', true);
      const matching = matchingBookDishes();
      if (bookPage < Math.ceil(matching.length / 6) - 1) { bookPage++; drawBook(); }
    });
    bookStage.addEventListener('input', e => {
      const dish = e.target.closest('[data-book-id]');
      if (!dish || e.target.name === 'available') return;
      dish.classList.add('is-dirty');
      dish.querySelector('[data-book-save]').disabled = false;
    });
    bookStage.addEventListener('change', e => {
      const dish = e.target.closest('[data-book-id]');
      if (dish && e.target.name === 'available') {
        dish.classList.add('is-dirty');
        dish.querySelector('[data-book-save]').disabled = false;
      }
    });
    bookStage.addEventListener('click', async e => {
      const dishEl = e.target.closest('[data-book-id]');
      if (!dishEl) return;
      const dish = dishes.find(d => String(d.id) === dishEl.dataset.bookId);
      if (e.target.closest('[data-book-opts]')) {
        if (dishEl.classList.contains('is-dirty')) return toast('Guardá los cambios del plato antes de editar sus opciones.', true);
        return openOptions(dish);
      }
      if (e.target.closest('[data-book-photo]')) {
        if (dishEl.classList.contains('is-dirty') || list.querySelector('.is-dirty')) return toast('Guardá los cambios pendientes antes de cambiar una foto.', true);
        openPhotoDialog(dish);
        return;
      }
      if (!e.target.closest('[data-book-save]')) return;
      const name = dishEl.querySelector('[name="name"]').value.trim();
      const description = dishEl.querySelector('[name="description"]').value.trim();
      const priceInput = dishEl.querySelector('[name="price"]');
      const price = Number(priceInput.value);
      if (!name) return toast('El plato necesita un nombre.', true);
      if (priceInput.value === '' || !Number.isFinite(price) || price < 0) return toast('Ingresá un precio válido.', true);
      const values = {
        name, description: description || null, price,
        available: dishEl.querySelector('[name="available"]').checked
      };
      const { error } = await sb.from('dishes').update(values).eq('id', dishEl.dataset.bookId);
      if (error) return toast('No se pudo guardar.', true);
      Object.assign(dish, values);
      dishEl.classList.remove('is-dirty');
      dishEl.querySelector('[data-book-save]').disabled = true;
      const tableRow = [...list.querySelectorAll('tr[data-id]')].find(row => row.dataset.id === dishEl.dataset.bookId);
      if (tableRow) {
        tableRow.querySelector('[name="name"]').value = values.name;
        tableRow.querySelector('[name="description"]').value = values.description || '';
        tableRow.querySelector('[name="price"]').value = values.price;
        tableRow.querySelector('[name="available"]').checked = values.available;
      }
      toast('Plato guardado.');
    });

    const syncBulk = () => {
      const bulk = $('#bulk');
      const count = selected.size;
      bulk.hidden = !manage || !count;
      bulk.innerHTML = manage && count ? `
        <span>${count} platos seleccionados</span>
        <button class="btn btn--line btn--sm" type="button" data-bulk-visible="true">Mostrar en la carta</button>
        <button class="btn btn--line btn--sm" type="button" data-bulk-visible="false">Ocultar de la carta</button>
        <button class="btn btn--line btn--sm" type="button" data-clear-selection>Cancelar selección</button>` : '';
      categoryEntries().forEach(([category]) => {
        const categoryDishes = dishes.filter(d => d.category === category);
        const all = categoryDishes.length > 0 && categoryDishes.every(d => selected.has(String(d.id)));
        const header = list.querySelector(`[data-select-all="${category}"]`);
        if (header) {
          header.checked = all;
          header.indeterminate = !all && categoryDishes.some(d => selected.has(String(d.id)));
        }
      });
      list.querySelectorAll('[data-select]').forEach(x => { x.checked = selected.has(x.value); });
    };
    list.addEventListener('change', e => {
      if (e.target.matches('[data-select-all]')) {
        const category = e.target.dataset.selectAll;
        dishes.filter(d => d.category === category).forEach(d => e.target.checked ? selected.add(String(d.id)) : selected.delete(String(d.id)));
      } else if (e.target.matches('[data-select]')) {
        if (e.target.checked) selected.add(e.target.value);
        else selected.delete(e.target.value);
      } else return;
      syncBulk();
    });
    $('#bulk').addEventListener('click', async e => {
      if (e.target.closest('[data-clear-selection]')) {
        selected.clear();
        list.querySelectorAll('[data-select]').forEach(x => { x.checked = false; });
        syncBulk();
        return;
      }
      const button = e.target.closest('[data-bulk-visible]');
      if (!button) return;
      if (list.querySelector('.is-dirty')) return toast('Guardá los cambios pendientes antes de cambiar la visibilidad en lote.', true);
      const ids = [...selected];
      const available = button.dataset.bulkVisible === 'true';
      const { data, error } = await sb.from('dishes').update({ available }).eq('restaurant_id', ctx.rid).in('id', ids).select('id');
      if (error) return toast('No se pudo actualizar la visibilidad de los platos seleccionados.', true);
      if ((data || []).length !== ids.length) {
        selected.clear();
        toast(`Se actualizó la visibilidad de ${data?.length || 0} de ${ids.length} platos.`, true);
        load();
        return;
      }
      selected.clear();
      toast(available ? 'Platos visibles en la carta.' : 'Platos ocultos de la carta.');
      load();
    });
    list.addEventListener('input', e => {
      const tr = e.target.closest('tr[data-id]'); if (!tr || e.target.name === 'available') return;
      tr.classList.add('is-dirty'); tr.querySelector('[data-save]').disabled = false;
    });
    list.addEventListener('change', async e => {
      if (e.target.name === 'category') {
        const tr = e.target.closest('tr[data-id]');
        tr.classList.add('is-dirty'); tr.querySelector('[data-save]').disabled = false;
        return;
      }
      if (e.target.name !== 'available') return;
      const tr = e.target.closest('tr');
      const { error } = await sb.from('dishes').update({ available: e.target.checked }).eq('id', tr.dataset.id);
      toast(error ? 'No se pudo guardar.' : e.target.checked ? 'Plato visible en la carta.' : 'Plato oculto de la carta.', !!error);
    });

    let photoFor = null;
    const photoDlg = $('#photoDlg');
    const photoInput = $('#photoInput');
    const photoPreview = $('#photoPreview');
    const photoFileName = $('#photoFileName');
    const photoSubmit = $('#photoSubmit');
    let previewUrl = null;
    function openPhotoDialog(dish) {
      photoFor = dish;
      photoInput.value = '';
      photoSubmit.disabled = true;
      photoFileName.textContent = 'Elegí una imagen para continuar.';
      photoPreview.innerHTML = dish.image_url
        ? `<img src="${esc(dish.image_url)}" alt="Foto actual de ${esc(dish.name)}">`
        : '<span>Vista previa</span>';
      $('#photoDishName').textContent = dish.name;
      photoDlg.showModal();
      photoInput.focus();
    }

    photoDlg.querySelectorAll('[data-photo-close]').forEach(button => button.addEventListener('click', () => photoDlg.close()));
    photoDlg.addEventListener('click', e => { if (e.target === photoDlg) photoDlg.close(); });
    photoDlg.addEventListener('close', () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      photoFor = null;
      photoInput.value = '';
      photoSubmit.disabled = true;
    });
    photoInput.addEventListener('change', () => {
      const file = photoInput.files[0];
      photoSubmit.disabled = !file;
      if (!file) {
        photoFileName.textContent = 'Elegí una imagen para continuar.';
        return;
      }
      photoFileName.textContent = file.name;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(file);
      photoPreview.innerHTML = `<img src="${previewUrl}" alt="Vista previa de ${esc(file.name)}">`;
    });
    $('#photoForm').addEventListener('submit', async e => {
      e.preventDefault();
      const file = photoInput.files[0], dish = photoFor;
      if (!file || !dish) return;
      if (file.size > 25 * 1024 * 1024) return toast('La imagen es demasiado pesada (máx. 25 MB).', true);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return toast('Elegí una imagen JPG, PNG o WebP.', true);
      photoSubmit.disabled = true;
      photoSubmit.textContent = 'Subiendo…';
      toast('Recortando y subiendo la foto…');
      try {
        const blob = await cropToWebp(file);
        const path = `${ctx.rid}/${dish.id}-${Date.now().toString(36)}.webp`;
        const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000' });
        if (up.error) throw up.error;
        const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        const { data, error } = await sb.from('dishes').update({ image_url: url })
          .eq('restaurant_id', ctx.rid).eq('id', dish.id).select('id').maybeSingle();
        if (error || !data) {
          await sb.storage.from(BUCKET).remove([path]);
          if (error) throw error;
          throw new Error('No se pudo guardar la foto: el plato no está disponible o no tenés permiso.');
        }
        const old = pathFromUrl(dish.image_url);
        if (old) await sb.storage.from(BUCKET).remove([old]);
        photoDlg.close();
        toast('Foto actualizada.');
        await load();
      } catch (err) {
        toast(err.message && !err.statusCode ? esc(err.message) : 'No se pudo subir la foto.', true);
        photoSubmit.disabled = false;
      } finally {
        photoSubmit.textContent = 'Reemplazar imagen';
      }
    });

    list.addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-id]'); if (!tr) return;
      const dish = dishes.find(d => String(d.id) === tr.dataset.id);
      if (e.target.closest('[data-photo]')) {
        if (list.querySelector('.is-dirty')) return toast('Guardá los cambios pendientes antes de cambiar una foto.', true);
        openPhotoDialog(dish);
        return;
      }
      if (e.target.closest('[data-photo-del]')) {
        if (!(await confirmDialog(`¿Quitar la foto de "${dish.name}"?`, { title: 'Quitar foto', confirmLabel: 'Quitar', cancelLabel: 'Cancelar' }))) return;
        const old = pathFromUrl(dish.image_url);
        const { error } = await sb.from('dishes').update({ image_url: null }).eq('id', dish.id);
        if (error) return toast('No se pudo quitar la foto.', true);
        if (old) sb.storage.from(BUCKET).remove([old]);
        toast('Foto quitada.'); return load();
      }
      if (e.target.closest('[data-opts]')) return openOptions(dish);
      if (e.target.closest('[data-save]')) {
        const v = n => tr.querySelector(`[name="${n}"]`).value;
        if (!v('name').trim()) return toast('El plato necesita un nombre.', true);
        const priceInput = tr.querySelector('[name="price"]');
        const price = Number(priceInput.value);
        if (priceInput.value === '' || !Number.isFinite(price) || price < 0) return toast('Ingresá un precio válido.', true);
        const values = {
          category: v('category'),
          name: v('name').trim(),
          description: v('description').trim() || null,
          price,
          sort: +v('sort') || 0
        };
        const drafts = [...list.querySelectorAll('tr.is-dirty[data-id]')]
          .filter(row => row.dataset.id !== tr.dataset.id)
          .map(row => ({
            id: row.dataset.id,
            fields: [...row.querySelectorAll('[name]')].map(input => [
              input.name, input.type === 'checkbox' ? input.checked : input.value
            ])
          }));
        const { data, error } = await sb.from('dishes').update(values)
          .eq('restaurant_id', ctx.rid).eq('id', tr.dataset.id).select('id').maybeSingle();
        if (error) return toast('No se pudo guardar.', true);
        if (!data) return toast('No se pudo guardar: el plato no está disponible o no tenés permiso.', true);
        Object.assign(dishes.find(d => String(d.id) === tr.dataset.id), values);
        draw();
        drafts.forEach(draft => {
          const row = [...list.querySelectorAll('tr[data-id]')].find(x => x.dataset.id === draft.id);
          if (!row) return;
          draft.fields.forEach(([name, value]) => {
            const input = [...row.querySelectorAll('[name]')].find(x => x.name === name);
            if (!input) return;
            if (input.type === 'checkbox') input.checked = value;
            else input.value = value;
          });
          row.classList.add('is-dirty');
          row.querySelector('[data-save]').disabled = false;
        });
        toast('Plato guardado.');
      }
      if (e.target.closest('[data-del]')) {
        if (!(await confirmDialog(`¿Borrar "${dish.name}"? Si solo querés sacarlo un tiempo, mejor desactivá "Visible".`, { title: 'Borrar plato', confirmLabel: 'Borrar', cancelLabel: 'Cancelar' }))) return;
        const { error } = await sb.from('dishes').delete().eq('id', dish.id);
        if (error) return toast('No se pudo borrar.', true);
        const old = pathFromUrl(dish.image_url); if (old) sb.storage.from(BUCKET).remove([old]);
        toast('Plato borrado.'); load();
      }
    });

    /* ---------- Editor de opciones ---------- */
    const dlg = $('#optDlg');
    let editing = null, groups = [], allowNote = true, optionsDirty = false;

    function openOptions(dish) {
      editing = dish;
      groups = structuredClone(dish.options || []);
      allowNote = dish.allow_note !== false;
      optionsDirty = false;
      drawOptions();
      dlg.showModal();
    }

    async function closeOptions() {
      if (optionsDirty) {
        const keep = await confirmDialog('Hay cambios sin guardar en las opciones. ¿Querés descartarlos?', {
          title: 'Cambios sin guardar',
          confirmLabel: 'Descartar',
          cancelLabel: 'Seguir editando'
        });
        if (!keep) return;
      }
      dlg.close();
    }

    const choiceRow = (gi, c, ci) => `
      <div class="opt__choice" data-g="${gi}" data-c="${ci}">
        <input class="input" data-f="cname" value="${esc(c.name)}" maxlength="60" placeholder="Ej: Grande, Queso, Sin cebolla">
        <label class="opt__price"><span>+ $</span><input class="input" data-f="cprice" type="number" min="0" step="50" value="${c.price}"></label>
        <button type="button" class="opt__x" data-act="delc" title="Quitar opción" aria-label="Quitar opción">×</button>
      </div>`;

    function drawOptions() {
      const d = editing;
      dlg.innerHTML = `
        <form method="dialog" class="dlg__box">
          <header class="dlg__head">
            <div><p class="muted dlg__eyebrow">Opciones del plato · base ${money(d.price)}</p><h2 id="optTitle">${esc(d.name)}</h2></div>
            <button type="button" class="opt__x" data-act="close" aria-label="Cerrar">×</button>
          </header>
          <div class="dlg__body">
            <p class="muted" style="margin:0 0 1rem;font-size:.82rem">Lo que configures acá es lo que el cliente elige al tocar el plato en la carta. El precio de cada opción se suma al precio base (dejá 0 si no tiene costo).</p>
            <div class="opt__groups">
              ${groups.length ? groups.map((g, gi) => {
                const k = kindOf(g), multi = KINDS[k].multi;
                return `<fieldset class="opt__group" data-g="${gi}">
                  <div class="opt__ghead">
                    <input class="input opt__gname" data-f="gname" value="${esc(g.name)}" maxlength="60" placeholder="Nombre del grupo (ej: Tamaño)">
                    <select class="input" data-f="kind">${Object.entries(KINDS).map(([v, o]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${o.label}</option>`).join('')}</select>
                    ${multi ? `<label class="opt__max">hasta <input class="input" data-f="max" type="number" min="1" max="${g.choices.length}" value="${g.max}"></label>` : ''}
                    <span class="opt__tools">
                      <button type="button" class="opt__x" data-act="up" title="Subir" ${gi === 0 ? 'disabled' : ''}>↑</button>
                      <button type="button" class="opt__x" data-act="down" title="Bajar" ${gi === groups.length - 1 ? 'disabled' : ''}>↓</button>
                      <button type="button" class="opt__x opt__x--red" data-act="delg" title="Quitar grupo">×</button>
                    </span>
                  </div>
                  ${g.choices.map((c, ci) => choiceRow(gi, c, ci)).join('')}
                  <button type="button" class="btn btn--line btn--sm" data-act="addc" style="margin-top:.4rem">+ Opción</button>
                </fieldset>`;
              }).join('') : '<p class="empty" style="padding:1.2rem">Este plato se agrega directo, sin opciones.</p>'}
            </div>
            <div class="opt__add">
              <span class="muted">Agregar grupo:</span>
              ${Object.keys(TEMPLATES).map(t => `<button type="button" class="btn btn--line btn--sm" data-tpl="${esc(t)}">${esc(t)}</button>`).join('')}
              <button type="button" class="btn btn--line btn--sm" data-tpl="">En blanco</button>
            </div>
            <label class="opt__note"><span class="switch"><input type="checkbox" data-f="note" ${allowNote ? 'checked' : ''}><span></span></span>
              El cliente puede escribir observaciones especiales para este plato</label>
          </div>
          <footer class="dlg__foot">
            <p class="opt__err" id="optErr" role="alert"></p>
            <button type="button" class="btn btn--line" data-act="close">Cancelar</button>
            <button type="button" class="btn" data-act="save">Guardar opciones</button>
          </footer>
        </form>`;
    }

    // lee los inputs al modelo (sin redibujar, para no perder el foco)
    dlg.addEventListener('input', e => {
      const f = e.target.dataset.f; if (!f) return;
      optionsDirty = true;
      if (f === 'note') { allowNote = e.target.checked; return; }
      const gi = +e.target.closest('[data-g]')?.dataset.g, g = groups[gi];
      if (f === 'gname') g.name = e.target.value;
      if (f === 'max') g.max = Math.max(1, Math.min(+e.target.value || 1, g.choices.length));
      const ci = e.target.closest('[data-c]')?.dataset.c;
      if (f === 'cname') g.choices[ci].name = e.target.value;
      if (f === 'cprice') g.choices[ci].price = Math.max(0, +e.target.value || 0);
    });
    dlg.addEventListener('change', e => {
      if (e.target.dataset.f !== 'kind') return;
      optionsDirty = true;
      const g = groups[+e.target.closest('[data-g]').dataset.g], K = KINDS[e.target.value];
      g.min = K.min; g.max = K.multi ? Math.max(2, g.choices.length) : 1;
      if (g.max > g.choices.length) g.max = g.choices.length;
      drawOptions();
    });
    dlg.addEventListener('click', async e => {
      if (e.target === dlg) return closeOptions();
      const tpl = e.target.closest('[data-tpl]');
      if (tpl) {
        optionsDirty = true;
        const T = TEMPLATES[tpl.dataset.tpl] || { kind: 'one-req', choices: [['', 0]] };
        const K = KINDS[T.kind];
        groups.push({ id: uid('g'), name: tpl.dataset.tpl, min: K.min, max: K.multi ? T.choices.length : 1,
          choices: T.choices.map(([name, price]) => ({ id: uid('c'), name, price })) });
        drawOptions();
        dlg.querySelector('.opt__group:last-child .opt__gname')?.focus();
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      const gi = +e.target.closest('[data-g]')?.dataset.g;
      if (act === 'close') return closeOptions();
      if (act === 'addc') { optionsDirty = true; groups[gi].choices.push({ id: uid('c'), name: '', price: 0 }); drawOptions(); $$(`.opt__group[data-g="${gi}"] [data-f="cname"]`, dlg).pop()?.focus(); }
      if (act === 'delc') {
        optionsDirty = true;
        const g = groups[gi]; g.choices.splice(+e.target.closest('[data-c]').dataset.c, 1);
        if (!g.choices.length) groups.splice(gi, 1);
        else { g.max = Math.min(g.max, g.choices.length); g.min = Math.min(g.min, g.max); }
        drawOptions();
      }
      if (act === 'delg') { optionsDirty = true; groups.splice(gi, 1); drawOptions(); }
      if (act === 'up' && gi > 0) { optionsDirty = true; [groups[gi - 1], groups[gi]] = [groups[gi], groups[gi - 1]]; drawOptions(); }
      if (act === 'down' && gi < groups.length - 1) { optionsDirty = true; [groups[gi + 1], groups[gi]] = [groups[gi], groups[gi + 1]]; drawOptions(); }
      if (act === 'save') saveOptions();
    });

    async function saveOptions() {
      const err = m => { $('#optErr').textContent = m; };
      if (groups.length > 12) return err('Podés cargar hasta 12 grupos de opciones por plato.');
      const clean = [];
      for (const g of groups) {
        const name = g.name.trim();
        const choices = g.choices.map(c => ({ id: c.id, name: c.name.trim(), price: Math.min(10000000, Math.max(0, Math.round(+c.price || 0))) })).filter(c => c.name);
        if (!name) return err('Cada grupo necesita un nombre (ej: Tamaño, Extras).');
        if (!choices.length) return err(`El grupo "${name}" no tiene opciones.`);
        if (choices.length > 30) return err(`El grupo "${name}" puede tener hasta 30 opciones.`);
        const max = Math.max(1, Math.min(g.max, choices.length));
        clean.push({ id: g.id, name: name.slice(0, 60).trim(), min: Math.min(g.min, max), max, choices: choices.map(c => ({ ...c, name: c.name.slice(0, 60).trim() })) });
      }
      const { error } = await sb.from('dishes').update({ options: clean, allow_note: allowNote }).eq('id', editing.id);
      if (error) return err('No se pudo guardar. Revisá que no haya opciones repetidas o vacías.');
      optionsDirty = false;
      dlg.close(); toast('Opciones guardadas.'); load();
    }

    /* ---------- Alta ---------- */
    const form = $('#newDish');
    $('#addCategory')?.addEventListener('click', openCategoryCreator);
    $('#add')?.addEventListener('click', () => { form.hidden = false; form.name.focus(); });
    $('#cancelNew').onclick = () => { form.hidden = true; };
    form.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      d.price = +d.price; d.description ||= null;
      d.sort = Math.max(0, ...dishes.filter(x => x.category === d.category).map(x => x.sort)) + 1;
      const { error } = await sb.from('dishes').insert({ ...d, restaurant_id: ctx.rid });
      if (error) return toast('No se pudo agregar.', true);
      toast('Plato agregado.'); form.reset(); form.hidden = true; load();
    };

    await load();
  }
});
