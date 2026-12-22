/* Le mode comptes vu de l'exterieur : configuration, connexion par code,
   consentement, jetons, pages, et surtout l'isolement de deux comptes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instance, reglages, A, B, REV_A, REV_B, ORIGINE, URL_APP, CLAUDE, CHATGPT, Bocal, champ, INIT, supabase, etatStocke, aleatoire } from './aide/banc-comptes.mjs';
import { sceller, NOM_SESSION } from '../src/connexion.js';
import { gestionnaireMcp } from '../src/serveur.js';
import { clePublique } from '../src/cle-supabase.js';
import { SENTINELLE } from './donnees/etat-fictif.mjs';

const SOLDE = { compte_id: 'c_courant', affectation: 'courant', montant: 4321, apply_now: true };
/* Le jeton du formulaire d'une action, sur /autorisations : chaque action a
   le sien. */
const jetonDe = (html, action) => html.split('<form').find(f => f.includes(`name="action" value="${action}"`))?.match(/name="jeton" value="([^"]+)"/)?.[1];
/* Les lignes du journal pendant `f`. */
async function journalDe(f) {
  const lignes = [];
  const log = console.log;
  console.log = x => lignes.push(String(x));
  try { await f(); } finally { console.log = log; }
  return lignes;
}

/* --- la configuration ------------------------------------------------------ */

