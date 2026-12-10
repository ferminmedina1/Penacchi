/* =========================================================
   Configuración del sitio
   - restaurant: slug del tenant en la base (tabla public.restaurants).
     El mismo código sirve para otro restaurante cambiando solo este valor.
   - supabaseKey: clave PUBLICABLE (sb_publishable_...). Es pública por diseño:
     el público solo puede usar las funciones de /rpc, nunca leer tablas.
     ⚠ Nunca pegar acá la clave secreta / service_role.
   - siteUrl: dirección pública de la web (se usa para los QR de las mesas).
   ========================================================= */
window.PENACCHI_CONFIG = {
  restaurant: 'penacchi',
  supabaseUrl: 'https://xsuwatumccqwgciyhtry.supabase.co',
  supabaseKey: 'sb_publishable_-kvuH0xLLFtDHEd69x9qtw_f2pB9zlZ',
  developerEmail: 'ferminmedina22@gmail.com',
  siteUrl: '',          // ej: 'https://penacchi.com.ar' (vacío = la dirección actual)
  currency: 'ARS'
};
