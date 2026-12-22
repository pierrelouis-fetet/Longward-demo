/* La connexion en mode comptes (comptes.js) : l'adresse, un code recu par
   e-mail, puis la meme page de consentement que le mode historique.

   L'identite est celle de l'app publique : Supabase verifie le code et rend
   l'identifiant du compte. Le connecteur ne cree jamais de compte
   (`create_user: false`) et ne garde rien de la session Supabase, fermee
   aussitot. Les freins sont ceux de l'app, sur les memes seaux.

   Rien n'est ecrit dans KV avant l'identification : la demande et l'adresse
   voyagent dans un cookie chiffre propre au parcours. La page dit la meme
   chose qu'une adresse ait un compte ou non. */

import {
  aleatoire, cookieParcours, cookieSession, echapper, egal, empreinteTexte, lireCookie, lireCorpsBorne, NOM_SESSION,
  origineValide, ouvrir, page, pageErreur, presenterConsentement, retourPermis, sceller,
} from './connexion.js';
import { compteValide, generationValide } from './comptes.js';
import { clePublique } from './cle-supabase.js';
import { langueDe, texteDe } from './textes.js';
import { journaliser } from './journal.js';

const DUREE_PARCOURS = 600;
const MAX_COOKIE = 3500;
const NOM_PREUVE = 'lw-preuve';
const DELAI_FOURNISSEUR = 10000;
/* Les freins de l'app (`ABUS`, `_worker.js` ; un test compare). */
export const ABUS = {
  mailParAdresse: { plafond: 3, fenetre: 900 },
  mailParIp: { plafond: 12, fenetre: 3600 },
  essaisParAdresse: { plafond: 10, fenetre: 900 },
};
const DEC = new TextDecoder();
const maintenant = () => Math.floor(Date.now() / 1000);
const t = (l, cle, v) => echapper(texteDe(l, cle, v));

/* --- la configuration ---------------------------------------------------- */

const adresseHttps = (valeur, hoteValide = () => true) => {
  try {
    const u = new URL(valeur);
    return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && hoteValide(u.hostname) ? u : null;
  } catch { return null; }
};
const entier = (valeur, defaut) => {
  if (valeur === undefined) return defaut;
  return /^[1-9]\d{0,3}$/.test(String(valeur)) && Number(valeur) <= 1000 ? Number(valeur) : null;
};
const porte = (liaison, ...methodes) => !!liaison && methodes.every(m => typeof liaison[m] === 'function');
/* Les reglages du mode historique : poses ici, meme vides, ils disent une
   configuration melangee. Et la cle d'administration de Supabase, dont le
   connecteur n'a aucun usage. */
const INTERDITS = ['ETAT_CLE', 'EMAIL_AUTORISE', 'ACCESS_TEAM_DOMAIN', 'ACCESS_CLIENT_ID', 'ACCESS_CLIENT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY'];

export function configurationComptes(env, origine) {
  const manque = origine ? [] : ['URL_MCP'];
  const exiger = (nom, valeur) => { if (valeur === null || valeur === undefined || valeur === false) manque.push(nom); return valeur; };
  exiger('UTILISATEURS', env.UTILISATEURS === 'comptes');
  for (const nom of INTERDITS) if (env[nom] !== undefined) manque.push(nom);
  exiger('CLE_COOKIE', typeof env.CLE_COOKIE === 'string' && env.CLE_COOKIE.length >= 43);
  const supabase = exiger('SUPABASE_URL', adresseHttps(env.SUPABASE_URL, h => /^[a-z0-9-]+\.supabase\.co$/.test(h)));
  exiger('SUPABASE_PUBLISHABLE_KEY', clePublique(env.SUPABASE_PUBLISHABLE_KEY));
  const app = exiger('URL_APP', adresseHttps(env.URL_APP));
  const quotaCompte = exiger('QUOTA_COMPTE_JOUR', entier(env.QUOTA_COMPTE_JOUR, 20));
  const quotaTous = exiger('QUOTA_GLOBAL_JOUR', entier(env.QUOTA_GLOBAL_JOUR, 40));
  /* Les deux cles de Turnstile, ou aucune. */
  const site = env.TURNSTILE_SITE_KEY || null;
  const secret = env.TURNSTILE_SECRET_KEY || null;
  exiger('TURNSTILE', !!site === !!secret && (site === null || (typeof site === 'string' && typeof secret === 'string')));
  exiger('DB', porte(env.DB, 'prepare', 'batch'));
  exiger('WEALTH', porte(env.WEALTH, 'get', 'getWithMetadata', 'put', 'delete', 'list'));
  exiger('OAUTH_KV', porte(env.OAUTH_KV, 'get', 'getWithMetadata', 'put', 'delete', 'list'));
  return {
    comptes: true, pret: manque.length === 0, manque, origine,
    hote: origine ? new URL(origine).host : null,
    cleCookie: env.CLE_COOKIE, urlApp: app?.href ?? null,
    supabaseUrl: supabase?.origin ?? null, supabaseCle: env.SUPABASE_PUBLISHABLE_KEY,
    turnstileSite: site, turnstileSecret: secret, quotaCompte, quotaTous,
  };
}