const refusees = {
  'mode inconnu': { UTILISATEURS: 'plusieurs' }, 'mode vide': { UTILISATEURS: '' },
  'cle d etat historique': { ETAT_CLE: 'state:default' }, 'cle d etat vide': { ETAT_CLE: '' },
  'adresse autorisee': { EMAIL_AUTORISE: 'x@exemple.test' }, 'domaine Access vide': { ACCESS_TEAM_DOMAIN: '' },
  'client Access': { ACCESS_CLIENT_ID: 'idaccessfictif12345' }, 'secret Access vide': { ACCESS_CLIENT_SECRET: '' },
  'sans base': { DB: undefined }, 'base sans lots': { DB: { prepare() {} } }, 'sans KV': { WEALTH: undefined }, 'sans KV OAuth': { OAUTH_KV: undefined },
  'sans Supabase': { SUPABASE_URL: undefined }, 'Supabase en clair': { SUPABASE_URL: 'http://projet-fictif.supabase.co' },
  'hote qui finit comme Supabase': { SUPABASE_URL: 'https://projet.supabase.co.pirate.example' },
  'Supabase avec identifiants': { SUPABASE_URL: 'https://a:b@projet-fictif.supabase.co' },
  'cle secrete de Supabase': { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_fictive0123456789' },
  'cle d administration de Supabase': { SUPABASE_SERVICE_ROLE_KEY: 'x' }, 'la meme, vide': { SUPABASE_SERVICE_ROLE_KEY: '' },
  'sans cle Supabase': { SUPABASE_PUBLISHABLE_KEY: undefined }, 'sans adresse d app': { URL_APP: undefined }, 'app avec parametres': { URL_APP: 'https://app.exemple.test/?x=1' },
  'cle de cookie courte': { CLE_COOKIE: 'courte' }, 'quota nul': { QUOTA_COMPTE_JOUR: '0' }, 'quota non entier': { QUOTA_GLOBAL_JOUR: '4.5' }, 'quota enorme': { QUOTA_COMPTE_JOUR: '1001' },
  'une seule cle Turnstile': { TURNSTILE_SITE_KEY: 'site' }, 'sans adresse MCP': { URL_MCP: undefined },
};
test('une configuration melangee ou incomplete ferme toutes les routes, sans rien lire', async () => {
  const ecarts = [];
  for (const [nom, enPlus] of Object.entries(refusees)) {
    const i = instance({ enPlus });
    for (const [chemin, init] of [['/authorize', {}], ['/token', { method: 'POST', body: '' }], ['/mcp', { method: 'POST', body: '{}' }], ['/', {}], ['/autorisations', {}]]) {
      const r = await i.appeler(chemin, init);
      if (r.status !== 503) ecarts.push(`${nom} ${chemin} : ${r.status}`);
    }
    if (i.kv.journal.length || i.d1.journal.length) ecarts.push(nom + ' : lecture');
  }
  assert.deepEqual(ecarts, []);
});
test('la configuration de reference est acceptee ; un autre hote reste inconnu', async () => {
  const i = instance();
  assert.equal((await i.appeler('/')).status, 200);
  assert.equal((await i.appeler(new Request('https://autre.exemple.workers.dev/'))).status, 404);
  assert.equal((await i.appeler('/callback?code=x')).status, 404, 'le retour d Access n existe pas ici');
});

test('cle Supabase : les deux formes publiques, aucune autre', () => {
  const jeton = role => ['e30', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');
  for (const bonne of ['sb_publishable_fictive0123456789', jeton('anon')]) assert.equal(clePublique(bonne), true, bonne);
  for (const autre of [jeton('service_role'), jeton(undefined), 'sb_secret_fictive0123456789', 'a.b.c', 'cle-quelconque-0123456789', '', null, undefined]) assert.equal(clePublique(autre), false, String(autre));
});

/* --- le parcours -------------------------------------------------------------- */

test('parcours complet : connexion, lecture, ecriture, annulation, restauration', async () => {
  const i = instance();
  const j = await i.connecter(A);
  assert.equal(j.scope, 'longward.lecture longward.ecriture');
  const init = await i.rpc(j.access_token, 'initialize', INIT);
  assert.match(init.json.result.instructions, /titulaire de ce compte/);
  assert.equal((await i.outil(j.access_token, 'get_wealth')).revision, REV_A);
  const v = await i.outil(j.access_token, 'prepare_set_cash_balance', { ...SOLDE, idempotency_key: 'parcours-0001' });
  assert.equal(v.application, 'applique', JSON.stringify(v));
  const apres = i.d1.ligne(A.id);
  assert.notEqual(apres.revision, REV_A);
  assert.match(apres.revision, /^r1-[0-9a-f-]{36}$/);
  assert.equal(i.d1.ligne(B.id).revision, REV_B, 'le compte voisin ne bouge pas');
  const sauvegardes = await i.outil(j.access_token, 'list_backups');
  const annule = await i.outil(j.access_token, 'prepare_undo_change', { change_id: v.change_id, idempotency_key: 'parcours-0002', apply_now: true });
  assert.equal(annule.application, 'applique', JSON.stringify(annule));
  /* Une restauration qui change vraiment quelque chose : apres un autre
     solde, elle ramene celui d'origine sous une revision neuve. */
  const solde = () => JSON.parse(i.d1.ligne(A.id).body).comptes.find(c => c.id === 'c_courant').cash.find(p => p.affectation === 'courant')?.montant;
  const origine = solde();
  const autre = await i.outil(j.access_token, 'prepare_set_cash_balance', { ...SOLDE, montant: 5678, idempotency_key: 'parcours-0003' });
  assert.equal(autre.application, 'applique');
  assert.equal(solde(), 5678);
  assert.notEqual(origine, 5678);
  const avant = i.d1.ligne(A.id).revision;
  const restaure = await i.outil(j.access_token, 'prepare_restore_backup', { backup_id: sauvegardes.sauvegardes[0].backup_id, idempotency_key: 'parcours-0004', apply_now: true });
  assert.equal(restaure.application, 'applique', JSON.stringify(restaure));
  assert.equal(solde(), origine);
  assert.notEqual(i.d1.ligne(A.id).revision, avant);
  assert.match(i.d1.ligne(A.id).revision, /^r1-[0-9a-f-]{36}$/);
  /* L'etat n'est jamais dans KV, et tout ce que KV porte est au compte. */
  assert.deepEqual([...i.kv.donnees.keys()].filter(k => !k.startsWith(`u:${A.id}:`) && !/^(grant|token|transaction):/.test(k)), []);
  assert.deepEqual(i.cles(`u:${A.id}:`).filter(k => k.includes('state:compte') && !k.includes(':backup:mcp:')), []);
});

test('la session Supabase se ferme, seule, et rien ne s ecrit avant l identification', async () => {
  const i = instance();
  const bocal = new Bocal();
  const p = await i.page(await i.urlAutorisation(CLAUDE, aleatoire(32)), bocal);
  const r1 = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse: '  Alice@Exemple.TEST ' }, bocal);
  bocal.prendre(r1);
  assert.deepEqual(i.kv.ecritures(), []);
  assert.deepEqual(supabase.appels.at(-1).corps, { email: A.email, create_user: false });
  const r2 = await i.poster('/connexion/code', { parcours: champ(await r1.text(), 'parcours'), code: '111 111' }, bocal);
  assert.equal(r2.status, 200);
  await Promise.all(i.attentes);
  const sortie = supabase.appels.at(-1);
  assert.equal(sortie.chemin, '/auth/v1/logout?scope=local');
  assert.equal(sortie.entetes.get('Authorization'), 'Bearer jeton-supabase-fictif');
});

