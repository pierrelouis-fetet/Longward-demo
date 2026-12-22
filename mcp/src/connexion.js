/* La connexion du proprietaire : Cloudflare Access d'abord, consentement
   ensuite.

   1. GET /authorize : la demande du client (deja filtree par le frontal) est
      validee par la bibliotheque OAuth, puis le navigateur part vers Access
      (OIDC, PKCE). Rien n'est ecrit dans KV : la demande, le `state`, le
      nonce et le verificateur PKCE voyagent dans un cookie chiffre et
      authentifie, propre a ce parcours (deux connexions ouvertes ne
      s'ecrasent pas).
   2. GET /callback : le code d'Access est echange, le jeton d'identite
      verifie (signature, emetteur, audience, expiration, nonce) et son
      adresse comparee a la seule adresse autorisee. Alors seulement la
      demande d'origine est revalidee et la page de consentement s'affiche.
   3. POST /consentement : la personne connectee autorise ou refuse. La portee
      accordee est celle de la demande validee, jamais une valeur du
      formulaire.

   La page de consentement n'est pas une formalite : Access peut ne rien
   demander si une session est deja ouverte, et c'est elle qui empeche un
   tiers de faire accorder l'acces a SA conversation par un lien envoye au
   proprietaire.

   En mode comptes (UTILISATEURS = "comptes", comptes.js), l'identification
   d'Access est remplacee par un code recu par e-mail (connexion-comptes.js) ;
   la validation de la demande, le consentement et les sessions sont ceux
   d'ici, au nom du compte identifie. */

import { createRemoteJWKSet, jwtVerify } from 'jose';
import { controlerAutorisation, lireCorpsBorne, nomClient } from './frontal.js';
import { STYLE, habiller } from './habillage.js';
import { PORTEE_LECTURE, PORTEE_ECRITURE } from './portees.js';
import { langueDe, texteDe } from './textes.js';
import { journaliser } from './journal.js';
import { pagesProprietaire } from './validation.js';
import { compteValide, generationValide } from './comptes.js';
import {
  configurationComptes, demanderAdresse, recevoirAdresse, recevoirCode, renvoyerCode, preuveConsentement, lirePreuve,
} from './connexion-comptes.js';

export const UTILISATEUR = 'proprietaire';
const PORTEES_CONNECTEUR = [PORTEE_LECTURE, PORTEE_ECRITURE];
const DUREE_PARCOURS = 600;
const MAX_COOKIE = 3500;

const ENC = new TextEncoder();
const DEC = new TextDecoder();

