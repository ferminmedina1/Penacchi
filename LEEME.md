# Penacchi — web + panel de administración

Sitio estático (HTML/CSS/JS sin frameworks) + Supabase como backend, multi-restaurante.

## Estructura

```
index.html                 sitio público
assets/js/config.js        ← slug del restaurante, URL y clave publicable de Supabase, siteUrl
assets/js/api.js           llamadas públicas (solo funciones /rpc)
assets/js/order.js         "Tu cuenta": platos, QR de mesa, envío del pedido
admin/                     panel privado (login con Supabase Auth)
  mesas/ salon/ cocina/ reservas/ carta/ reportes/ correos/ qr/ equipo/
  oauth/                   pantalla "Autorizar" cuando alguien conecta Claude
supabase/functions/mcp/    servidor MCP para "Conectar con Claude" (ya desplegado)
supabase/migrations/       esquema de la base (ya aplicado en el proyecto "Restaurants")
supabase/seed_penacchi.sql alta del tenant Penacchi (ya aplicado)
supabase/opciones_penacchi.sql  más opciones por plato de Penacchi (ya aplicado, idempotente)
docs/QA.md                 checklist de pruebas
LICENSE                    todos los derechos reservados (Penacchi)
```

Las fotos originales y las referencias de diseño no están en el repo: viven en la carpeta
`Penacci - archivos privados`, junto a esta (el `.gitignore` evita que se suban por error).
Las versiones optimizadas que usa el sitio están en `assets/img/`.

## Pasos pendientes

1. **Crear el usuario del dueño**: Supabase → Authentication → Users → *Add user* (correo + contraseña).
2. **Darle acceso a Penacchi** (SQL Editor):
   ```sql
   insert into public.memberships (restaurant_id, user_id, role, name)
   select r.id, u.id, 'owner', 'Dueño'
     from public.restaurants r, auth.users u
    where r.slug = 'penacchi' and u.email = 'CORREO_DEL_DUEÑO';
   ```
   El resto del equipo se suma después desde **/admin/equipo**.
3. **Desactivar el registro público**: Authentication → Sign In / Providers → desactivar *Allow new users to sign up*.
4. **Publicar la web** en un hosting estático (Netlify, Vercel, Cloudflare Pages…) y poner la dirección final en
   `siteUrl` de `assets/js/config.js`. Recién ahí imprimir los QR desde **/admin/qr**.

## Cómo funciona el pedido desde la mesa

1. El cliente toca cualquier plato de la carta → se abre el detalle del plato (foto, descripción, opciones obligatorias, extras, preferencias, observaciones y cantidad) y lo suma a su cuenta → aparece el ícono de la cuenta arriba a la derecha con la cantidad.
2. Abre la cuenta → **Pedir la cuenta** → escanea el QR de la mesa (o escribe el código de 6 letras).
   Si escanea con la cámara del teléfono, el QR abre la web con `?mesa=CÓDIGO` y la mesa queda asignada sola.
3. Recién ahí ve los precios (base y adicionales) y el total en vivo → **Enviar pedido** → llega en tiempo real a **/admin/mesas** y **/admin/cocina** con las opciones y notas de cada plato.
4. Desde su celular también puede avisar que quiere la cuenta (la mesa pasa a estado **Pide la cuenta** en rojo suave dentro de **/admin/mesas**, diferenciándose de **Ocupada** en dorado).

## Pedidos manuales desde el panel

En **/admin/mesas**, los roles Dueño, Encargado y Salón pueden usar **+ Nuevo pedido** para elegir una mesa, platos, opciones y notas. En los pedidos abiertos también aparece **Editar** para cambiar mesa, platos, cantidades, opciones y notas; los pedidos cobrados o anulados no se pueden editar. Los precios se validan y calculan en la base de datos. Para habilitar esta función, aplicá la migración `20261210070000_admin_manual_orders.sql`.

## Fotos y opciones de cada plato (/admin/carta)

Desde **/admin/carta** (roles `owner` o `admin`) podés configurar la foto y las opciones de cada plato:

- **Foto del plato**:
  - En la columna **Foto**, tocá **+ Foto** (o la miniatura existente para reemplazarla) y elegí cualquier imagen (JPG, PNG o WebP).
  - El panel la recorta automáticamente en proporción **4:5** centrada, la convierte a **WebP** liviano y la sube al bucket público `dish-images` (aislado por carpeta `<restaurant_id>/`).
  - En la carta pública se muestra con el recorte en arco suave; para sacarla, tocá el botón **×** sobre la miniatura.
- **Opciones, extras y observaciones**:
  - En la columna **Opciones**, tocá el botón de la fila para abrir el editor del plato.
  - Podés partir de una plantilla rápida (**Tamaño**, **Guarnición**, **Bebida**, **Extras**, **Salsas**, **Sin…**, **Término de cocción**) o crear un grupo **En blanco** (hasta 12 grupos por plato y 30 opciones por grupo).
  - Para cada grupo elegís si es **Obligatoria · elige una**, **Obligatoria · elige varias**, **Opcional · una** u **Opcional · varias (extras)** (con tope **"hasta N"**).
  - Cada opción acepta un adicional **`+ $`** que se suma al precio base (`0` = sin cargo). Los importes recién se revelan cuando el cliente escanea el QR de su mesa (antes solo se indica `+ adicional`) y el servidor vuelve a validarlos y calcular el total en `place_order`.
  - Al pie del diálogo podés activar o desactivar si el cliente puede dejar **observaciones especiales** para ese plato.