test('une adresse inconnue et une adresse connue rendent la meme page', async () => {
  const rendu = async (adresse, reponse = null) => {
    const i = instance();
    const bocal = new Bocal();
    const p = await i.page('/connexion?retour=/autorisations', bocal);
    supabase.reponse = reponse ? { '/auth/v1/otp': reponse } : {};
    const r = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse }, bocal);
    return { statut: r.status, html: (await r.text()).replaceAll(adresse, 'ADRESSE').replace(/name="parcours" value="[^"]+"/g, '') };
  };
  const inconnue = await rendu('inconnue@exemple.test');
  assert.equal(inconnue.statut, 200);
  assert.deepEqual(inconnue, await rendu(A.email));
  /* Le frein du fournisseur et la panne du courrier ne tombent que sur une
     adresse connue : les dire dirait qu'elle l'est. */
  const trop = new DOMException('trop long', 'TimeoutError');
  for (const reponse of [{ statut: 429, corps: { error_code: 'over_email_send_rate_limit' } },
    { statut: 500, corps: { error_code: 'unexpected_failure' } }, { statut: 504, corps: { error_code: 'request_timeout' } },
    trop, new Response(new ReadableStream({ start: c => c.error(trop) }), { status: 500 })]) {
    assert.deepEqual(await rendu(A.email, reponse), inconnue, String(reponse.statut || reponse.name || 'corps interrompu'));
  }
});

test('les pages du connecteur renvoient vers l app un compte sans espace, sans rien inscrire', async () => {
  const i = instance({ comptes: [[B, REV_B]] });
  const bocal = new Bocal();
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const c = await i.identifier(p.html, A, bocal);
  assert.equal(c.r.status, 403);
  assert.ok(c.html.includes(`href="${URL_APP}"`));
  assert.deepEqual(i.lire('SELECT * FROM mcp_comptes'), []);
  assert.deepEqual(i.kv.ecritures(), []);
});

test('un patrimoine efface dans l app : les outils disent quoi faire', async () => {
  const i = instance();
  const j = await i.connecter(A);
  i.sql("UPDATE portfolios SET body = '', revision = '' WHERE owner_id = ?", A.id);
  assert.ok((await i.outil(j.access_token, 'get_wealth')).erreur.includes(URL_APP));
  assert.ok((await i.outil(j.access_token, 'get_sync_status')).erreur.includes(URL_APP));
  assert.deepEqual(i.d1.ligne(A.id), { body: '', revision: '' }, 'aucun etat recree');
});

/* --- les freins et les pannes de la connexion ------------------------------------ */