const b64url = octets => btoa(String.fromCharCode(...octets)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = texte => {
  const b = atob(texte.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - texte.length % 4) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
const aleatoire = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async texte => new Uint8Array(await crypto.subtle.digest('SHA-256', ENC.encode(texte)));
/* L'empreinte d'un texte, en base64url. */
export const empreinteTexte = async texte => b64url(await sha256(texte));
const egal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const echapper = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/* La portee accordee.
   - Rien de demande (ou seulement `offline_access`, que Claude ajoute quand
     le serveur l'annonce, et qui ne designe aucune donnee) : la lecture.
   - Une liste qui contient au moins une portee du connecteur : ces
     portees-la ; les inconnues sont laissees de cote (RFC 6749, 3.3 : le
     serveur peut accorder moins que demande, et le dit dans `scope`).
   - Une liste explicite dont aucune portee n'est celle du connecteur :
     `null`, que l'appelant traduit en `invalid_scope`.
   L'ecriture va toujours avec la lecture. La portee finale est celle que
   l'utilisateur choisit sur la page de consentement (`porteesChoisies`) :
   la demande du client ne fait que l'annoncer. */
const PORTEES_SANS_OBJET = ['offline_access'];
export function politiquePortees(demandees) {
  const liste = (demandees || []).filter(p => !PORTEES_SANS_OBJET.includes(p));
  if (!liste.length) return [PORTEE_LECTURE];
  const retenues = [...new Set(liste.filter(p => PORTEES_CONNECTEUR.includes(p)))];
  if (!retenues.length) return null;
  return retenues.includes(PORTEE_ECRITURE) ? [PORTEE_LECTURE, PORTEE_ECRITURE] : [PORTEE_LECTURE];
}

/* Le bouton du consentement -> la portee accordee. */
export function porteesChoisies(decision) {
  if (decision === 'autoriser') return [PORTEE_LECTURE];
  if (decision === 'autoriser_ecriture') return [PORTEE_LECTURE, PORTEE_ECRITURE];
  return null;
}

/* --- la configuration ---------------------------------------------- */

export function configuration(env) {
  const manque = [];
  let origine = null;
  try {
    const u = new URL(env.URL_MCP);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error();
    origine = u.origin;
  } catch { manque.push('URL_MCP'); }
  /* La variable posee, meme vide ou inconnue, ne retombe jamais dans le mode
     historique. */
  if (env.UTILISATEURS !== undefined) return configurationComptes(env, origine);
  const equipe = typeof env.ACCESS_TEAM_DOMAIN === 'string' && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN) ? env.ACCESS_TEAM_DOMAIN : null;
  if (!equipe) manque.push('ACCESS_TEAM_DOMAIN');
  const clientId = typeof env.ACCESS_CLIENT_ID === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(env.ACCESS_CLIENT_ID) ? env.ACCESS_CLIENT_ID : null;
  if (!clientId) manque.push('ACCESS_CLIENT_ID');
  /* Le secret Access est facultatif : l'application Access peut accepter
     PKCE sans secret (allow_pkce_without_client_secret), et alors aucun
     secret Access n'existe a transporter. Present, il doit etre plausible. */
  const secret = env.ACCESS_CLIENT_SECRET === undefined || env.ACCESS_CLIENT_SECRET === '' ? null : env.ACCESS_CLIENT_SECRET;
  if (secret !== null && (typeof secret !== 'string' || secret.length < 16)) manque.push('ACCESS_CLIENT_SECRET');
  const email = typeof env.EMAIL_AUTORISE === 'string' ? env.EMAIL_AUTORISE.trim().toLowerCase() : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) manque.push('EMAIL_AUTORISE');
  if (typeof env.CLE_COOKIE !== 'string' || env.CLE_COOKIE.length < 43) manque.push('CLE_COOKIE');
  return {
    pret: manque.length === 0, manque, origine,
    hote: origine ? new URL(origine).host : null,
    issuer: equipe && clientId ? `https://${equipe}/cdn-cgi/access/sso/oidc/${clientId}` : null,
    accessClientId: clientId, accessClientSecret: secret, email, cleCookie: env.CLE_COOKIE,
  };
}

/* --- le cookie chiffre ---------------------------------------------- */

const clesCookie = new Map();
async function cleCookie(secret) {
  if (!clesCookie.has(secret)) {
    const base = await crypto.subtle.importKey('raw', ENC.encode(secret), 'HKDF', false, ['deriveKey']);
    clesCookie.set(secret, await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: ENC.encode('longward-mcp'), info: ENC.encode('cookie-oidc-v1') },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    ));
  }
  return clesCookie.get(secret);
}

export async function sceller(secret, nom, objet) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const chiffre = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ENC.encode(nom) },
    await cleCookie(secret), ENC.encode(JSON.stringify(objet)));
  return b64url(iv) + '.' + b64url(new Uint8Array(chiffre));
}

export async function ouvrir(secret, nom, valeur) {
  try {
    const [iv, chiffre] = String(valeur).split('.');
    const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64url(iv), additionalData: ENC.encode(nom) },
      await cleCookie(secret), deB64url(chiffre));
    return JSON.parse(DEC.decode(clair));
  } catch { return null; }
}

/* Les valeurs d'un cookie ; null s'il est present plusieurs fois. */
export function lireCookie(request, nom) {
  const valeurs = (request.headers.get('Cookie') || '').split(';').map(x => x.trim())
    .filter(x => x.startsWith(nom + '=')).map(x => x.slice(nom.length + 1));
  return valeurs.length === 1 ? valeurs[0] : null;
}