/* --- le parcours, dans son cookie ------------------------------------------ */

const nomParcours = id => `__Host-lw-parcours-${id}`;

/* Le cookie du parcours `id`, ou null s'il depasse ce qu'un navigateur garde. */
async function poserParcours(conf, id, charge) {
  const nom = nomParcours(id);
  const cookie = cookieParcours(nom, await sceller(conf.cleCookie, nom, { v: 2, ...charge, e: maintenant() + DUREE_PARCOURS }), DUREE_PARCOURS);
  return cookie.length > MAX_COOKIE ? null : cookie;
}
async function lireParcours(request, conf, id, etape) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{12}$/.test(id)) return null;
  const valeur = lireCookie(request, nomParcours(id));
  const c = valeur ? await ouvrir(conf.cleCookie, nomParcours(id), valeur) : null;
  return c && c.v === 2 && c.t === etape && c.e > maintenant() ? c : null;
}

/* GET /authorize (`q`) ou /connexion (`r`) : la page de l'adresse. */
export async function demanderAdresse(request, conf, { q = null, r = null }) {
  const id = aleatoire(9);
  const cookie = await poserParcours(conf, id, { t: 'adresse', ...(q !== null ? { q } : { r }) });
  if (!cookie) {
    journaliser('autorisation_refusee', { motif: 'cookie_trop_grand' });
    return pageErreur(request, 'erreur_requete', 400);
  }
  journaliser(q !== null ? 'autorisation_debut' : 'session_debut', {});
  return pageAdresse(request, conf, id, { cookie });
}

const STYLE_CHAMP = 'form.colonne{flex-direction:column;align-items:flex-start}input.champ{font:inherit;padding:.5rem;width:100%;max-width:22rem;box-sizing:border-box;border:1px solid #8a93a6;border-radius:.5rem}';

function pageAdresse(request, conf, id, { erreur = null, statut = 200, cookie = null } = {}) {
  const l = langueDe(request);
  const titre = texteDe(l, 'c_adresse_titre');
  const corps = `<h1>${echapper(titre)}</h1><p>${t(l, 'c_adresse_texte')}</p>`
    + (erreur ? `<p class="prudence" role="alert">${t(l, erreur)}</p>` : '')
    + `<form method="post" action="/connexion/adresse" class="colonne"><input type="hidden" name="parcours" value="${echapper(id)}">`
    + `<label for="adresse">${t(l, 'c_adresse_champ')}</label>`
    + '<input class="champ" id="adresse" name="adresse" type="email" autocomplete="email" maxlength="254" required autofocus>'
    + (conf.turnstileSite ? `<div class="cf-turnstile" data-sitekey="${echapper(conf.turnstileSite)}"></div>` : '')
    + `<button class="oui">${t(l, 'c_adresse_bouton')}</button></form>`
    + (conf.turnstileSite ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : '');
  return page(l, titre, corps, { statut, style: STYLE_CHAMP, turnstile: !!conf.turnstileSite, entetes: cookie ? { 'Set-Cookie': cookie } : {} });
}

function pageCode(request, conf, id, charge, { erreur = null, statut = 200, cookie = null } = {}) {
  const l = langueDe(request);
  const titre = texteDe(l, 'c_code_titre');
  const debut = charge.q !== undefined ? '/authorize' + charge.q : '/connexion?retour=' + encodeURIComponent(charge.r);
  const corps = `<h1>${echapper(titre)}</h1><p>${t(l, 'c_code_texte', { adresse: charge.m })}</p>`
    + (erreur ? `<p class="prudence" role="alert">${t(l, erreur)}</p>` : '')
    + `<form method="post" action="/connexion/code" class="colonne"><input type="hidden" name="parcours" value="${echapper(id)}">`
    + `<label for="code">${t(l, 'c_code_champ')}</label>`
    + '<input class="champ" id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required autofocus>'
    + `<button class="oui">${t(l, 'c_code_bouton')}</button></form>`
    + `<p><a href="${echapper(debut)}">${t(l, 'c_recommencer')}</a></p>`;
  return page(l, titre, corps, { statut, style: STYLE_CHAMP, entetes: cookie ? { 'Set-Cookie': cookie } : {} });
}