test('freins : adresse, code, IP, sur les seaux de l app', async () => {
  const i = instance();
  const demander = async (qui, ip) => {
    const bocal = new Bocal();
    const p = await i.page('/connexion?retour=/autorisations', bocal);
    const r = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse: qui }, bocal, { 'CF-Connecting-IP': ip });
    bocal.prendre(r);
    return { r, html: await r.text(), bocal };
  };
  let d;
  for (let n = 0; n < 3; n++) { const e = await demander(A.email, '192.0.2.10'); assert.equal(e.r.status, 200); d = e; }
  assert.equal((await demander(A.email, '192.0.2.11')).r.status, 429, 'quatrieme demande pour la meme adresse');
  const essai = () => i.poster('/connexion/code', { parcours: champ(d.html, 'parcours'), code: '999999' }, d.bocal);
  for (let n = 0; n < 10; n++) assert.equal((await essai()).status, 401);
  assert.equal((await essai()).status, 429, 'onzieme code');
  assert.equal((await i.poster('/connexion/code', { parcours: champ(d.html, 'parcours'), code: A.code }, d.bocal)).status, 429, 'meme le bon');
  const seaux = i.lire('SELECT bucket FROM auth_throttle ORDER BY bucket').map(x => x.bucket);
  assert.deepEqual(seaux, [`code:mail:${A.email}`, 'otp:ip:192.0.2.10', 'otp:ip:192.0.2.11', `otp:mail:${A.email}`]);
  for (let n = 0; n < 12; n++) assert.equal((await demander(`x${n}@exemple.test`, '192.0.2.12')).r.status, 200);
  assert.equal((await demander('x13@exemple.test', '192.0.2.12')).r.status, 429, 'treizieme demande de la meme adresse IP');
});

test('Supabase ou la base en panne : refus temporaire, jamais une connexion', async () => {
  for (const [chemin, reponse, attendu] of [
    ['/auth/v1/otp', { statut: 500 }, 503], ['/auth/v1/otp', { statut: 401, corps: { error_code: 'x' } }, 503],
    ['/auth/v1/otp', new Error('reseau'), 503],
    ['/auth/v1/verify', { statut: 500 }, 503], ['/auth/v1/verify', new Error('reseau'), 503],
    ['/auth/v1/verify', { corps: { user: { id: A.id, email: A.email } } }, 403],
    ['/auth/v1/verify', { corps: { user: { id: A.id, email: B.email, email_confirmed_at: 'x' } } }, 403],
    ['/auth/v1/verify', { corps: { user: { id: 'proprietaire', email: A.email, email_confirmed_at: 'x' } } }, 403],
  ]) {
    const i = instance();
    supabase.reponse = { [chemin]: reponse };
    const c = await i.jusquauConsentement(A);
    assert.equal(c.r.status, attendu, chemin + ' ' + JSON.stringify(reponse));
    assert.deepEqual(i.kv.ecritures(), []);
  }
  for (const motif of [/auth_throttle/, /LEFT JOIN users/, /INSERT INTO mcp_comptes/]) {
    const i = instance();
    i.d1.panne(motif);
    const c = await i.jusquauConsentement(A);
    assert.equal(c.r.status, 503, String(motif));
    assert.deepEqual(i.kv.ecritures(), []);
  }
});

test('Turnstile : le widget sur la page de l adresse seulement, et un controle qui ne laisse pas passer', async () => {
  const cles = { TURNSTILE_SITE_KEY: 'site-fictif', TURNSTILE_SECRET_KEY: 'secret-fictif' };
  for (const [verdict, jeton, attendu] of [[true, 'j', 200], [false, 'j', 400], [true, '', 400], [null, 'j', 503]]) {
    const i = instance({ enPlus: cles });
    supabase.turnstile = verdict;
    const bocal = new Bocal();
    const p = await i.page('/connexion?retour=/autorisations', bocal);
    assert.match(p.r.headers.get('Content-Security-Policy'), /script-src https:\/\/challenges\.cloudflare\.com/);
    const r = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse: A.email, 'cf-turnstile-response': jeton }, bocal);
    assert.equal(r.status, attendu, `${verdict} ${jeton}`);
    if (attendu === 200) assert.doesNotMatch(r.headers.get('Content-Security-Policy'), /script-src/);
    else assert.equal(supabase.appels.length, 0);
  }
  const sans = instance();
  assert.doesNotMatch((await sans.page('/connexion?retour=/autorisations', new Bocal())).r.headers.get('Content-Security-Policy'), /script-src/);
});

