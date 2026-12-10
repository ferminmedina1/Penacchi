# QA del panel de administración — 10/12/2026

Recorrido módulo por módulo con los 4 roles (Dueño, Encargado, Salón, Cocina), en escritorio (1440 px) y celular (390 px),
contra el proyecto real "Restaurants" con datos de prueba marcados **QA**. Además de mirar cada pantalla, se probaron
los permisos llamando a la API con la sesión de cada rol y se ejercitaron los flujos de edición.

**Resultado general:** ninguna ruta produjo errores JS/HTTP en las matrices finales de escritorio y celular (104 recorridos: 13 rutas × 4 roles × 2 tamaños); el aislamiento
por restaurante y los permisos de la base funcionan. Los problemas están en reglas de negocio, en cálculos por fecha
y en la experiencia en celular.

**Cierre final:** las migraciones de permisos, comandas, reportes y equipo están aplicadas al proyecto vinculado. Las correcciones
de frontend, base y Edge Functions fueron validadas con Playwright y llamadas API con los cuatro roles.

**Severidad** — 🔴 Alta: dato incorrecto, pérdida de trabajo o permiso indebido · 🟠 Media: molesta o confunde en el uso diario · ⚪ Baja: detalle.
**Estado** — ⬜ Pendiente · ✅ Resuelto

## Resumen

| Severidad | Cantidad |
|---|---|
| 🔴 Alta | 6 total · 0 pendientes · 6 resueltos |
| 🟠 Media | 22 total · 0 pendientes · 22 resueltos |
| ⚪ Baja | 18 total · 0 pendientes · 18 resueltos |
| **Tickets** | **46 total · 0 pendientes · 46 resueltos** |
| ✨ Funciones nuevas pedidas | 3 |

## Tickets

