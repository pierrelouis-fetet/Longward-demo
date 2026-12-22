/* Les pages du proprietaire : voir un changement, gerer les autorisations.

   L'IA applique elle-meme ses changements (application directe, voir
   outils-ecriture.js). Ces pages lui laissent la main :
   - /changement/<id> montre un changement en entier (personnes nommees,
     valeurs completes) et complete, s'il le faut, la finalisation d'un
     changement deja en place (journal, marqueurs) : jamais une nouvelle
     ecriture de l'etat ;
   - /autorisations liste les acces accordes (revocation), suspend ou
     reprend les ecritures et montre le journal.
   Chaque formulaire porte un jeton lie a la session, a l'action et a sa
   cible exacte (l'acces revoque, la version de la suspension) ; son origine
   est controlee comme celle du consentement.

   Aucune de ces pages n'est servie a l'IA : elles exigent la session du
   proprietaire, qu'aucun jeton OAuth ne donne.

   En mode comptes (comptes.js), elles sont celles du compte de la session :
   `ouvrirPages` relit son acces, puis leur remet un environnement ferme sur
   ses seules donnees. */

import {
  configuration, lireSession, page, pageErreur, sceller, ouvrir, echapper, lireCorpsBorne, origineValide, UTILISATEUR,
} from './connexion.js';
import { cookieSessionVide } from './connexion-comptes.js';
import { langueDe, texteDe } from './textes.js';
import { journaliser } from './journal.js';
import { statut, reparer, journal, ecrituresSuspendues, suspendreEcritures, versionSuspension } from './ecriture/changements.js';
import { PORTEE_ECRITURE } from './portees.js';
import { nomClient } from './frontal.js';
import { remplacerJetons } from './ecriture/masque.js';

const DEC = new TextDecoder();

/* L'utilisateur des autorisations OAuth : le compte de la session, ou le
   proprietaire unique du mode historique. */
const utilisateur = env => env.UTILISATEUR_ID || UTILISATEUR;

/* Toutes les autorisations, page apres page : la bibliotheque OAuth les
   rend par lots, avec un curseur. Elle ne connait que l'identifiant : en mode
   comptes, celles d'une autre generation ne se montrent ni ne se revoquent
   ici (leurs jetons sont deja refuses). */
async function toutesLesAutorisations(env) {
  const toutes = [];
  let cursor;
  for (let n = 0; n < 50; n++) {
    const r = await env.OAUTH_PROVIDER.listUserGrants(utilisateur(env), cursor ? { cursor, limit: 1000 } : { limit: 1000 });
    toutes.push(...(r?.items || []));
    cursor = r?.cursor;
    if (!cursor) break;
  }
  return env.UTILISATEUR_ID ? toutes.filter(g => g.metadata?.g === env.GENERATION) : toutes;
}
const NOM_JETON = 'lw-formulaire';
const DUREE_JETON = 1800;

const t = (l, cle, v) => echapper(texteDe(l, cle, v));

/* --- garde commune --------------------------------------------------- */