## Calendario (/admin/calendario)

Al crear desde **+ Nueva**, hay plantillas agrupadas para cierres, eventos especiales y notas de coordinación. Elegir una completa el título y el detalle; las de fechas especiales también sugieren color y visibilidad, y las notas pueden proponer qué roles las ven. Las fechas seleccionadas se conservan. El campo rápido para anotar un día también ofrece las plantillas de notas.

El calendario permite ver las fechas por **Mes**, **Semana** o **Día**. Los botones **Interno** / **Web pública** cambian el contenido mostrado, no el período:

- En la vista interna y en **Web pública** (esta última con permiso para administrar el calendario web), usá **Shift+clic** para iniciar la selección en PC y **Ctrl+clic** (o **⌘+clic** en Mac) para agregar o quitar fechas puntuales. En iPhone, mantené pulsada una fecha para activar la selección y después tocá las demás. **+ Nueva** crea una entrada por cada fecha elegida; cada una queda limitada a ese día, sin afectar los intermedios.
- El acceso al **calendario interno** y a la **vista previa del calendario web** se puede conceder por separado desde **Equipo → Qué puede hacer cada rol → Administrar permisos**.
- **Fecha bloqueada**: nadie puede reservar ese día desde la web (lo valida también el servidor en `create_reservation`).
  Con *Mostrar el motivo en la web* el cliente ve el mensaje; si no, solo "No disponible".
- **Fecha especial**: se pinta con el color elegido; si es *visible en la web*, aparece destacada en el selector de fecha de la reserva con su detalle.
- **Administración por separado**: *Administrar el calendario interno* permite crear, editar y borrar fechas especiales privadas y elegir qué roles las ven. *Administrar el calendario web* permite gestionar bloqueos, publicar fechas especiales y elegir qué categorías aparecen en la reserva web. Una fecha especial publicada se administra con el permiso web; una privada, con el interno.
- **Nota**: recordatorio interno (nunca sale en la web). El permiso *Crear notas internas propias* permite dejar, editar y borrar las propias; no habilita administrar bloqueos ni fechas especiales.
- **Quién lo ve**: cada entrada elige qué roles la ven en el panel (el dueño ve todo).
- **Mostrar**: feriados nacionales, días festivos (San Valentín, Día de la Madre…), días comerciales (Hot Sale, Black Friday…),
  cumpleaños de clientes, reservas del día y notas. En la vista interna es una preferencia de cada persona; en la vista
  **Web pública** se guarda para todos y define qué ve el cliente. Las fechas salen de `assets/js/fechas.js`
  (los feriados puente se fijan por decreto cada año: cargalos como fecha especial).

## Selección múltiple

- **Reservas**: seleccioná varias filas para cambiarles el estado de una vez; cancelar en lote pide confirmación.
- **Carta**: seleccioná platos de una o más categorías para mostrarlos u ocultarlos juntos. Guardá antes los cambios pendientes de edición.
- **Correos**: seleccioná resultados filtrados para copiarlos; quitar varios correos requiere permiso de administración y confirmación.

## Permisos por rol (/admin/equipo)

En **Equipo → Qué puede hacer cada rol**, el Dueño puede activar **Administrar permisos** para conceder o retirar permisos al rol Encargado, Salón o Cocina. Los cambios se aplican a todas las personas de ese rol en el restaurante y se validan en la interfaz y mediante RLS/RPC en Supabase. Los permisos de **ver** y **administrar** se separan cuando corresponde; los permisos de administración requieren también acceso de lectura. El Dueño conserva acceso total y es el único que puede sumar o quitar integrantes, cambiar roles y administrar esta matriz.

La matriz detalla Inicio; operación de mesas y pedidos; plano del salón; comandas; reservas; calendario interno, vista web, fechas y notas; clientes y cumpleaños; carta, precios, fotos y opciones; reportes; lista de “Avisame”; mesas y códigos QR; equipo; y perfil propio. Salón puede consultar el calendario interno sin acceso a la vista web, y viceversa. Los permisos no activan funciones por fuera de las acciones propias de cada módulo; por ejemplo, permitir administrar comandas no concede permisos para cobrar pedidos ni anularlos desde Mesas (Cocina puede rechazar un pedido desde su pantalla).

Para habilitar esta función en un proyecto Supabase existente, aplicá la migración `supabase/migrations/20261210080000_role_permissions.sql` después de las migraciones anteriores.

Para habilitar el rechazo de pedidos desde **/admin/cocina**, aplicá también `supabase/migrations/20261210090000_kitchen_order_rejection.sql` después de la migración de permisos.

## Cumpleaños (/admin/birthdays)