export const cookieParcours = (nom, valeur, age) => `${nom}=${valeur}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;

/* --- les pages -------------------------------------------------------- */

function entetesPage(formAction = "'self'", turnstile = false) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    /* `same-origin` et non `no-referrer` : sous `no-referrer`, le navigateur
       envoie `Origin: null` avec le formulaire de consentement, que le
       controle d'origine refuserait. Hors de l'origine, rien ne part. */
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action ${formAction}`
      + (turnstile ? '; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com' : ''),
  };
}

export { echapper, egal, aleatoire, lireCorpsBorne };

export function page(langue, titre, corps, { statut = 200, entetes = {}, formAction, large = false, style = '', turnstile = false } = {}) {
  const h = new Headers(entetesPage(formAction, turnstile));
  /* Les en-tetes recus (ceux de la bibliotheque OAuth) completent les
     notres sans les affaiblir : la politique de contenu de la page reste la
     sienne, plus stricte. */
  const proteges = ['set-cookie', 'content-security-policy', 'x-frame-options', 'referrer-policy', 'x-content-type-options', 'content-type'];
  for (const [k, v] of (entetes instanceof Headers ? entetes : new Headers(entetes))) {
    if (proteges.includes(k.toLowerCase())) continue;
    h.set(k, v);
  }
  const cookies = entetes instanceof Headers ? entetes.getSetCookie() : [].concat(entetes['Set-Cookie'] || []);
  for (const c of cookies) h.append('Set-Cookie', c);
  const html = `<!DOCTYPE html><html lang="${langue}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta name="robots" content="noindex"><title>${echapper(titre)}</title><style>${STYLE}${style}</style></head><body${large ? ' class="large"' : ''}>${habiller(corps)}</body></html>`;
  return new Response(html, { status: statut, headers: h });
}

export function pageErreur(request, cle, statut = 400, entetes = {}) {
  const l = langueDe(request);
  return page(l, texteDe(l, 'erreur_titre'),
    `<h1>${echapper(texteDe(l, 'erreur_titre'))}</h1><p>${echapper(texteDe(l, cle))}</p>`
    /* Le mode d'emploi, sauf quand c'est le connecteur qui est en panne. */
    + (statut < 500 ? `<p class="petit"><a href="/">${echapper(texteDe(l, 'erreur_aide'))}</a></p>` : ''), { statut, entetes });
}

/* --- la session du proprietaire ----------------------------------------- */

/* Ouverte apres une identification Access reussie, pour les pages de
   validation et d'autorisations. 12 heures au plus ; `a` est l'instant de
   l'identification (pour la confirmation renforcee), `n` un alea qui lie
   les jetons de formulaire a cette session.

   SameSite=Lax et non Strict : la page d'un changement s'ouvre depuis un
   lien donne par l'IA (claude.ai, chatgpt.com) et la session nait au retour
   d'Access, deux navigations venues d'un autre site. Un cookie Strict n'y
   serait pas envoye et la page renverrait sans fin vers la connexion. Lax ne
   suit que les navigations GET de premier niveau, qui n'ont aucun effet ici ;
   tout POST reste protege par le jeton de formulaire et le controle
   d'origine.

   En mode comptes, la session porte aussi son compte et sa generation
   (`u`, `g`) ; l'acces se relit a chaque page (validation.js). */
export const NOM_SESSION = '__Host-lw-session';
export const DUREE_SESSION = 12 * 3600;
export async function cookieSession(conf, identite = null) {
  const maintenant = Math.floor(Date.now() / 1000);
  const charge = { v: 1, e: maintenant + DUREE_SESSION, n: aleatoire(16), ...(identite ? { v: 2, u: identite.id, g: identite.g } : {}) };
  return `${NOM_SESSION}=${await sceller(conf.cleCookie, NOM_SESSION, charge)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${DUREE_SESSION}`;
}
export async function lireSession(request, conf) {
  const v = lireCookie(request, NOM_SESSION);
  if (!v) return null;
  const s = await ouvrir(conf.cleCookie, NOM_SESSION, v);
  if (!s || s.v !== (conf.comptes ? 2 : 1) || !(s.e > Math.floor(Date.now() / 1000)) || typeof s.n !== 'string') return null;
  if (conf.comptes && !(compteValide(s.u) && generationValide(s.g))) return null;
  return s;
}

