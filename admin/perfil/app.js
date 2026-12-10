import { boot, ctx, sb, $, esc, toast, ago, displayRole, capsList, openClaudeDialog, confirmDialog } from '../assets/admin.js';

boot({
  page: 'perfil',
  title: 'Mi perfil',
  subtitle: 'Tus datos, tu acceso al panel y tu conexión con Claude.',
  async render(app, { user }) {
    const p = ctx.profile || {};
    const me = ctx.memberships.find(m => m.restaurant.id === ctx.rid);
    const viewing = !!ctx.viewAs;

    app.innerHTML = `
      ${viewing ? `<p class="viewas-note">Estás en <strong>Ver como</strong>: abajo ves <em>tus</em> datos de ${displayRole('owner').toLowerCase()}, no los de ${esc(ctx.viewAs.name)}.</p>` : ''}
      <div class="profile">
        <section class="card profile__id">
          <div class="profile__av">${esc(initials(p.full_name || me?.name || user.email))}</div>
          <div><h2>${esc(p.full_name || me?.name || 'Sin nombre')}</h2><p class="muted">${esc(user.email)}</p>
            <p class="profile__roles">${ctx.memberships.map(m => `<span class="chip">${esc(m.restaurant.name)} · ${displayRole(m.role)}</span>`).join(' ')}</p></div>
        </section>

        <form class="card" id="data" novalidate>
          <h2>Datos personales</h2>
          <p class="muted profile__help">Tu nombre es el que ve el resto del equipo en el panel.</p>
          <div class="grid profile__grid">
            <label class="field">Nombre y apellido<input name="full_name" required maxlength="80" autocomplete="name" value="${esc(p.full_name || me?.name || '')}"></label>
            <label class="field">Teléfono<input name="phone" type="tel" maxlength="30" autocomplete="tel" placeholder="Ej: 249 4123456" value="${esc(p.phone || '')}"></label>
          </div>
          <div class="profile__actions"><button class="btn" type="submit">Guardar datos</button></div>
        </form>

        <form class="card" id="pass" novalidate>
          <h2>Contraseña</h2>
          <p class="muted profile__help">Mínimo 8 caracteres. Se cambia para todos los restaurantes en los que trabajás.</p>
          <div class="grid profile__grid">
            <label class="field">Nueva contraseña<input name="p1" type="password" minlength="8" autocomplete="new-password" required></label>
            <label class="field">Repetila<input name="p2" type="password" minlength="8" autocomplete="new-password" required></label>
          </div>
          <p class="login__err" id="passErr" role="alert"></p>
          <div class="profile__actions"><button class="btn" type="submit">Cambiar contraseña</button></div>
        </form>

        <form class="card" id="mail" novalidate>
          <h2>Correo de acceso</h2>
          <p class="muted profile__help">Te mandamos un enlace al correo nuevo para confirmarlo. Hasta que lo confirmes seguís entrando con <strong>${esc(user.email)}</strong>.</p>
          <div class="grid profile__grid">
            <label class="field">Correo nuevo<input name="email" type="email" autocomplete="email" required></label>
          </div>
          <div class="profile__actions"><button class="btn btn--line" type="submit">Cambiar correo</button></div>
        </form>

        <section class="card">
          <h2>Qué podés hacer en ${esc(ctx.restaurant.name)}</h2>
          <p class="muted profile__help">Tu rol es <strong>${displayRole(me?.role || ctx.role)}</strong>. Si necesitás otro acceso, pedíselo al dueño.</p>
          ${capsList(me?.role || ctx.role)}
        </section>

        <section class="card">
          <h2>Claude</h2>
          <div id="claudeState"><p class="muted">Cargando…</p></div>
          <div class="profile__actions"><button class="btn btn--line" type="button" id="claude">Conectar con Claude</button></div>
        </section>

        <section class="card">
          <h2>Sesiones abiertas</h2>
          <p class="muted profile__help">Si perdiste el celular o entraste desde una computadora ajena, cerrá tu sesión en todos los dispositivos. Vas a tener que volver a entrar con tu contraseña.</p>
          <div class="profile__actions"><button class="btn btn--line" type="button" id="logoutAll">Cerrar sesión en todos los dispositivos</button></div>
        </section>
      </div>`;

    /* datos personales */
    $('#data').onsubmit = async e => {
      e.preventDefault();
      const f = e.target, name = f.full_name.value.trim();
      if (!name) { f.full_name.focus(); return toast('Escribí tu nombre.', true); }
      const btn = f.querySelector('button'); btn.disabled = true;
      const { error } = await sb.rpc('update_my_profile', { p_full_name: name, p_phone: f.phone.value.trim() || null });
      btn.disabled = false;
      if (error) return error.code === 'viewas' ? null : toast('No se pudieron guardar tus datos.', true);
      ctx.profile = { full_name: name, phone: f.phone.value.trim() || null };
      document.querySelector('.side__me span').textContent = name;
      document.querySelector('.profile__id h2').textContent = name;
      document.querySelector('.profile__av').textContent = initials(name);
      toast('Datos guardados.');
    };

    /* contraseña */
    $('#pass').onsubmit = async e => {
      e.preventDefault();
      const f = e.target, err = $('#passErr'); err.textContent = '';
      if (f.p1.value.length < 8) return (err.textContent = 'La contraseña tiene que tener al menos 8 caracteres.');
      if (f.p1.value !== f.p2.value) return (err.textContent = 'Las contraseñas no coinciden.');
      const btn = f.querySelector('button'); btn.disabled = true;
      const { error } = await sb.auth.updateUser({ password: f.p1.value });
      btn.disabled = false;
      if (error) {
        if (error.code === 'viewas' || error.status === 403 && /Ver como/.test(error.message)) return;
        err.textContent = error.code === 'same_password' ? 'Es igual a la contraseña actual.'
          : error.code === 'weak_password' ? 'Es muy débil: usá letras y números.'
          : error.code === 'reauthentication_needed' ? 'Por seguridad, cerrá sesión y volvé a entrar antes de cambiarla.'
          : 'No se pudo cambiar la contraseña.';
        return;
      }
      f.reset(); toast('Contraseña actualizada.');
    };

    /* correo */
    $('#mail').onsubmit = async e => {
      e.preventDefault();
      const f = e.target, email = f.email.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Revisá el correo.', true);
      if (email === user.email) return toast('Ese ya es tu correo.', true);
      const { error } = await sb.auth.updateUser({ email });
      if (error) return error.status === 403 && /Ver como/.test(error.message) ? null : toast(error.code === 'email_exists' ? 'Ese correo ya está en uso.' : 'No se pudo cambiar el correo.', true);
      f.reset(); toast(`Te mandamos un enlace a <strong>${esc(email)}</strong> para confirmarlo.`);
    };

    /* estado de Claude */
    const claudeState = async () => {
      const { data } = await sb.from('mcp_tokens').select('created_at,last_used_at').eq('user_id', ctx.uid).maybeSingle();
      const state = $('#claudeState');
      if (!state) return;
      state.innerHTML = data
        ? `<p><span class="claude__dot"></span> Conectado con URL personal desde el ${esc(new Date(data.created_at).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' }))}.
             ${data.last_used_at ? `Último uso ${esc(ago(data.last_used_at))}.` : 'Claude todavía no la usó.'}</p>`
        : '<p class="muted">Todavía no conectaste Claude.</p>';
    };
    /* sesiones: invalida los tokens de refresco de todos los dispositivos */
    $('#logoutAll').onclick = async () => {
      if (!(await confirmDialog('Se va a cerrar tu sesión en todos los dispositivos, incluido este.', { title: 'Cerrar todas las sesiones', confirmLabel: 'Cerrar sesiones', cancelLabel: 'Cancelar' }))) return;
      const { error } = await sb.auth.signOut({ scope: 'global' });
      if (error) return toast('No se pudieron cerrar las sesiones. Probá de nuevo.', true);
      location.reload();
    };
    $('#claude').onclick = () => { openClaudeDialog(); $('#claudeDlg').addEventListener('close', claudeState, { once: true }); };
    claudeState();
  }
});

function initials(n) { return String(n || '?').trim().split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase(); }
