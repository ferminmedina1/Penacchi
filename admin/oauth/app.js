/* Pantalla de consentimiento OAuth: Claude (u otra app MCP) pide acceso al panel.
   Supabase Auth redirige acá con ?authorization_id=…; el usuario inicia sesión, ve qué va a
   poder hacer según su rol en cada restaurante y autoriza o cancela. */
import { sb, configured, esc, $, showLogin, ROLE_LABEL, capsList, developerEmail } from '../assets/admin.js';

const id = new URLSearchParams(location.search).get('authorization_id');

const screen = html => {
  document.body.innerHTML = `<div class="login consent"><form>${html}</form></div>`;
  document.querySelector('.consent form').addEventListener('submit', e => e.preventDefault()); // la CSP bloquea handlers inline
};
const message = (title, text) => screen(`<h1>${esc(title)}</h1><p>${text}</p>`);

async function run() {
  if (!configured) return message('PANEL', 'Falta configurar Supabase en <code>assets/js/config.js</code>.');
  if (!id) return message('PANEL', 'Este enlace de autorización no es válido. Volvé a conectar desde Claude.');

  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin(run);

  const { data, error } = await sb.auth.oauth.getAuthorizationDetails(id);
  if (error) return message('PANEL', 'La solicitud venció o ya se usó. Volvé a tocar <strong>Conectar</strong> en Claude.');
  if (!('authorization_id' in data)) { location.replace(data.redirect_url); return; }   // ya autorizado antes

  const { data: ms } = await sb.from('memberships')
    .select('role,restaurant:restaurants(name)').eq('user_id', session.user.id);
  const list = (ms || []).filter(m => m.restaurant);
  const app = esc(data.client?.name || 'Una aplicación');

  screen(`
    <h1>AUTORIZAR</h1>
    <p class="consent__who"><strong>${app}</strong> quiere acceder al panel con tu usuario<br>${esc(session.user.email)}</p>
    ${list.length ? `
      <p>Va a poder hacer exactamente lo mismo que vos, nada más:</p>
      <ul class="consent__rest">${list.map(m => `<li><strong>${esc(m.restaurant.name)}</strong> · ${String(session.user.email || '').trim().toLowerCase() === developerEmail ? 'Developer' : ROLE_LABEL[m.role]}${capsList(m.role)}</li>`).join('')}</ul>
      <p class="muted" style="font-size:.78rem">Podés quitarle el acceso cuando quieras desde el panel → <em>Conectar con Claude</em>.</p>`
    : `<p>Tu usuario no tiene acceso a ningún restaurante, así que no hay nada que autorizar.</p>`}
    <div class="consent__actions">
      <button class="btn btn--line" type="button" id="deny">Cancelar</button>
      ${list.length ? '<button class="btn" type="button" id="allow">Autorizar</button>' : ''}
    </div>
    <button class="consent__switch" type="button" id="switch">No soy yo · cambiar de cuenta</button>
    <p class="login__err" id="err" role="alert"></p>`);

  const decide = async approve => {
    document.querySelectorAll('.consent button').forEach(b => { b.disabled = true; });
    const fn = approve ? sb.auth.oauth.approveAuthorization : sb.auth.oauth.denyAuthorization;
    const { data: r, error: e } = await fn.call(sb.auth.oauth, id, { skipBrowserRedirect: true });
    if (e || !r?.redirect_url) {
      $('#err').textContent = 'No se pudo completar. Volvé a intentar desde Claude.';
      document.querySelectorAll('.consent button').forEach(b => { b.disabled = false; });
      return;
    }
    location.href = r.redirect_url;
  };
  $('#allow')?.addEventListener('click', () => decide(true));
  $('#deny').addEventListener('click', () => decide(false));
  $('#switch').addEventListener('click', async () => { await sb.auth.signOut(); run(); });
}

run();