/* --- le parcours ------------------------------------------------------ */

const jwksParEmetteur = new Map();
const jwksDe = issuer => {
  if (!jwksParEmetteur.has(issuer)) jwksParEmetteur.set(issuer, createRemoteJWKSet(new URL(issuer + '/jwks')));
  return jwksParEmetteur.get(issuer);
};

/* Le depart vers Cloudflare Access. `q` : la demande OAuth d'origine (la
   connexion d'une IA) ; `r` : le chemin ou revenir avec une session du
   proprietaire (page d'un changement, autorisations). */
async function versAccess(request, conf, { q = null, r = null }) {
  const id = aleatoire(9);
  const state = id + '.' + aleatoire(32);
  const nonce = aleatoire(32);
  const verificateur = aleatoire(32);
  const nom = `__Host-lw-oidc-${id}`;
  const charge = { v: 1, ...(q !== null ? { q } : { r }), s: state, n: nonce, p: verificateur, e: Math.floor(Date.now() / 1000) + DUREE_PARCOURS };
  const cookie = cookieParcours(nom, await sceller(conf.cleCookie, nom, charge), DUREE_PARCOURS);
  if (cookie.length > MAX_COOKIE) {
    journaliser('autorisation_refusee', { motif: 'cookie_trop_grand' });
    return pageErreur(request, 'erreur_requete', 400);
  }
  const vers = new URL(conf.issuer + '/authorization');
  vers.search = new URLSearchParams({
    client_id: conf.accessClientId, redirect_uri: conf.origine + '/callback', response_type: 'code',
    scope: 'openid email', state, nonce,
    code_challenge: b64url(await sha256(verificateur)), code_challenge_method: 'S256',
  }).toString();
  journaliser(q !== null ? 'autorisation_debut' : 'session_debut', {});
  return new Response(null, {
    status: 302,
    headers: { Location: vers.href, 'Set-Cookie': cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

/* Le depart de l'identification, selon le mode. */
const identifier = (request, conf, suite) => (conf.comptes ? demanderAdresse(request, conf, suite) : versAccess(request, conf, suite));

/* Les chemins ou une session du proprietaire peut revenir. */
export const retourPermis = r => typeof r === 'string' && (/^\/changement\/ch_[0-9a-f]{24}$/.test(r) || r === '/autorisations');

/* GET /connexion?retour=... : ouvrir une session du proprietaire. */
async function connexionProprietaire(request, conf) {
  if (request.method !== 'GET') return pageErreur(request, 'erreur_requete', 405);
  const p = new URL(request.url).searchParams;
  const r = p.get('retour');
  if (p.getAll('retour').length !== 1 || !retourPermis(r)) return pageErreur(request, 'erreur_requete', 400);
  return identifier(request, conf, { r });
}

async function autoriser(request, env, conf) {
  if (request.method !== 'GET') return pageErreur(request, 'erreur_requete', 405);
  let demande;
  try { demande = await env.OAUTH_PROVIDER.parseAuthRequest(request); }
  catch {
    journaliser('autorisation_refusee', { motif: 'requete_invalide' });
    return pageErreur(request, 'erreur_requete', 400);
  }
  /* Une portee refusee se dit au client, a son adresse de retour : elle vient
     d'etre validee (document du client et liste du frontal). */
  if (politiquePortees(demande.scope) === null) {
    journaliser('autorisation_refusee', { motif: 'portee' });
    const retour = new URL(demande.redirectUri);
    retour.searchParams.set('error', 'invalid_scope');
    if (demande.state) retour.searchParams.set('state', demande.state);
    /* RFC 9207 : les metadonnees annoncent `iss`, il accompagne aussi les
       erreurs, comme dans completeAuthorization de la bibliotheque. */
    if (demande.issuer) retour.searchParams.set('iss', demande.issuer);
    return new Response(null, { status: 302, headers: { Location: retour.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  return identifier(request, conf, { q: new URL(request.url).search });
}

async function revenir(request, env, conf) {
  if (request.method !== 'GET') return pageErreur(request, 'erreur_requete', 405);
  const p = new URL(request.url).searchParams;
  if (['state', 'code', 'error', 'iss'].some(n => p.getAll(n).length > 1)) return pageErreur(request, 'erreur_requete', 400);
  const state = p.get('state') || '';
  const m = /^([A-Za-z0-9_-]{12})\.[A-Za-z0-9_-]{43}$/.exec(state);
  if (!m) return pageErreur(request, 'erreur_expire', 400);
  const nom = `__Host-lw-oidc-${m[1]}`;
  const effacer = { 'Set-Cookie': cookieParcours(nom, '', 0) };
  const valeur = lireCookie(request, nom);
  const charge = valeur ? await ouvrir(conf.cleCookie, nom, valeur) : null;
  if (!charge || charge.v !== 1 || !(charge.e > Math.floor(Date.now() / 1000)) || !egal(charge.s, state)) {
    journaliser('connexion_refusee', { motif: 'parcours_invalide' });
    return pageErreur(request, 'erreur_expire', 400, effacer);
  }
  /* RFC 9207 : si Access dit qui il est, ce doit etre lui. */
  if (p.has('iss') && p.get('iss') !== conf.issuer) {
    journaliser('connexion_refusee', { motif: 'emetteur' });
    return pageErreur(request, 'erreur_identite', 403, effacer);
  }
  if (p.get('error')) {
    journaliser('connexion_refusee', { motif: 'refus_access' });
    return pageErreur(request, 'erreur_refus', 403, effacer);
  }
  const code = p.get('code');
  if (!code) return pageErreur(request, 'erreur_requete', 400, effacer);

  let idToken;
  try {
    const rep = await fetch(conf.issuer + '/token', {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: conf.origine + '/callback',
        client_id: conf.accessClientId, code_verifier: charge.p,
        ...(conf.accessClientSecret ? { client_secret: conf.accessClientSecret } : {}),
      }),
    });
    if (!rep.ok) {
      journaliser('connexion_refusee', { motif: 'jeton_access', statut: rep.status });
      return pageErreur(request, 'erreur_fournisseur', 502, effacer);
    }
    idToken = (await rep.json())?.id_token;
  } catch {
    journaliser('connexion_refusee', { motif: 'access_injoignable' });
    return pageErreur(request, 'erreur_fournisseur', 502, effacer);
  }
  if (typeof idToken !== 'string') return pageErreur(request, 'erreur_fournisseur', 502, effacer);

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(idToken, jwksDe(conf.issuer), {
      issuer: conf.issuer, audience: conf.accessClientId, algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'nonce'], clockTolerance: 60, maxTokenAge: '15m',
    }));
  } catch {
    journaliser('connexion_refusee', { motif: 'jeton_identite_invalide' });
    return pageErreur(request, 'erreur_identite', 403, effacer);
  }
  const audiences = [].concat(claims.aud);
  if (!texteNonVide(claims.nonce) || !egal(claims.nonce, charge.n) || (claims.azp !== undefined && claims.azp !== conf.accessClientId)
    || (audiences.length > 1 && claims.azp !== conf.accessClientId) || !texteNonVide(claims.sub)) {
    journaliser('connexion_refusee', { motif: 'jeton_identite_incoherent' });
    return pageErreur(request, 'erreur_identite', 403, effacer);
  }
  /* Une adresse que le fournisseur declare non verifiee ne prouve rien. */
  if (typeof claims.email !== 'string' || claims.email.trim().toLowerCase() !== conf.email || claims.email_verified === false) {
    journaliser('connexion_refusee', { motif: 'identite_refusee' });
    return pageErreur(request, 'erreur_identite', 403, effacer);
  }

  /* Une session du proprietaire : un cookie scelle, et retour a la page. */
  if (charge.r !== undefined) {
    if (!retourPermis(charge.r)) return pageErreur(request, 'erreur_requete', 400, effacer);
    const h = new Headers({ Location: conf.origine + charge.r, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    h.append('Set-Cookie', effacer['Set-Cookie']);
    h.append('Set-Cookie', await cookieSession(conf));
    journaliser('session_ouverte', {});
    return new Response(null, { status: 302, headers: h });
  }

  return presenterConsentement(request, env, conf, charge.q, effacer);
}

/* La demande d'origine, revalidee depuis zero (client, adresse de retour,
   PKCE), puis la page de consentement. `identite` : le compte identifie, en
   mode comptes ; `neuf` : son espace vient d'etre cree. */
export async function presenterConsentement(request, env, conf, q, effacer, identite = null, neuf = false) {
  const demande = new URL(conf.origine + '/authorize' + q);
  let req;
  try {
    if (controlerAutorisation(demande)) throw new Error();
    req = await env.OAUTH_PROVIDER.parseAuthRequest(new Request(demande.href));
  } catch {
    journaliser('connexion_refusee', { motif: 'demande_invalide' });
    return pageErreur(request, 'erreur_requete', 400, effacer);
  }
  const portees = politiquePortees(req.scope);
  if (portees === null) {
    journaliser('connexion_refusee', { motif: 'portee' });
    return pageErreur(request, 'erreur_requete', 400, effacer);
  }
  req = { ...req, scope: portees };
  const { handle, headers } = await env.OAUTH_PROVIDER.beginConsent(req);
  const info = await env.OAUTH_PROVIDER.describeConsent(req);
  headers.append('Set-Cookie', effacer['Set-Cookie']);
  journaliser('consentement_affiche', {});
  return pageConsentement(request, conf, info, handle, headers, identite, neuf);
}

const texteNonVide = x => typeof x === 'string' && x.length > 0;

/* Ce que l'accord ouvre se lit sans rien deplier : qui demande, quel compte,
   ce que chaque choix permet (suppression et restauration comprises), qui
   heberge, la duree, le retrait et la destination. Le volet ne porte que des
   precisions. L'ecriture vient d'abord et porte la recommandation : c'est elle
   qui remplit l'espace a partir des fichiers de la personne. */
async function pageConsentement(request, conf, info, handle, headers, identite, neuf) {
  const l = langueDe(request);
  const t = (cle, v) => echapper(texteDe(l, cle, v));
  const nom = nomClient(info.clientId) || info.clientDomain || info.clientId;
  const retour = new URL(info.redirectUri);
  const hote = info.redirectHost || retour.host;
  const choix = (decision, titre, texte, note = '') => `<button class="droit" name="decision" value="${decision}"><b>${t(titre)}${note}</b><span>${t(texte)}</span></button>`;
  const titre = texteDe(l, 'consentement_titre', { client: nom });
  const corps = `<h1>${echapper(titre)}</h1>`
    + `<p class="petit">${t('consentement_demande', { client: info.clientDomain && info.clientDomain !== nom ? `${nom} (${info.clientDomain})` : nom })}`
    + ` ${t('consentement_compte', { adresse: identite ? identite.email : conf.email })}</p>`
    + (neuf ? `<p>${t('consentement_neuf')}</p>` : '')
    + `<p class="prudence">${t('consentement_prudence')}</p>`
    + `<form method="post" action="/consentement" class="choix"><input type="hidden" name="handle" value="${echapper(handle)}">`
    + (identite ? `<input type="hidden" name="preuve" value="${echapper(await preuveConsentement(conf, handle, identite))}">` : '')
    + choix('autoriser_ecriture', 'choix_ecriture', 'choix_ecriture_texte', ` <em>${t('choix_recommande')}</em>`)
    + choix('autoriser', 'choix_lecture', 'choix_lecture_texte')
    + `<button name="decision" value="refuser">${t('bouton_refuser')}</button></form>`
    + (identite ? `<p class="petit">${t('consentement_hebergeur')}</p>` : '')
    + `<p class="petit">${t('consentement_duree')} <a href="/autorisations" target="_blank" rel="noopener">${t('consentement_duree_lien')}</a>. `
    + `${t('consentement_retour', { hote: retour.protocol === 'http:' ? texteDe(l, 'consentement_local', { hote }) : hote })}</p>`
    + `<details><summary>${t('consentement_detail')}</summary><p>${t('consentement_portee')}</p><p>${t('consentement_portee_ecriture')}</p></details>`;
  /* La reponse au formulaire redirige vers le client : certains navigateurs
     appliquent `form-action` a cette redirection. */
  const formAction = `'self' ${retour.protocol === 'http:' ? `http://${retour.hostname}:*` : retour.origin}`;
  return page(l, titre, corps, { entetes: headers, formAction });
}

/* Un formulaire vient d'une page du connecteur, donc de cette origine.
   `Sec-Fetch-Site`, quand le navigateur l'envoie, doit le confirmer ; une
   `Origin` presente doit etre la notre ; sans `Origin` exploitable (absente
   ou `null`), `Sec-Fetch-Site: same-origin` est exige. */
export function origineValide(request, conf) {
  const origine = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  const connue = origine !== null && origine !== 'null';
  return !((site !== null && site !== 'same-origin') || (connue && origine !== conf.origine) || (!connue && site !== 'same-origin'));
}

async function consentir(request, env, conf) {
  if (request.method !== 'POST') return pageErreur(request, 'erreur_requete', 405);
  if (!origineValide(request, conf)) {
    journaliser('consentement_refuse', { motif: 'origine' });
    return pageErreur(request, 'erreur_requete', 403);
  }
  const corps = await lireCorpsBorne(request, 4096);
  if (corps === null) return pageErreur(request, 'erreur_requete', 413);
  const p = new URLSearchParams(DEC.decode(corps));
  if (p.getAll('handle').length !== 1 || p.getAll('decision').length !== 1) return pageErreur(request, 'erreur_requete', 400);
  const handle = p.get('handle');
  const decision = p.get('decision');
  /* En mode comptes, l'accord vaut pour l'identite scellee avec cette
     demande, dont l'acces se relit ; tout refus precede la consommation de
     la transaction. */
  let identite = null;
  if (conf.comptes && decision !== 'refuser') {
    if (p.getAll('preuve').length === 1) identite = await lirePreuve(conf, handle, p.get('preuve'));
    if (!identite) {
      journaliser('consentement_refuse', { motif: 'preuve' });
      return pageErreur(request, 'erreur_expire', 400);
    }
    let acces;
    try { acces = await env.COMPTES.acces(identite.id, identite.g); }
    catch {
      journaliser('consentement_refuse', { motif: 'indisponible' });
      return pageErreur(request, 'erreur_fournisseur', 503);
    }
    if (acces.statut !== 'actif') {
      journaliser('consentement_refuse', { motif: 'acces_' + acces.statut });
      return pageErreur(request, acces.statut === 'coupe' ? 'erreur_coupe' : 'erreur_expire', 403);
    }
  }
  try {
    if (decision === 'refuser') {
      const { headers } = await env.OAUTH_PROVIDER.denyConsent(request, handle);
      journaliser('consentement', { decision: 'refuse' });
      return new Response(null, { status: 302, headers });
    }
    const choisies = porteesChoisies(decision);
    if (!choisies) return pageErreur(request, 'erreur_requete', 400);
    const { request: approuve, headers } = await env.OAUTH_PROVIDER.approveConsent(request, handle, { scope: choisies });
    const portees = politiquePortees(approuve.scope);
    if (!portees || portees.length !== choisies.length || !portees.every(x => choisies.includes(x))) throw new Error('portee');
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: approuve, userId: identite ? identite.id : UTILISATEUR, scope: portees,
      metadata: { client: new URL(approuve.clientId).hostname, ...(identite ? { g: identite.g } : {}) }, props: identite ? { v: 2, id: identite.id, g: identite.g } : { v: 1 },
    });
    headers.set('Location', redirectTo);
    journaliser('consentement', { decision: portees.includes(PORTEE_ECRITURE) ? 'accorde_ecriture' : 'accorde' });
    return new Response(null, { status: 302, headers });
  } catch {
    journaliser('consentement_refuse', { motif: 'transaction' });
    return pageErreur(request, 'erreur_expire', 400);
  }
}

/* La page d'aide : l'adresse a coller, le geste pour chaque IA, et ou
   retrouver ses acces. C'est aussi la que mene l'adresse du connecteur
   ouverte dans un navigateur. */
function accueil(request, conf) {
  const l = langueDe(request);
  /* Le guide vit dans l'application : une instance historique ne le sert pas
     forcement, et sa page d'aide n'y renvoie donc pas. */
  const guide = conf.comptes ? new URL(l === 'en' ? 'connect-an-ai' : 'brancher-une-ia', conf.urlApp).href : null;
  const t = (cle, v) => echapper(texteDe(l, cle, v));
  const adresse = conf.origine + '/mcp';
  const commandes = (...c) => `<p>${t('accueil_commandes')}</p>` + c.map(x => `<p><code class="adresse">${echapper(x)}</code></p>`).join('');
  const volet = (nom, corps) => `<details><summary>${nom}</summary>${corps}</details>`;
  return page(l, texteDe(l, 'titre_connecteur'), `<h1>${t('accueil_titre')}</h1><p>${t('accueil_adresse')}</p>`
    + `<p><code class="adresse">${echapper(adresse)}</code></p><p>${t('accueil_suite')}</p>`
    + (guide ? `<p><a href="${echapper(guide)}">${t('accueil_guide')}</a></p>` : '')
    + volet('Claude', `<p>${t('accueil_claude')}</p><p><a href="https://claude.ai/customize/connectors" rel="noopener">claude.ai/customize/connectors</a></p>`)
    + volet('ChatGPT', `<p>${t('accueil_chatgpt')}</p>`)
    + volet('Claude Code', commandes(`claude mcp add --transport http longward ${adresse}`, 'claude mcp login longward'))
    + volet('Codex', commandes(`codex mcp add longward --url ${adresse}`))
    + `<p><a href="/autorisations">${t('accueil_gerer')}</a></p><p class="petit">${t(conf.comptes ? 'accueil_comptes' : 'accueil')}</p>`);
}

const ROUTES = ['/authorize', '/callback', '/consentement', '/connexion'];
const ROUTES_COMPTES = ['/authorize', '/connexion/adresse', '/connexion/code', '/connexion/renvoyer', '/consentement', '/connexion', '/deconnexion'];

/* Le gestionnaire des routes hors API, que la bibliotheque OAuth appelle
   avec `env.OAUTH_PROVIDER`. En mode comptes, index.js a deja lu la
   configuration (`env.CONF`) : les liaisons brutes ne sont plus dans `env`. */
export const gestionnaireConnexion = {
  async fetch(request, env, ctx) {
    const conf = env.COMPTES ? env.CONF : configuration(env);
    const chemin = new URL(request.url).pathname;
    if (chemin === '/' && request.method === 'GET') return accueil(request, conf);
    const proprietaire = chemin === '/autorisations' || chemin.startsWith('/changement/');
    if (!(conf.comptes ? ROUTES_COMPTES : ROUTES).includes(chemin) && !proprietaire) {
      return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!conf.pret) {
      journaliser('configuration_incomplete', {});
      return pageErreur(request, 'erreur_configuration', 503);
    }
    if (chemin === '/authorize') return autoriser(request, env, conf);
    if (chemin === '/callback') return revenir(request, env, conf);
    if (chemin === '/connexion') return connexionProprietaire(request, conf);
    if (chemin === '/connexion/adresse') return recevoirAdresse(request, env, conf);
    if (chemin === '/connexion/code') return recevoirCode(request, env, conf, ctx);
    if (chemin === '/connexion/renvoyer') return renvoyerCode(request, env, conf);
    if (proprietaire || chemin === '/deconnexion') return pagesProprietaire(request, env, conf);
    return consentir(request, env, conf);
  },
};