| # | Módulo | Sev. | Problema | Cómo se reproduce / evidencia | Propuesta | Estado |
|---|---|---|---|---|---|---|
| QA-01 | Inicio | 🔴 | "Hoy" corta a la medianoche del navegador: los pedidos abiertos de antes de las 00:00 no cuentan. | Verificado: el inicio usa 4/12 mesas ocupadas y 3 pedidos nuevos, igual que la API; la jornada usa corte a las 06:00 en la zona horaria del restaurante. | Contar mesas y pedidos abiertos sin filtro de fecha, y definir una jornada con hora de corte (6:00). | ✅ |
| QA-02 | Inicio | 🟠 | A Cocina le muestra "Reservas hoy: 0" y "No hay reservas para hoy" aunque haya reservas. | Entrar como Cocina: hay 2 reservas hoy. Cocina no tiene permiso para leerlas, así que la consulta vuelve vacía. | Ocultar el bloque y el indicador de reservas a los roles que no las ven. | ✅ |
| QA-03 | Inicio · Reportes | 🟠 | "Ventas" suma pedidos que todavía no se cobraron (nuevo, preparando, servido). | Ventas de hoy $620.500 incluye mesas abiertas. | Separar "Cobrado" de "En curso". | ✅ |
| QA-04 | Login | 🟠 | No hay "¿Olvidaste tu contraseña?". | Con contraseña mala solo dice "Correo o contraseña incorrectos." | Agregar recuperación por correo (`resetPasswordForEmail`) con su pantalla de nueva contraseña. | ✅ |
| QA-05 | General | 🟠 | "Penacchi" está fijo en el código: título de la pestaña, pantalla de login, logo y texto alternativo de los QR, nombre del CSV de correos y categorías de la carta. | Un segundo restaurante vería la marca de Penacchi. | Tomar nombre, logo y categorías del restaurante activo. | ✅ |
| QA-06 | General | ⚪ | Las confirmaciones usan el cuadro nativo del navegador (Anular, Cerrar mesa, Borrar plato, Quitar correo…). | Se ve distinto al resto del panel y en celular queda tosco. | Un diálogo propio reutilizable. | ✅ |
| QA-07 | General | ⚪ | Si la base rechaza un cambio por permisos, el panel igual dice "guardado". | Un cambio bloqueado responde 200 con 0 filas afectadas. | Pedir la fila actualizada y avisar si no vuelve ninguna. | ✅ |
| QA-08 | Mesas | 🔴 | Cocina puede **anular** y **cobrar** pedidos. | Verificado en UI y API: Cocina no ve botones de anular/cobrar; cobro, anulación y retrocesos reciben 403; solo se permiten nuevo→preparando y preparando→servido. | Ocultar esas acciones a Cocina y bloquear transiciones inválidas en la base. | ✅ |
| QA-09 | Mesas · QR | 🟠 | Si se desactiva una mesa con pedidos abiertos, esos pedidos desaparecen de Mesas y no se pueden cobrar. | Mesas solo carga mesas activas. | No permitir desactivar una mesa con pedidos abiertos, o mostrarla igual hasta cerrarla. | ✅ |
| QA-10 | Mesas | ⚪ | Las tarjetas tienen alturas muy distintas y dejan huecos grandes. | Ver Mesa 2 y Mesa 4 bajo tarjetas largas. | Distribución en columnas (masonry) o tarjetas compactas. | ✅ |
| QA-11 | Mesas | 🟠 | En celular el plano se ve diminuto y es la vista por defecto. | 390 px: mesas de unos 20 px, imposibles de tocar. | En pantallas chicas abrir en "Lista". | ✅ |
| QA-12 | Mesas · Cocina | ⚪ | El refresco cada 60 s y cada evento redibuja toda la pantalla. | Se pierde el foco y la posición si justo se estaba tocando un botón. | Actualizar solo lo que cambió. | ✅ |
| QA-13 | Cocina | 🟠 | No hay botón para activar avisos: el sonido de pedido nuevo no suena hasta que alguien toca la pantalla. | Los navegadores bloquean el audio sin interacción previa. Mesas tiene el botón, Cocina no. | Agregar "Activar avisos" en Cocina. | ✅ |
| QA-14 | Cocina | 🟠 | "Listo · servir" pasa el pedido directo a "servido": no existe "listo para retirar". | El salón no distingue lo que espera en el pase de lo que ya está en la mesa. | Agregar el estado "listo" entre "preparando" y "servido". | ✅ |
| QA-15 | Cocina | ⚪ | La demora se mide desde que entra el pedido, no desde que se empezó a preparar. | — | Guardar la hora de inicio de preparación. | ✅ |
| QA-16 | Reservas | 🟠 | Una reserva cargada no se puede editar (nombre, fecha, hora, personas, nota) y el alta no tiene correo. | El formulario solo tiene name, phone, date, time, people, note; la tabla solo permite cambiar mesa y estado. | Botón "Editar" que abra el formulario con los datos; sumar el correo. | ✅ |
| QA-17 | Reservas | 🟠 | Al asignar una mesa no avisa si ya está reservada a la misma hora. | — | Avisar si hay superposición (± 2 h). | ✅ |
| QA-18 | Reservas | ⚪ | Encabezado del día mal capitalizado: "Jueves, 10 **De** Diciembre". | `text-transform: capitalize`. | Capitalizar solo la primera letra. | ✅ |
| QA-19 | Reservas | 🟠 | En celular la tabla se corta: Mesa y Estado quedan fuera de pantalla. | 390 px. | Mostrar cada reserva como tarjeta en pantallas chicas. | ✅ |
| QA-20 | Reservas · Equipo | ⚪ | Si falla un guardado desde un selector, este queda mostrando el valor nuevo. | — | Volver al valor anterior si hay error. | ✅ |
| QA-21 | Reservas | ⚪ | No hay búsqueda por nombre o teléfono, y el enlace de WhatsApp arma mal números con 0 o 15. | "02494 15…" genera un número inválido. | Buscador y normalización de teléfonos argentinos. | ✅ |
| QA-22 | Carta | 🔴 | Guardar una fila **descarta** los cambios sin guardar de las demás filas. | Verificado en tabla y "Carta real": guardar una fila conserva el borrador visible de otra fila y solo persiste la fila guardada. | Recargar solo la fila guardada, o un "Guardar todo". | ✅ |
| QA-23 | Carta | 🔴 | Las categorías están fijas en el código (las 5 de Penacchi): un plato de otra categoría no aparece en el panel, y no se puede cambiar la categoría de un plato. | Verificado con un plato temporal de categoría `pizzas`: aparece, se puede mover a `pastas`, persiste y se limpia. | Categorías tomadas de los platos y selector de categoría en cada fila. | ✅ |
| QA-24 | Carta | 🟠 | Un precio vacío se guarda como $0 sin aviso. | Borrar el precio: el botón Guardar queda habilitado. | Validar el precio antes de guardar. | ✅ |
| QA-25 | Carta | 🟠 | La tabla no entra ni a 1440 px: el botón "Borrar" queda cortado; en celular hay que desplazar de costado. | Captura de escritorio. | Acciones en un menú "⋯" o tarjetas en celular. | ✅ |
| QA-26 | Carta | ⚪ | El editor de opciones se cierra al tocar fuera y pierde lo cargado sin avisar. | — | Pedir confirmación si hay cambios. | ✅ |
| QA-27 | Plano del salón | 🟠 | Los números se guardan en cada tecla: escribir "12" intenta guardar "1" primero y salta "Ese número de mesa ya existe". | Probado con la Mesa 2. | Guardar al salir del campo (blur o Enter). | ✅ |
| QA-28 | Plano del salón | 🟠 | Medidas fuera de rango muestran el error técnico de la base. | Ancho 1 m: *new row for relation "floors" violates check constraint "floors_width_check"*. | Validar el rango y mostrar un mensaje claro. | ✅ |
| QA-29 | Plano del salón | 🟠 | En celular el editor no se puede usar (plano al 20 %, todo es arrastrar). | 390 px. | Avisar "Editá el plano desde una computadora" y mostrarlo solo para ver. | ✅ |
| QA-30 | Plano · Equipo | ⚪ | "Empleados" del plano y "Equipo" del panel son dos listas separadas de personas. | Confunde a quién cargar dónde. | Explicarlo en pantalla o vincular empleado con usuario. | ✅ |
| QA-31 | Plano del salón | ⚪ | Deshacer (Ctrl+Z) no cubre agregar ni borrar elementos. | — | Incluir altas y bajas en el historial. | ✅ |
| QA-32 | Reportes | 🟠 | "Reportes solo para el dueño" es solo visual: Encargado, Salón y Cocina pueden leer todos los pedidos con sus totales desde la API. | Encargado: GET /orders devuelve los 18 pedidos. | Limitar el historial (pedidos cerrados de días anteriores) al dueño en la base. | ✅ |
| QA-33 | Reportes | ⚪ | Las etiquetas del eje de los gráficos son ilegibles (muy chicas). | Captura de escritorio. | Subir el tamaño o mostrar menos etiquetas. | ✅ |
| QA-34 | Reportes | ⚪ | Tope de 5000 pedidos sin aviso (90 días puede quedar cortado) y sin rango de fechas personalizado. | — | Calcular en la base y agregar "desde / hasta". | ✅ |
| QA-35 | Reportes · Reservas | ⚪ | Usa la zona horaria del navegador y no la del restaurante. | — | Usar `restaurants.timezone`. | ✅ |
| QA-36 | Correos | ⚪ | Una búsqueda sin resultados dice "Todavía no hay correos". | Buscar "zzz". | "Ningún correo coincide con la búsqueda". | ✅ |
| QA-37 | Correos | ⚪ | "Copiar todos" ignora el filtro de búsqueda. | — | Copiar lo filtrado. | ✅ |
| QA-38 | Correos | ⚪ | En celular el botón "Quitar" queda cortado contra el borde. | 390 px. | Ajustar la tabla en pantallas chicas. | ✅ |
| QA-39 | Mesas y QR | ⚪ | No se puede cambiar el número de una mesa ni borrarla desde acá (solo desde el plano). | — | Unificar o enlazar al plano. | ✅ |
| QA-40 | Mesas y QR | ⚪ | El campo Zona vacío muestra "Salón, patio…" y parece un valor cargado. | Todas las mesas. | Placeholder más tenue o "Sin zona". | ✅ |
| QA-41 | Equipo | 🟠 | La descripción de roles está desactualizada: dice que el Encargado ve reportes y no ve el equipo (es al revés). | Equipo → "Qué puede hacer cada rol". | Actualizar los textos. | ✅ |
| QA-42 | Equipo | 🟠 | Un dueño puede quitar o degradar a otro dueño, incluido el principal, sin protección. | El dueño QA ve "Quitar" y el selector de rol sobre el dueño real. | Marcar un dueño principal que no se pueda quitar, o exigir que quede al menos uno. | ✅ |
| QA-43 | Equipo | 🟠 | No se puede invitar desde el panel: hay que crear el usuario en Supabase a mano. | Texto de ayuda del formulario. | Invitación por correo con una función del servidor. | ✅ |
| QA-44 | Equipo | ⚪ | No se puede editar el nombre de un miembro. | — | Cubierto en parte por **Mi perfil** (cada uno edita el suyo). | ✅ |
| QA-45 | Equipo | ⚪ | Los errores muestran el mensaje crudo de la base. | — | Traducir los errores comunes. | ✅ |
| QA-46 | Conectar con Claude | 🔴 | El diálogo muestra "No se pudieron cargar las conexiones" y el flujo OAuth no funciona sin configurar el dashboard de Supabase. | Abrir el botón con cualquier rol. | Rediseño con URL personal (Generar URL / Revocar). | ✅ |

## Funciones nuevas pedidas

| # | Función | Estado |
|---|---|---|
| NEW-1 | **Conectar con Claude** con URL personal: estado de conexión, 4 pasos, Generar URL, copiar y revocar. | ✅ |
| NEW-2 | **Ver como**: desde el inicio, el dueño elige rol y usuario y ve el panel como esa persona (sin guardar cambios). | ✅ |
| NEW-3 | **Mi perfil**: nombre, teléfono, correo, contraseña y restaurantes/roles de cada usuario. | ✅ |

## Datos de prueba que quedaron cargados

Todo lo de prueba lleva "QA" en el nombre o en la nota:

- Usuarios `qa-owner`, `qa-admin`, `qa-staff` y `qa-kitchen` (@penacchi.test).
- 18 pedidos con la nota "QA pedido de prueba…".
- 7 reservas "QA …".
- 3 correos `qa1-3@penacchi.test`.