- Cada reserva crea o actualiza al cliente (tabla `customers`, por teléfono). En el último paso de la reserva el cliente puede dejar su cumpleaños (dd/mm, año opcional).
- Lista de próximos cumpleaños, "Hoy cumplen años", barras por mes, pendientes de saludo, clientes sin fecha (con botón para pedírsela por WhatsApp), historial de reservas y aviso "Viene a festejar" si tiene una reserva cerca de su cumpleaños.
- **Configurar mensaje**: plantillas, variables `{nombre}` `{nombre_completo}` `{edad}` `{dia}` `{restaurante}` `{regalo}` y vista previa. Se guarda en `restaurants.settings.birthdays`.
- El botón de WhatsApp abre el chat con el mensaje listo y marca al cliente como saludado ese año.

## Multi-restaurante

- Cada restaurante es una fila en `public.restaurants` (tenant). Todas las tablas tienen `restaurant_id`
  con claves foráneas compuestas: un pedido no puede apuntar a una mesa o plato de otro restaurante.
- RLS aísla los datos: cada usuario ve solo los restaurantes donde tiene membresía, y según su rol
  (`owner`, `admin`, `staff`, `kitchen`).
- El público no puede leer ninguna tabla: solo usa las funciones `public_menu`, `table_info`, `place_order`,
  `request_bill`, `create_reservation` y `subscribe`, siempre con el slug del restaurante.
- **Sumar otro restaurante**: copiar `supabase/seed_penacchi.sql` cambiando slug/nombre/carta, crear su
  dueño y su membresía, y publicar una copia del sitio con su propio `restaurant` en `config.js`.
  Un usuario con varios restaurantes los cambia desde el selector del menú lateral del panel.

## Conectar con Claude (/admin → Inicio o botón de la barra lateral)

Cada persona del equipo puede conectar Claude a su usuario del panel. En Inicio, Dueño, Encargado y Developer tienen el acceso directo **Conectar a la IA**; el botón de la barra lateral sigue disponible para todos los roles.
Claude entra **con el usuario de esa persona** y solo puede hacer lo que su rol permite:

| Rol | Qué puede hacer Claude |
|---|---|
| Cocina | Ver mesas, pedidos y carta · marcar pedidos "preparando" / "servido" |
| Salón | Lo anterior + cobrar o cancelar pedidos, cerrar mesas, ver/cargar/modificar reservas |
| Encargado | Lo anterior + editar la carta (precios, disponibilidad, platos nuevos) y ver la lista de "Avisame" |
| Dueño | Todo + **reportes de ventas** (solo el dueño) y ver el equipo |

Cómo funciona: el servidor MCP (`supabase/functions/mcp`) recibe el token OAuth del usuario, consulta la
base con ese token (aplica la RLS de siempre) y además filtra las herramientas según el rol en cada restaurante.
Desde el diálogo se genera una URL personal y se muestra el comando para agregar el servidor MCP HTTP a Claude Code (`claude mcp add`). La URL es secreta; se muestra una sola vez. También se puede revocar o regenerar desde el botón. La pantalla de autorización OAuth es `/admin/oauth/`.

**Para activarlo (una sola vez, en Supabase → proyecto "Restaurants"):**

1. **Authentication → URL Configuration → Site URL**: la dirección pública de la web (ej. `https://penacchi.com.ar`).
2. **Authentication → OAuth Server**: activar *OAuth 2.1 server*, *Authorization path* = `/admin/oauth/`,
   y activar *Dynamic client registration* (Claude se registra solo).
3. **Project Settings → JWT Keys**: si sigue con la clave HS256 (legacy), pasar a una clave asimétrica (ECC/RSA).
   Supabase la recomienda para OAuth y la necesita si el cliente pide `openid`.

Redesplegar el servidor después de cambiarlo:
`supabase functions deploy mcp --project-ref xsuwatumccqwgciyhtry --no-verify-jwt --use-api`

## Seguridad

- **Datos**: todas las tablas tienen RLS; con la clave publicable solo se pueden usar las funciones `/rpc` públicas
  (carta, calendario, reservas, pedidos de mesa, pedir la cuenta, suscripción).
- **Textos de la base**: todo lo que escribe un cliente o el equipo se escapa con `esc()` antes de mostrarse como HTML
  (incluidos los avisos `toast()` del panel, que aceptan HTML). Mantener esa regla en código nuevo.
- **Content-Security-Policy** (meta en cada página): el navegador solo ejecuta scripts del sitio y de `cdn.jsdelivr.net`
  (panel). Si se agrega un script en línea al `index.html`, hay que actualizar su hash `sha256-…` en la CSP.
- **Límites anti-abuso** (`supabase/migrations/20261211130000_public_rate_limits.sql`): intentos por IP y topes por
  restaurante en reservas, suscripciones, pedidos, pedir la cuenta y consulta de mesa.
- **Panel**: no se muestra dentro de otra página (anti-clickjacking) y en **Mi perfil → Sesiones abiertas** se puede
  cerrar la sesión en todos los dispositivos.
- **En el panel de Supabase**: desactivar "Allow new users to sign up" (el equipo entra por invitación) y activar
  "Leaked password protection".