test('les formulaires de connexion refusent une autre origine, un champ double, un parcours absent', async () => {
  const i = instance();
  const bocal = new Bocal();
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const champs = { parcours: champ(p.html, 'parcours'), adresse: A.email };
  assert.equal((await i.poster('/connexion/adresse', champs, bocal, { Origin: 'https://pirate.example' })).status, 403);
  assert.equal((await i.poster('/connexion/adresse', [...Object.entries(champs), ['adresse', B.email]], bocal)).status, 400);
  assert.equal((await i.poster('/connexion/adresse', champs, new Bocal())).status, 400);
  assert.equal((await i.poster('/connexion/code', { parcours: champs.parcours, code: A.code }, bocal)).status, 400, 'le code avant l adresse');
  assert.equal((await i.appeler('/connexion/adresse')).status, 405);
  assert.equal((await i.page('/connexion?retour=https://pirate.example', new Bocal())).r.status, 400);
  assert.equal(supabase.appels.length, 0);
});

/* --- la preuve du consentement ------------------------------------------------------- */

test('la preuve lie l accord a sa demande et a son compte', async () => {
  const i = instance();
  const bocal = new Bocal();
  const un = await i.jusquauConsentement(A, { bocal });
  const deux = await i.jusquauConsentement(B, { bocal, client: CHATGPT });
  const accorder = (c, preuve) => i.poster('/consentement', { handle: c.handle, ...(preuve === undefined ? {} : { preuve }), decision: 'autoriser' }, bocal);
  assert.equal((await accorder(un, deux.preuve)).status, 400, 'preuve d un autre onglet');
  assert.equal((await accorder(un, undefined)).status, 400, 'sans preuve');
  assert.equal((await accorder(un, 'x.y')).status, 400, 'preuve fausse');
  assert.deepEqual(i.cles('grant:'), []);
  /* Aucun de ces refus n'a consomme les demandes. */
  assert.equal((await accorder(un, un.preuve)).status, 302);
  assert.equal((await accorder(deux, deux.preuve)).status, 302);
  assert.equal(i.cles(`grant:${A.id}:`).length, 1);
  assert.equal(i.cles(`grant:${B.id}:`).length, 1);
  assert.equal((await accorder(un, un.preuve)).status, 400, 'rejouee');
});

test('un compte coupe entre la page et l accord n obtient rien ; refuser reste possible', async () => {
  const i = instance();
  const c = await i.jusquauConsentement(A);
  i.sql('UPDATE mcp_comptes SET coupe_le = 1 WHERE id = ?', A.id);
  assert.equal((await i.poster('/consentement', { handle: c.handle, preuve: c.preuve, decision: 'autoriser' }, c.bocal)).status, 403);
  assert.deepEqual(i.cles('grant:'), []);
  assert.equal((await i.poster('/consentement', { handle: c.handle, preuve: c.preuve, decision: 'refuser' }, c.bocal)).status, 302);
  const encore = await i.jusquauConsentement(A);
  assert.equal(encore.r.status, 403);
  assert.match(encore.html, /a été coupé/);
});

/* --- l'acces, a chaque appel ------------------------------------------------------------ */

