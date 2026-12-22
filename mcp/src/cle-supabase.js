/* La cle publiable de Supabase part dans des appels faits au nom de
   n'importe quel visiteur : elle ne doit donner aucun droit de plus que le
   sien. Une cle secrete (`sb_secret_`, ou l'ancienne `service_role`) les
   donnerait tous. Deux formes sont publiques : `sb_publishable_`, et l'ancien
   jeton dont le role est `anon`. */
export function clePublique(cle) {
  if (typeof cle !== 'string') return false;
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(cle)) return true;
  const m = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(cle);
  if (!m) return false;
  try { return JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon'; }
  catch { return false; }
}