/* Un formulaire de ces pages : de cette origine, borne, sans champ double. */
async function lireFormulaire(request, conf) {
  if (request.method !== 'POST') return { refus: pageErreur(request, 'erreur_requete', 405) };
  if (!origineValide(request, conf)) {
    journaliser('connexion_refusee', { motif: 'origine' });
    return { refus: pageErreur(request, 'erreur_requete', 403) };
  }
  const corps = await lireCorpsBorne(request, 8192);
  if (corps === null) return { refus: pageErreur(request, 'erreur_requete', 413) };
  const p = new URLSearchParams(DEC.decode(corps));
  for (const k of p.keys()) if (p.getAll(k).length !== 1) return { refus: pageErreur(request, 'erreur_requete', 400) };
  return { p };
}

/* --- Supabase et Turnstile -------------------------------------------------- */

async function supabase(conf, chemin, corps, jeton = null) {
  const r = await fetch(conf.supabaseUrl + chemin, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(DELAI_FOURNISSEUR),
    headers: { apikey: conf.supabaseCle, 'Content-Type': 'application/json', ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}) },
    body: JSON.stringify(corps),
  });
  return { ok: r.ok, statut: r.status, lire: () => r.json() };
}

/* 'ok', 'refus' ou 'panne' : injoignable, le controle ne laisse pas passer. */
async function controlerTurnstile(request, conf, jeton) {
  if (!conf.turnstileSecret) return 'ok';
  if (!jeton) return 'refus';
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(DELAI_FOURNISSEUR),
      body: new URLSearchParams({ secret: conf.turnstileSecret, response: jeton, remoteip: adresseIp(request) }),
    });
    if (!r.ok) return 'panne';
    return (await r.json())?.success === true ? 'ok' : 'refus';
  } catch { return 'panne'; }
}

const adresseIp = request => request.headers.get('CF-Connecting-IP') || 'ip-inconnue';

/* --- les deux etapes ----------------------------------------------------------- */

/* POST /connexion/adresse : envoie le code. */
export async function recevoirAdresse(request, env, conf) {
  const { p, refus } = await lireFormulaire(request, conf);
  if (refus) return refus;
  const id = p.get('parcours');
  const charge = await lireParcours(request, conf, id, 'adresse');
  if (!charge) return pageErreur(request, 'erreur_expire', 400);
  const refuser = (motif, erreur, statut) => {
    journaliser('connexion_refusee', { motif });
    return pageAdresse(request, conf, id, { erreur, statut });
  };
  const adresse = (p.get('adresse') || '').trim().toLowerCase();
  if (adresse.length > 254 || !/^\S+@\S+\.\S+$/.test(adresse)) return refuser('adresse_invalide', 'c_adresse_invalide', 400);
  try {
    if (!await env.COMPTES.freiner(`otp:ip:${adresseIp(request)}`, ABUS.mailParIp)) return refuser('frein_ip', 'c_trop', 429);
    const humain = await controlerTurnstile(request, conf, p.get('cf-turnstile-response'));
    if (humain === 'panne') return refuser('turnstile_injoignable', 'erreur_fournisseur', 503);
    if (humain !== 'ok') return refuser('turnstile', 'c_robot', 400);
    if (!await env.COMPTES.freiner(`otp:mail:${adresse}`, ABUS.mailParAdresse)) return refuser('frein_adresse', 'c_trop', 429);
    /* Le statut seul decide : une adresse sans compte est refusee par
       Supabase, et la page n'en dit rien. */
    const envoi = await supabase(conf, '/auth/v1/otp', { email: adresse, create_user: false });
    if (envoi.statut === 429) return refuser('fournisseur_frein', 'c_trop', 429);
    if (!envoi.ok && !(envoi.statut >= 400 && envoi.statut < 500)) return refuser('fournisseur', 'erreur_fournisseur', 502);
  } catch { return refuser('indisponible', 'erreur_fournisseur', 503); }
  const suite = { t: 'code', m: adresse, ...(charge.q !== undefined ? { q: charge.q } : { r: charge.r }) };
  const cookie = await poserParcours(conf, id, suite);
  if (!cookie) return refuser('cookie_trop_grand', 'c_adresse_invalide', 400);
  journaliser('code_demande', {});
  return pageCode(request, conf, id, suite, { cookie });
}