function versConnexion(conf, retour) {
  const u = new URL(conf.origine + '/connexion');
  u.searchParams.set('retour', retour);
  return new Response(null, { status: 302, headers: { Location: u.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

async function jeton(conf, session, cible) {
  return sceller(conf.cleCookie, NOM_JETON, { c: cible, n: session.n, e: Math.floor(Date.now() / 1000) + DUREE_JETON });
}
async function jetonValide(conf, session, cible, valeur) {
  const j = await ouvrir(conf.cleCookie, NOM_JETON, valeur);
  return !!j && j.c === cible && j.n === session.n && j.e > Math.floor(Date.now() / 1000);
}

async function lireFormulaire(request) {
  const corps = await lireCorpsBorne(request, 8192);
  if (corps === null) return null;
  const p = new URLSearchParams(DEC.decode(corps));
  for (const k of p.keys()) if (p.getAll(k).length !== 1) return null;
  return p;
}

/* --- un changement ---------------------------------------------------- */

/* Une valeur en entier et a pleine precision. Au-dela de MAX_VALEUR
   caracteres, le debut, et le reste sous « tout voir ». */
const MAX_VALEUR = 400;
function valeur(x) {
  if (x === null || x === undefined) return '—';
  if (typeof x === 'number') return String(x);
  return typeof x === 'string' ? x : JSON.stringify(x);
}
function cellule(l, texte) {
  const e = echapper(texte);
  if (texte.length <= MAX_VALEUR) return `<code>${e}</code>`;
  return `<details><summary><code>${echapper(texte.slice(0, MAX_VALEUR))}…</code> ${t(l, 'v_tout_voir')}</summary><code>${e}</code></details>`;
}

/* Les personnes du partage, ecrites en jetons dans les libelles de
   l'apercu, par leur nom : cette page est celle du proprietaire. */
const nommer = (rec, texte) => remplacerJetons(texte, rec.alea, id => rec.personnes?.[id] ?? id);

/* Les valeurs de la page viennent des entrees brutes du changement, et non
   de l'apercu rendu a l'IA (qui resume les objets et masque les champs
   prives) : un compte supprime s'y lit en entier, notes, numero et parts
   compris. Les cles des parts (identifiants de personnes) y deviennent des
   noms. Une valeur brute n'est jamais lue comme un jeton : un texte saisi
   reste tel quel. */
const nomPersonne = (rec, id) => rec.personnes?.[id] ?? id;
function nommerParts(rec, x, parent) {
  if (Array.isArray(x)) return x.map(y => nommerParts(rec, y, parent));
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).map(([k, y]) => [parent === 'shares' ? nomPersonne(rec, k) : k, nommerParts(rec, y, k)]));
}
function valeursBrutes(rec, e) {
  const parent = [...e.chemin].reverse().find(s => typeof s === 'string');
  if (e.ordre) {
    const ids = l => (parent === 'contributors' ? l.map(id => nomPersonne(rec, id)) : l);
    return [ids(e.ordre.avant), ids(e.ordre.apres)];
  }
  const v = x => (x === undefined ? null : nommerParts(rec, x, parent));
  return [v(e.avant), v(e.apres)];
}

function tableauLignes(l, rec) {
  const n = x => echapper(nommer(rec, x));
  const entrees = Array.isArray(rec.entrees) && rec.entrees.length === rec.apercu.lignes.length ? rec.entrees : null;
  const lignes = rec.apercu.lignes.map((x, i) => {
    const [avant, apres] = entrees ? valeursBrutes(rec, entrees[i]).map(valeur) : [nommer(rec, valeur(x.avant)), nommer(rec, valeur(x.apres))];
    return `<tr><td>${n(x.objet)}</td><td>${n(x.champ || '')}</td><td>${cellule(l, avant)}</td><td>${cellule(l, apres)}</td></tr>`;
  }).join('');
  return `<h2>${t(l, 'v_changements')}</h2><table><tr><th>${t(l, 'v_col_objet')}</th><th>${t(l, 'v_col_champ')}</th>`
    + `<th>${t(l, 'v_col_avant')}</th><th>${t(l, 'v_col_apres')}</th></tr>${lignes}</table>`;
}

function tableauEffets(l, rec) {
  const e = rec.apercu.effets;
  const ligne = (cle, p) => `<tr><td>${t(l, cle)}</td><td>${echapper(valeur(p.avant))}</td><td>${echapper(valeur(p.apres))}</td></tr>`;
  const comptes = (e.comptes || []).map(c => `<tr><td>${echapper(c.compte)}</td><td>${echapper(valeur(c.valeur.avant))}</td><td>${echapper(valeur(c.valeur.apres))}</td></tr>`).join('');
  const mois = (e.mois_de_depenses || []).map(m => `<tr><td>${t(l, 'v_depenses_de', { mois: m.mois.slice(0, 7) })}</td><td>${echapper(valeur(m.total.avant))}</td><td>${echapper(valeur(m.total.apres))}</td></tr>`).join('');
  return `<h2>${t(l, 'v_effets')} (${echapper(e.devise)})</h2><table><tr><th></th><th>${t(l, 'v_col_avant')}</th><th>${t(l, 'v_col_apres')}</th></tr>`
    + ligne('v_patrimoine_net', e.patrimoine_net) + ligne('v_patrimoine_brut', e.patrimoine_brut) + ligne('v_dettes', e.dettes)
    + ligne('v_financier', e.financier) + comptes + mois + '</table>';
}

async function pageChangement(request, env, id) {
  const l = langueDe(request);
  /* Un changement en place mais pas finalise (panne apres l'ecriture de
     l'etat) : on complete journal et marqueurs, sans toucher a l'etat. */
  await reparer(env, id);
  const rec = await statut(env, id);
  if (!rec) return pageErreur(request, 'v_introuvable', 404);
  const titre = texteDe(l, 'v_titre');
  let corps = `<h1>${echapper(titre)}</h1>`;
  corps += `<ul>${rec.resumes.map(r => `<li>${echapper(r)}</li>`).join('')}</ul>`;
  const cle = { en_attente: 'v_attente', applique: 'v_applique', refuse: 'v_refuse', expire: 'v_expire', perime: 'v_perime', remplace: 'v_remplace', incertain: 'v_incertain' }[rec.statut] || 'v_introuvable';
  corps += `<p class="${rec.statut === 'applique' ? 'ok' : 'prudence'}">${t(l, cle)}</p>`;
  if (rec.appliqueLe) corps += `<p>${t(l, 'v_applique_le', { date: new Date(rec.appliqueLe).toISOString().slice(0, 16).replace('T', ' ') })}</p>`;
  if (rec.niveau === 'renforce') corps += `<p class="renforce">${t(l, 'v_niveau_renforce')}</p>`;
  if (rec.motif && rec.statut !== 'incertain') corps += `<p>${echapper(rec.motif)}</p>`;
  if (rec.remplacePar) corps += `<p><a href="/changement/${echapper(rec.remplacePar)}">${t(l, 'v_ouvrir_nouveau')}</a></p>`;
  if (rec.annulePar) corps += `<p><a href="/changement/${echapper(rec.annulePar)}">${t(l, 'v_annule_par')}</a></p>`;
  if (rec.apercu.migration) corps += `<p class="prudence">${t(l, 'v_migration', { n: rec.apercu.migration.n })}</p>`;
  corps += tableauEffets(l, rec) + tableauLignes(l, rec);
  corps += `<p><a href="/autorisations">${t(l, 'a_titre')}</a></p>`;
  return page(l, titre, corps, { large: true });
}

/* --- les autorisations -------------------------------------------------- */

async function formulaire(conf, session, cible, champs, bouton, action = '/autorisations') {
  const j = await jeton(conf, session, cible);
  return `<form method="post" action="${action}"><input type="hidden" name="jeton" value="${echapper(j)}">`
    + Object.entries(champs).map(([k, v]) => `<input type="hidden" name="${k}" value="${echapper(v)}">`).join('')
    + bouton + '</form>';
}

/* Un instant OAuth (en secondes) en date lisible, au jour de Paris ; vide
   s'il manque : une autorisation sans fin connue ne s'en invente pas une. */
function jourLong(l, secondes) {
  if (!Number.isFinite(secondes)) return '';
  return new Intl.DateTimeFormat(l === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(secondes * 1000));
}

async function pageAutorisations(request, env, conf, session, message = null) {
  const l = langueDe(request);
  const titre = texteDe(l, 'a_titre');
  const grants = await toutesLesAutorisations(env);
  const version = await versionSuspension(env);
  const suspendu = await ecrituresSuspendues(env);
  let corps = `<h1>${echapper(titre)}</h1>`;
  if (message) corps += `<p class="ok">${t(l, message)}</p>`;
  if (conf.comptes) corps += `<p>${t(l, 'a_connecte', { adresse: session.adresse })}</p>` + await boutonDeconnexion(l, conf, session);
  corps += `<h2>${t(l, 'a_acces')}</h2>`;
  if (grants.length) {
    const lignes = [];
    for (const g of grants) {
      const droit = texteDe(l, (g.scope || []).includes(PORTEE_ECRITURE) ? 'a_ecriture' : 'a_lecture');
      const dates = { droit, debut: jourLong(l, g.createdAt), fin: jourLong(l, g.expiresAt) };
      lignes.push(`<div class="acces"><div><b>${echapper(nomClient(g.clientId) || g.metadata?.client || g.clientId)}</b><br>`
        + `<span class="petit">${t(l, dates.fin ? 'a_dates' : 'a_date', dates)}</span></div>`
        + `${await formulaire(conf, session, `revoquer:${g.id}`, { action: 'revoquer', grant: g.id }, `<button>${t(l, 'a_revoquer')}</button>`)}</div>`);
    }
    corps += lignes.join('') + `<p class="petit">${t(l, 'a_changer')}</p>`;
  } else corps += `<p>${t(l, 'a_aucun')}</p>`;
  const action = suspendu ? 'reprendre' : 'suspendre';
  corps += `<h2>${t(l, 'a_ecritures')}</h2><p class="${suspendu ? 'renforce' : 'ok'}">${t(l, suspendu ? 'a_suspension_on' : 'a_suspension_off')}</p>`
    + await formulaire(conf, session, `${action}:${version}`, { action, version }, `<button>${t(l, suspendu ? 'a_reprendre' : 'a_suspendre')}</button>`);
  /* Le journal est secondaire ici : illisible ou mal forme, il ne prive
     jamais l'utilisateur des formulaires de suspension et de revocation.
     Lecture et rendu sont proteges ensemble. */
  let blocJournal = '';
  try {
    const recents = await journal(env, 10);
    const quand = r => { const d = new Date(r.appliqueLe); return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') : '—'; };
    const resume = r => (Array.isArray(r.resumes) ? r.resumes.filter(x => typeof x === 'string').join(' ; ') : '').slice(0, 200);
    if (recents.length) {
      blocJournal = `<h2>${t(l, 'a_journal')}</h2><ul>${recents.map(r => `<li><a href="/changement/${echapper(String(r.id))}">${echapper(quand(r))}</a> · ${echapper(resume(r))}${r.annulePar ? ' · ' + t(l, 'a_annule') : ''}</li>`).join('')}</ul>`;
    }
  } catch (e) {
    if (e?.constructor?.name === 'ErreurGarde') throw e;
    blocJournal = `<h2>${t(l, 'a_journal')}</h2><p>${t(l, 'a_journal_indispo')}</p>`;
  }
  corps += blocJournal;
  return page(l, titre, corps, { large: true });
}

async function postAutorisations(request, env, conf, session) {
  if (!origineValide(request, conf)) return pageErreur(request, 'erreur_requete', 403);
  const p = await lireFormulaire(request);
  if (!p) return pageErreur(request, 'erreur_requete', 400);
  const action = p.get('action');
  /* Le jeton vaut pour cette action, sur cette cible exacte : un formulaire
     prepare avant une bascule de la suspension (ou pour un autre acces) ne
     vaut plus. */
  if (action === 'suspendre' || action === 'reprendre') {
    const version = await versionSuspension(env);
    if (!(await jetonValide(conf, session, `${action}:${version}`, p.get('jeton') || '')) || p.get('version') !== version) return pageErreur(request, 'erreur_expire', 400);
    await suspendreEcritures(env, action === 'suspendre');
    journaliser('autorisations', { action });
    return pageAutorisations(request, env, conf, session, action === 'suspendre' ? 'a_suspendu' : 'a_repris');
  }
  if (action === 'revoquer') {
    const id = p.get('grant') || '';
    if (!(await jetonValide(conf, session, `revoquer:${id}`, p.get('jeton') || ''))) return pageErreur(request, 'erreur_expire', 400);
    const grants = await toutesLesAutorisations(env);
    if (!grants.some(g => g.id === id)) return pageErreur(request, 'erreur_requete', 400);
    await env.OAUTH_PROVIDER.revokeGrant(id, utilisateur(env));
    journaliser('autorisations', { action: 'revoquer' });
    return pageAutorisations(request, env, conf, session, 'a_revoque');
  }
  return pageErreur(request, 'erreur_requete', 400);
}

/* --- la session d'un compte (mode comptes) ----------------------------------- */

const boutonDeconnexion = (l, conf, session) => formulaire(conf, session, 'deconnexion', {}, `<button>${t(l, 'a_deconnecter')}</button>`, '/deconnexion');

/* POST /deconnexion : ferme la session des pages. Les acces accordes aux IA
   restent ; un compte coupe peut toujours se deconnecter. */
async function deconnecter(request, conf, session) {
  if (request.method !== 'POST') return pageErreur(request, 'erreur_requete', 405);
  if (!origineValide(request, conf)) return pageErreur(request, 'erreur_requete', 403);
  const p = await lireFormulaire(request);
  if (!p) return pageErreur(request, 'erreur_requete', 400);
  if (!session || !(await jetonValide(conf, session, 'deconnexion', p.get('jeton') || ''))) return pageErreur(request, 'erreur_expire', 400);
  const l = langueDe(request);
  journaliser('deconnexion', {});
  return page(l, texteDe(l, 'titre_connecteur'), `<h1>${t(l, 'titre_connecteur')}</h1><p class="ok">${t(l, 'a_deconnecte')}</p>`,
    { entetes: { 'Set-Cookie': cookieSessionVide() } });
}

/* Relit l'acces du compte de la session. Rend l'environnement de ses pages
   et sa session completee de son adresse actuelle, ou la reponse a servir ;
   `{}` quand la session ne vaut plus et qu'il faut se reconnecter. */
async function ouvrirPages(request, env, conf, session) {
  let acces;
  try { acces = await env.COMPTES.acces(session.u, session.g); }
  catch {
    journaliser('page_refusee', { motif: 'indisponible' });
    return { reponse: pageErreur(request, 'erreur_fournisseur', 503) };
  }
  if (acces.statut === 'coupe') {
    const l = langueDe(request);
    journaliser('page_refusee', { motif: 'acces_coupe' });
    return { reponse: page(l, texteDe(l, 'erreur_titre'), `<h1>${t(l, 'erreur_titre')}</h1><p>${t(l, 'erreur_coupe')}</p>`
      + await boutonDeconnexion(l, conf, session), { statut: 403 }) };
  }
  if (acces.statut !== 'actif') return {};
  return {
    envCompte: { ...env.COMPTES.envPage(session.u, session.g), OAUTH_PROVIDER: env.OAUTH_PROVIDER },
    session: { ...session, adresse: acces.email },
  };
}

/* --- le point d'entree ---------------------------------------------------- */

export async function pagesProprietaire(request, env, conf = configuration(env)) {
  const chemin = new URL(request.url).pathname;
  let session = await lireSession(request, conf);
  if (conf.comptes && chemin === '/deconnexion') return deconnecter(request, conf, session);
  const m = /^\/changement\/(ch_[0-9a-f]{24})$/.exec(chemin);
  if (chemin !== '/autorisations' && !m) return pageErreur(request, 'erreur_requete', 404);
  if (conf.comptes && session) {
    const o = await ouvrirPages(request, env, conf, session);
    if (o.reponse) return o.reponse;
    session = o.session || null;
    env = o.envCompte || null;
  }
  if (!session) {
    if (request.method !== 'GET') return pageErreur(request, 'erreur_expire', 401);
    return versConnexion(conf, chemin);
  }
  if (m) return request.method === 'GET' ? pageChangement(request, env, m[1]) : pageErreur(request, 'erreur_requete', 405);
  return request.method === 'POST' ? postAutorisations(request, env, conf, session)
    : request.method === 'GET' ? pageAutorisations(request, env, conf, session) : pageErreur(request, 'erreur_requete', 405);
}
