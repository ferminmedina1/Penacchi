import { boot, ctx, can, hasPermission, sb, $, $$, esc, toast, ROLE_LABEL, PERMISSION_GROUPS, developerEmail, displayRole, confirmDialog, dbErrorMessage } from '../assets/admin.js';

boot({
  page: 'equipo',
  title: 'Equipo',
  subtitle: 'Cada persona entra con su propio usuario y ve solo lo que su rol permite.',
  async render(app, { user }) {
    const owner = can('owner');
    let rolePermissions = {};
    if (hasPermission('equipo.view')) {
      const { data, error } = await sb.rpc('role_permissions_list', { p_restaurant: ctx.rid });
      if (error) return toast('No se pudieron cargar los permisos de los roles.', true);
      rolePermissions = data || {};
    }
    app.innerHTML = `
      ${owner ? `<form class="card" id="add" style="margin-bottom:1.2rem">
        <h2>Sumar a alguien</h2>
        <p class="muted" style="margin-top:-.6rem">El usuario tiene que existir: crealo o invitalo en Supabase → Authentication → Users.</p>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));align-items:end">
          <label class="field">Correo<input name="email" type="email" required></label>
          <label class="field">Nombre<input name="name" placeholder="Opcional"></label>
          <label class="field">Rol<select name="role">${Object.entries(ROLE_LABEL).filter(([k]) => k !== 'owner').map(([k, v]) => `<option value="${k}" ${k === 'staff' ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <button class="btn" type="submit">Agregar</button>
        </div>
      </form>` : ''}
      <section class="card"><div class="scroll-x" id="list"></div></section>
      <section class="card role-permissions" style="margin-top:1rem">
        <div class="role-permissions__head">
          <div><h2>Qué puede hacer cada rol</h2>
            <p class="muted">Cada permiso se aplica a todas las personas con ese rol en este restaurante. “Ver” y “Administrar” son accesos distintos. Las restricciones se validan también en la base de datos.</p>
            <p class="muted">El Dueño conserva acceso total. Solo el Dueño puede sumar o quitar integrantes y cambiar sus roles; el Encargado puede consultar el equipo.</p>
          </div>
          ${owner ? `<div class="role-permissions__actions">
            <button type="button" class="btn btn--line btn--sm" id="editPermissions">Administrar permisos</button>
            <button type="button" class="btn btn--line btn--sm" id="cancelPermissions" hidden>Cancelar</button>
            <button type="button" class="btn btn--sm" id="savePermissions" hidden>Guardar cambios</button>
          </div>` : ''}
        </div>
        <div class="scroll-x" id="permissionsMatrix"></div>
      </section>`;

    const renderPermissions = () => {
      $('#permissionsMatrix').innerHTML = `<table class="table permission-matrix">
        <thead><tr><th>Módulo y permiso</th>${Object.entries(ROLE_LABEL).map(([role, label]) => `<th>${label}<small>${{
          owner: 'Acceso total', admin: 'Administración', staff: 'Operación de salón', kitchen: 'Operación de cocina'
        }[role]}</small></th>`).join('')}</tr></thead>
        <tbody>${PERMISSION_GROUPS.map(group => `<tr class="permission-matrix__group"><th colspan="5">${esc(group.title)}</th></tr>
          ${group.items.map(item => `<tr>
            <td><strong>${esc(item.label)}</strong><small>${esc(item.detail)}</small></td>
            ${Object.keys(ROLE_LABEL).map(role => {
              const checked = rolePermissions[role]?.[item.key] === true;
              const fixed = role === 'owner' || item.key === 'equipo.manage' || item.key === 'perfil.view';
              return `<td><label class="permission-toggle" title="${esc(item.label)} · ${esc(displayRole(role))}">
                <input type="checkbox" data-permission="${esc(item.key)}" data-role="${role}" aria-label="${esc(item.label)} · ${esc(displayRole(role))}"
                  ${checked ? 'checked' : ''} ${!owner || fixed ? 'disabled' : ''}>
                <span>${checked ? 'Sí' : 'No'}</span>
              </label></td>`;
            }).join('')}
          </tr>`).join('')}`).join('')}
        </tbody></table>`;
    };
    renderPermissions();
    if (owner) {
      let originalPermissions = structuredClone(rolePermissions);
      const editButton = $('#editPermissions'), saveButton = $('#savePermissions'), cancelButton = $('#cancelPermissions');
      const setEditing = editing => {
        app.classList.toggle('is-editing-permissions', editing);
        editButton.hidden = editing;
        saveButton.hidden = !editing;
        cancelButton.hidden = !editing;
        $$('input[data-permission]', app).forEach(input => {
          input.disabled = !editing || input.dataset.role === 'owner'
            || input.dataset.permission === 'equipo.manage' || input.dataset.permission === 'perfil.view';
        });
      };
      editButton.addEventListener('click', () => setEditing(true));
      cancelButton.addEventListener('click', () => {
        rolePermissions = structuredClone(originalPermissions);
        renderPermissions();
        setEditing(false);
      });
      saveButton.addEventListener('click', async () => {
        saveButton.disabled = true;
        const changedRoles = ['admin', 'staff', 'kitchen'].filter(role =>
          PERMISSION_GROUPS.some(group => group.items.some(item =>
            rolePermissions[role]?.[item.key] !== originalPermissions[role]?.[item.key])));
        for (const role of changedRoles) {
          const { data, error } = await sb.rpc('role_permissions_save', {
            p_restaurant: ctx.rid, p_role: role, p_permissions: rolePermissions[role]
          });
          if (error) {
            saveButton.disabled = false;
            return toast(`No se pudieron guardar los permisos de ${ROLE_LABEL[role]}.`, true);
          }
          rolePermissions[role] = data;
        }
        originalPermissions = structuredClone(rolePermissions);
        saveButton.disabled = false;
        renderPermissions();
        setEditing(false);
        toast(changedRoles.length ? 'Permisos actualizados.' : 'No había cambios para guardar.');
      });
      $('#permissionsMatrix').addEventListener('change', e => {
        const input = e.target.closest('input[data-permission]');
        if (!input) return;
        const role = input.dataset.role;
        const dependencies = {
          'mesas.manage': 'mesas.view', 'salon.manage': 'salon.view',
          'cocina.manage': 'cocina.view', 'reservas.manage': 'reservas.view',
          'calendario.internal.manage': 'calendario.internal.view',
          'calendario.web.manage': 'calendario.web.view',
          'calendario.note': 'calendario.internal.view',
          'birthdays.manage': 'birthdays.view', 'birthdays.greet': 'birthdays.view',
          'carta.manage': 'carta.view', 'correos.manage': 'correos.view', 'qr.manage': 'qr.view'
        };
        const dependent = dependencies[input.dataset.permission];
        if (input.checked && dependent) {
          rolePermissions[role][dependent] = true;
          const dependentInput = $(`input[data-role="${role}"][data-permission="${dependent}"]`, app);
          dependentInput.checked = true;
          dependentInput.nextElementSibling.textContent = 'Sí';
        } else if (!input.checked) {
          const parents = Object.keys(dependencies).filter(key => dependencies[key] === input.dataset.permission);
          parents.forEach(parent => {
            rolePermissions[role][parent] = false;
            const parentInput = $(`input[data-role="${role}"][data-permission="${parent}"]`, app);
            parentInput.checked = false;
            parentInput.nextElementSibling.textContent = 'No';
          });
        }
        rolePermissions[role][input.dataset.permission] = input.checked;
        input.nextElementSibling.textContent = input.checked ? 'Sí' : 'No';
      });
    }

    const load = async () => {
      const { data, error } = await sb.rpc('team_list', { p_restaurant: ctx.rid });
      if (error) return toast('No se pudo cargar el equipo.', true);
      $('#list').innerHTML = `<table class="table">
        <thead><tr><th>Correo</th><th>Nombre</th><th>Rol</th><th></th></tr></thead>
        <tbody>${data.map(m => {
          const me = m.user_id === user.id;
          return `<tr data-u="${m.user_id}">
            <td>${esc(m.email)}${me ? ' <span class="muted">(vos)</span>' : ''}</td>
            <td>${esc(m.name || '')}</td>
            <td>${String(m.email).trim().toLowerCase() === developerEmail
              ? displayRole(m.role, m.email)
              : owner && !me && m.role !== 'owner'
              ? `<select class="input" data-role>${Object.entries(ROLE_LABEL).filter(([k]) => k !== 'owner').map(([k, v]) => `<option value="${k}" ${k === m.role ? 'selected' : ''}>${v}</option>`).join('')}</select>`
              : ROLE_LABEL[m.role]}</td>
            <td class="num">${owner && !me && m.role !== 'owner' && String(m.email).trim().toLowerCase() !== developerEmail ? `<button class="btn btn--danger btn--sm" data-del data-email="${esc(m.email)}">Quitar</button>` : ''}</td>
          </tr>`;
        }).join('')}</tbody></table>`;
    };

    $('#add')?.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      if (f.email.value.trim().toLowerCase() === developerEmail) {
        return toast('Developer es exclusivo de Ferminmedina22; no se puede agregar ni reasignar.', true);
      }
      const { data, error } = await sb.functions.invoke('team-invite', {
        body: {
          restaurant_id: ctx.rid,
          email: f.email.value.trim(),
          role: f.role.value,
          name: f.name.value.trim() || null
        }
      });
      if (error || data?.error) return toast(dbErrorMessage(error, data?.error || 'No se pudo invitar a la persona.'), true);
      toast(data?.user_id ? 'Invitación enviada y persona agregada al equipo.' : 'Persona agregada al equipo.');
      f.reset();
      load();
    });

    app.addEventListener('focusin', e => {
      const s = e.target.closest('select[data-role]');
      if (s) s.dataset.previous = s.value;
    });
    app.addEventListener('change', async e => {
      const s = e.target.closest('select[data-role]'); if (!s) return;
      if (s.closest('tr') && s.closest('tr').querySelector('td')?.textContent.toLowerCase().includes(developerEmail)) return;
      const { error } = await sb.from('memberships').update({ role: s.value })
        .eq('restaurant_id', ctx.rid).eq('user_id', s.closest('tr').dataset.u);
      if (error) {
        s.value = s.dataset.previous;
        toast(dbErrorMessage(error, 'No se pudo cambiar el rol; se restauró el valor anterior.'), true);
      } else {
        s.dataset.previous = s.value;
        toast('Rol actualizado.');
      }
    });
    app.addEventListener('click', async e => {
      const b = e.target.closest('[data-del]'); if (!b) return;
      if (!(await confirmDialog(`¿Quitar a ${b.dataset.email} del equipo? Ya no va a poder entrar al panel de este restaurante.`, { title: 'Quitar integrante', confirmLabel: 'Quitar', cancelLabel: 'Cancelar' }))) return;
      const { error } = await sb.from('memberships').delete().eq('restaurant_id', ctx.rid).eq('user_id', b.closest('tr').dataset.u);
      if (error) return toast('No se pudo quitar.', true);
      toast('Persona quitada.'); load();
    });

    await load();
  }
});