/* POST /connexion/code : verifie le code, puis reprend le parcours. */
export async function recevoirCode(request, env, conf, ctx) {
  const { p, refus } = await lireFormulaire(request, conf);
  if (refus) return refus;
  const id = p.get('parcours');
  const charge = await lireParcours(request, conf, id, 'code');
  if (!charge || typeof charge.m !== 'string') return pageErreur(request, 'erreur_expire', 400);
  const refuser = (motif, erreur, statut) => {
    journaliser('connexion_refusee', { motif });
    return pageCode(request, conf, id, charge, { erreur, statut });
  };
  const code = (p.get('code') || '').replace(/\s/g, '');
  if (!/^\d{6,8}$/.test(code)) return refuser('code_invalide', 'c_code_faux', 400);
  let rendu;
  try {
    if (!await env.COMPTES.freiner(`code:mail:${charge.m}`, ABUS.essaisParAdresse)) return refuser('frein_code', 'c_trop', 429);
    const r = await supabase(conf, '/auth/v1/verify', { email: charge.m, token: code, type: 'email' });
    if (r.statut === 429) return refuser('fournisseur_frein', 'c_trop', 429);
    if (!r.ok && !(r.statut >= 400 && r.statut < 500)) return refuser('fournisseur', 'erreur_fournisseur', 502);
    if (!r.ok) return refuser('code_refuse', 'c_code_faux', 401);
    rendu = await r.lire();
  } catch { return refuser('indisponible', 'erreur_fournisseur', 503); }
  /* La session que Supabase vient d'ouvrir ne sert a rien ici : elle se
     ferme, elle seule, sans attendre. */
  if (typeof rendu?.access_token === 'string') {
    ctx.waitUntil(supabase(conf, '/auth/v1/logout?scope=local', {}, rendu.access_token).catch(() => {}));
  }
  const u = rendu?.user;
  const compte = typeof u?.id === 'string' ? u.id.toLowerCase() : null;
  const effacer = { 'Set-Cookie': cookieParcours(nomParcours(id), '', 0) };
  if (!compteValide(compte) || !u.email_confirmed_at || typeof u.email !== 'string' || !egal(u.email.trim().toLowerCase(), charge.m)) {
    journaliser('connexion_refusee', { motif: 'identite_incoherente' });
    return pageErreur(request, 'erreur_identite', 403, effacer);
  }
  let acces;
  try {
    acces = await env.COMPTES.acces(compte);
    if (acces.statut === 'non_inscrit') {
      await env.COMPTES.inscrire(compte);
      acces = await env.COMPTES.acces(compte);
    }
  } catch {
    journaliser('connexion_refusee', { motif: 'indisponible' });
    return pageErreur(request, 'erreur_fournisseur', 503, effacer);
  }
  if (acces.statut !== 'actif') {
    journaliser('connexion_refusee', { motif: 'acces_' + acces.statut });
    return pageSansAcces(request, conf, acces.statut, effacer);
  }
  const identite = { id: compte, g: acces.generation, email: acces.email };
  if (charge.q !== undefined) return presenterConsentement(request, env, conf, charge.q, effacer, identite);
  if (!retourPermis(charge.r)) return pageErreur(request, 'erreur_requete', 400, effacer);
  const h = new Headers({ Location: conf.origine + charge.r, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  h.append('Set-Cookie', effacer['Set-Cookie']);
  h.append('Set-Cookie', await cookieSession(conf, identite));
  journaliser('session_ouverte', {});
  return new Response(null, { status: 303, headers: h });
}

/* Une identite verifiee, mais pas d'acces : ce qu'il y a a faire. */
function pageSansAcces(request, conf, statut, entetes) {
  if (statut !== 'non_initialise') return pageErreur(request, statut === 'coupe' ? 'erreur_coupe' : 'erreur_purge', 403, entetes);
  const l = langueDe(request);
  const titre = texteDe(l, 'c_ouvrir_titre');
  return page(l, titre, `<h1>${echapper(titre)}</h1><p>${t(l, 'c_ouvrir_texte')}</p>`
    + `<p><a class="bouton oui" href="${echapper(conf.urlApp)}">${t(l, 'c_ouvrir_lien')}</a></p>`, { statut: 403, entetes });
}

/* --- la preuve du consentement ---------------------------------------------------- */

/* Le formulaire de consentement porte l'identite verifiee, scellee avec
   l'empreinte de SA demande : l'accord d'un onglet ne peut pas servir a la
   demande d'un autre, ni a un autre compte. */
export async function preuveConsentement(conf, handle, identite) {
  return sceller(conf.cleCookie, NOM_PREUVE, { v: 2, h: await empreinteTexte(handle), id: identite.id, g: identite.g, e: maintenant() + DUREE_PARCOURS });
}
export async function lirePreuve(conf, handle, valeur) {
  const c = await ouvrir(conf.cleCookie, NOM_PREUVE, valeur);
  return c && c.v === 2 && c.e > maintenant() && egal(c.h, await empreinteTexte(handle)) && compteValide(c.id) && generationValide(c.g)
    ? { id: c.id, g: c.g } : null;
}

export const cookieSessionVide = () => `${NOM_SESSION}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