test('coupure, suppression, purge, panne : le jeton valide ne suffit pas', async () => {
  const cas = {
    coupe: [i => i.sql('UPDATE mcp_comptes SET coupe_le = 1 WHERE id = ?', A.id), 401, 400, 'invalid_grant'],
    supprime: [i => i.sql('DELETE FROM users WHERE id = ?', A.id), 401, 400, 'invalid_grant'],
    reinitialise: [i => i.sql('UPDATE mcp_comptes SET a_purger_le = 1 WHERE id = ?', A.id), 401, 400, 'invalid_grant'],
    'autre generation': [i => i.sql('UPDATE mcp_comptes SET generation = ? WHERE id = ?', 'f'.repeat(32), A.id), 401, 400, 'invalid_grant'],
  };
  for (const [nom, [geste, mcp, jeton, erreur]] of Object.entries(cas)) {
    const i = instance();
    const j = await i.connecter(A);
    const voisin = await i.connecter(B);
    geste(i);
    i.kv.journal.length = 0;
    const r = await i.rpc(j.access_token, 'tools/call', { name: 'get_wealth', arguments: {} });
    assert.equal(r.statut, mcp, nom);
    assert.match(r.entetes.get('WWW-Authenticate'), /invalid_token/);
    assert.deepEqual(i.kv.journal.filter(o => !/^(grant|token|client):/.test(o.cle)), [], nom + ' : aucune donnee lue');
    const f = await i.rafraichir(j);
    assert.equal(f.status, jeton, nom);
    assert.equal((await f.json()).error, erreur);
    assert.equal((await i.rpc(voisin.access_token, 'tools/list')).statut, 200, nom + ' : le voisin garde son acces');
  }
  /* Une base muette : refus passager, l'autorisation reste. */
  const i = instance();
  const j = await i.connecter(A);
  i.d1.panne(/LEFT JOIN users/);
  assert.equal((await i.rpc(j.access_token, 'tools/list')).statut, 503);
  i.d1.panne(/LEFT JOIN users/);
  const f = await i.rafraichir(j);
  assert.equal(f.status, 503);
  assert.equal((await f.json()).error, 'temporarily_unavailable');
  assert.equal(i.cles(`grant:${A.id}:`).length, 1);
  assert.equal((await i.rpc(j.access_token, 'tools/list')).statut, 200);
  assert.equal((await i.rafraichir(j)).status, 200);
});

test('un jeton dont l identite ne tient pas est refuse avant toute lecture', async () => {
  const lus = [];
  const env = { HOTE_CANONIQUE: 'longward-beta-mcp.exemple.workers.dev',
    COMPTES: { acces: async () => { lus.push('acces'); return { statut: 'actif' }; }, envLecture: () => { lus.push('lecture'); return {}; }, envEcriture: () => { lus.push('ecriture'); return {}; } } };
  const g = 'f'.repeat(32);
  const cas = {
    'sans props': [undefined, A.id], 'props vides': [{}, A.id], 'props historiques': [{ v: 1 }, 'proprietaire'], 'version inconnue': [{ v: 3, id: A.id, g }, A.id],
    'autre utilisateur': [{ v: 2, id: A.id, g }, B.id], 'sans utilisateur': [{ v: 2, id: A.id, g }, undefined],
    'identifiant mal forme': [{ v: 2, id: 'proprietaire', g }, 'proprietaire'], 'sans generation': [{ v: 2, id: A.id }, A.id], 'generation mal formee': [{ v: 2, id: A.id, g: 'F'.repeat(32) }, A.id],
  };
  const appeler = (e, props, userId) => gestionnaireMcp.fetch(new Request(ORIGINE + '/mcp', { method: 'POST', body: '{}' }), e, { props, auth: { userId, clientId: 'c', scope: [] }, waitUntil() {} });
  for (const [nom, [props, userId]] of Object.entries(cas)) {
    const r = await appeler(env, props, userId);
    assert.equal(r.status, 401, nom);
    assert.match(r.headers.get('WWW-Authenticate'), /invalid_token/, nom);
  }
  assert.deepEqual(lus, []);
  /* Et le mode historique ne prend pas les jetons d'un compte. */
  const historique = { HOTE_CANONIQUE: 'x.test', WEALTH: new Proxy({}, { get() { throw new Error('KV lu'); } }) };
  for (const [props, userId] of [[{ v: 2, id: A.id, g }, A.id], [{ v: 1 }, A.id], [undefined, 'proprietaire']]) assert.equal((await appeler(historique, props, userId)).status, 401);
});

test('get_sync_status dit ce que la connexion permet vraiment', async () => {
  const i = instance();
  const lecture = await i.connecter(A, { decision: 'autoriser' });
  const ecriture = await i.connecter(A, { client: CHATGPT });
  const dit = async j => (await i.outil(j.access_token, 'get_sync_status')).ecritures;
  assert.match(await dit(lecture), /^Fermées/);
  assert.match(await dit(ecriture), /^Ouvertes/);
  const bocal = await i.session(A);
  const page = (await i.page('/autorisations', bocal)).html;
  await i.poster('/autorisations', { action: 'suspendre', version: champ(page, 'version'), jeton: jetonDe(page, 'suspendre') }, bocal);
  assert.match(await dit(ecriture), /^Suspendues/);
  assert.match(await dit(lecture), /^Fermées/);
});

/* --- l'isolement ------------------------------------------------------------------------- */

test('isolement : rien de B n est atteignable depuis A', async () => {
  const i = instance();
  const a = await i.connecter(A);
  const b = await i.connecter(B);
  /* Meme client, meme cle d'idempotence, meme demande : deux changements. */
  const demande = { ...SOLDE, idempotency_key: 'commune-0001' };
  const va = await i.outil(a.access_token, 'prepare_set_cash_balance', demande);
  const vb = await i.outil(b.access_token, 'prepare_set_cash_balance', demande);
  assert.equal(va.application, 'applique');
  assert.equal(vb.application, 'applique');
  assert.notEqual(va.change_id, vb.change_id);
  /* Un changement de B repond a A exactement comme un changement qui
     n'existe pas. */
  for (const outil of ['get_change_status', 'apply_change', 'cancel_change', 'prepare_undo_change']) {
    const etranger = await i.outil(a.access_token, outil, { change_id: vb.change_id });
    assert.ok(etranger.erreur, outil);
    assert.deepEqual(etranger, await i.outil(a.access_token, outil, { change_id: 'ch_' + '0'.repeat(24) }), outil);
  }
  assert.deepEqual((await i.outil(a.access_token, 'list_changes')).changements.map(c => c.change_id), [va.change_id]);
  const sb = (await i.outil(b.access_token, 'list_backups')).sauvegardes[0];
  assert.ok((await i.outil(a.access_token, 'prepare_restore_backup', { backup_id: sb.backup_id })).erreur);
  /* Les pages. */
  const sa = await i.session(A);
  assert.equal((await i.page('/changement/' + va.change_id, sa)).r.status, 200);
  const etranger = await i.page('/changement/' + vb.change_id, sa);
  const inconnu = await i.page('/changement/ch_' + '0'.repeat(24), sa);
  assert.equal(etranger.r.status, 404);
  assert.equal(etranger.html, inconnu.html, 'un changement d un autre compte est un changement inconnu');
  const page = await i.page('/autorisations', sa);
  assert.ok(page.html.includes(A.email) && !page.html.includes(B.email));
  assert.equal([...page.html.matchAll(/name="action" value="revoquer"/g)].length, 1);
  /* Revoquer, suspendre : chez A seulement. */
  const grantB = i.cles(`grant:${B.id}:`)[0].split(':')[2];
  const revoquer = jetonDe(page.html, 'revoquer');
  const grantA = champ(page.html, 'grant');
  assert.notEqual(grantA, grantB);
  assert.equal((await i.poster('/autorisations', { action: 'revoquer', grant: grantB, jeton: revoquer }, sa)).status, 400);
  assert.equal(i.cles(`grant:${B.id}:`).length, 1);
  const version = champ(page.html, 'version');
  assert.equal((await i.poster('/autorisations', { action: 'suspendre', version, jeton: jetonDe(page.html, 'suspendre') }, sa)).status, 200);
  assert.match((await i.outil(a.access_token, 'prepare_set_cash_balance', { ...demande, idempotency_key: 'commune-0002' })).erreur, /suspendues/);
  assert.equal((await i.outil(b.access_token, 'prepare_set_cash_balance', { ...demande, montant: 1234, idempotency_key: 'commune-0002' })).application, 'applique');
  /* Le meme formulaire, sur sa propre autorisation, la revoque ; celle de B
     tient toujours. */
  assert.equal((await i.poster('/autorisations', { action: 'revoquer', grant: grantA, jeton: revoquer }, sa)).status, 200);
  assert.deepEqual(i.cles(`grant:${A.id}:`), []);
  assert.equal((await i.rpc(a.access_token, 'tools/list')).statut, 401);
  assert.equal((await i.rpc(b.access_token, 'tools/list')).statut, 200);
});

test('appels entrelaces : chacun recoit ses donnees', async () => {
  const autre = JSON.parse(JSON.stringify(etatStocke).replaceAll('Compte courant', 'Compte de Bob'));
  const i = instance({ comptes: [[A, REV_A], [B, REV_B, autre]] });
  const a = await i.connecter(A);
  const b = await i.connecter(B);
  i.d1.retard(/SELECT body, revision FROM portfolios/, 5);
  i.d1.retard(/LEFT JOIN users/, 3);
  const r = await Promise.all(Array.from({ length: 12 }, (_, n) => i.outil((n % 2 ? b : a).access_token, 'get_accounts')));
  r.forEach((x, n) => {
    assert.equal(x.revision, n % 2 ? REV_B : REV_A);
    assert.equal(JSON.stringify(x).includes('Compte de Bob'), n % 2 === 1);
  });
});

test('ni identifiant, ni adresse, ni cle physique dans les sorties et le journal', async () => {
  const sorties = [];
  const lignes = await journalDe(async () => {
    const i = instance();
    const j = await i.connecter(A);
    const liste = (await i.rpc(j.access_token, 'tools/list')).json.result.tools.filter(t => t.annotations.readOnlyHint && !(t.inputSchema.required || []).length);
    for (const t of liste) sorties.push((await i.rpc(j.access_token, 'tools/call', { name: t.name, arguments: {} })).texte);
    sorties.push((await i.rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { ...SOLDE, idempotency_key: 'sorties-0001' } })).texte);
    await i.page('/autorisations', await i.session(A));
    await i.planifier();
    i.sql('UPDATE mcp_comptes SET coupe_le = 1');
    await i.rpc(j.access_token, 'tools/list');
  });
  assert.ok(sorties.length > 10 && lignes.length > 10);
  for (const x of [...sorties, ...lignes]) {
    for (const interdit of [A.id, A.email, 'u:', 'state:compte', 'jeton-supabase']) assert.ok(!x.includes(interdit), `${interdit} dans ${x.slice(0, 200)}`);
  }
  for (const l of lignes) assert.ok(!l.includes(SENTINELLE) && !l.includes('4321'), l);
});

/* --- les sessions ------------------------------------------------------------------------- */

test('session : une version historique, un compte coupe, une ancienne generation', async () => {
  const i = instance();
  const cle = reglages().CLE_COOKIE;
  const charge = { e: Math.floor(Date.now() / 1000) + 600, n: 'alea' };
  for (const s of [{ v: 1, ...charge }, { v: 2, ...charge }, { v: 2, ...charge, u: 'proprietaire', g: 'f'.repeat(32) }]) {
    const bocal = new Bocal();
    bocal.cookies.set(NOM_SESSION, await sceller(cle, NOM_SESSION, s));
    assert.equal((await i.page('/autorisations', bocal)).r.status, 302, JSON.stringify(s));
  }
  const bocal = await i.session(A);
  i.sql('UPDATE mcp_comptes SET coupe_le = 1');
  const coupe = await i.page('/autorisations', bocal);
  assert.equal(coupe.r.status, 403);
  const sortie = await i.poster('/deconnexion', { jeton: champ(coupe.html, 'jeton') }, bocal);
  assert.equal(sortie.status, 200, 'un compte coupe se deconnecte');
  bocal.prendre(sortie);
  assert.equal(bocal.cookies.has(NOM_SESSION), false);
  i.sql('UPDATE mcp_comptes SET coupe_le = NULL');
  const vieux = await i.session(A);
  i.sql('UPDATE mcp_comptes SET generation = ?', 'e'.repeat(32));
  assert.equal((await i.page('/autorisations', vieux)).r.status, 302);
  assert.equal((await i.poster('/deconnexion', { jeton: 'x' }, vieux)).status, 400);
});
