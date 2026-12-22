/* Les pages que voit une personne qui branche son IA : l'aide, l'adresse, le
   code et son renvoi, l'accord, les acces accordes ; et ce que le connecteur
   dit a l'IA d'un espace vide ou de demonstration. Tout est fictif. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A, B, REV_A, CLAUDE, CHATGPT, ORIGINE, URL_APP, Bocal, INIT, NAVIGATEUR, aleatoire, champ, etatStocke, instance, supabase } from './aide/banc-comptes.mjs';
import { clientAutorise, nomClient, navigationHumaine } from '../src/frontal.js';
import { AVERTISSEMENT_DEMONSTRATION, AVERTISSEMENT_RETOUR_DEMONSTRATION, estDemonstration } from '../src/etat.js';

/* La page sans ses volets : ce qui se lit sans rien deplier. */
const visible = html => html.replace(/<details>[\s\S]*?<\/details>/g, '');

test('le nom d un client vient de l adresse de son document, et de rien d autre', () => {
  for (const [id, nom] of [
    ['https://claude.ai/oauth/mcp-oauth-client-metadata', 'Claude'],
    ['https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code'],
    ['https://chatgpt.com/oauth/client.json', 'ChatGPT'],
    ['https://chatgpt.com/oauth/cb9f8e7d6c/client.json', 'ChatGPT'],
    ['https://chatgpt.com/oauth/codex/cb0123456789/client.json', 'Codex'],
  ]) {
    assert.ok(clientAutorise(id), id);
    assert.equal(nomClient(id), nom, id);
  }
  for (const id of ['https://pirate.example/oauth/claude-code-client-metadata', 'pas une adresse', '', null, undefined]) assert.equal(nomClient(id), null, String(id));
});

/* --- l'adresse du connecteur dans un navigateur ------------------------------ */

test('GET /mcp : une personne est menee a la page d aide, un client garde son 401', async () => {
  const i = instance();
  const navigateur = { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  const r = await i.appeler('/mcp', { headers: navigateur });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('Location'), ORIGINE + '/');
  const cas = {
    'sans en-tete': {},
    'Sec-Fetch absent': { Accept: navigateur.Accept },
    'mode cors': { ...navigateur, 'Sec-Fetch-Mode': 'cors' },
    'cadre': { ...navigateur, 'Sec-Fetch-Dest': 'iframe' },
    'Accept */*': { ...navigateur, Accept: '*/*' },
    'HTML refuse': { ...navigateur, Accept: 'text/html;q=0, */*' },
    'HTML refuse, en decimales': { ...navigateur, Accept: 'text/html; q=0.00, */*' },
    'autre type': { ...navigateur, Accept: 'text/htmlx, */*' },
    'flux d evenements': { ...navigateur, Accept: 'text/html, text/event-stream' },
    'jeton': { ...navigateur, Authorization: 'Bearer x' },
    'en-tete MCP': { ...navigateur, 'MCP-Protocol-Version': '2025-06-18' },
    'session MCP': { ...navigateur, 'Mcp-Session-Id': 'x' },
  };
  for (const [nom, headers] of Object.entries(cas)) {
    const x = await i.appeler('/mcp', { headers });
    assert.equal(x.status, 401, nom);
    assert.match(x.headers.get('WWW-Authenticate') || '', /resource_metadata=/, nom);
  }
  assert.equal(navigationHumaine(new Request(ORIGINE + '/mcp', { method: 'POST', headers: navigateur })), false, 'POST');
});

test('la page d aide : l adresse, le geste par IA, les acces, sans script ni donnee', async () => {
  const i = instance();
  const r = await i.appeler('/');
  const html = await r.text();
  assert.equal(r.status, 200);
  for (const m of [`${ORIGINE}/mcp`, `claude mcp add --transport http longward ${ORIGINE}/mcp`, `codex mcp add longward --url ${ORIGINE}/mcp`, 'href="/autorisations"', 'ChatGPT']) {
    assert.ok(html.includes(m), m);
  }
  assert.doesNotMatch(html, /<script/);
  assert.match(r.headers.get('Content-Security-Policy'), /default-src 'none'/);
  assert.deepEqual(i.kv.journal, [], 'la page ne lit rien');
  const en = await (await i.appeler('/', { headers: { 'Accept-Language': 'en' } })).text();
  assert.match(en, /lang="en"/);
  assert.match(en, /Link your AI to Longward/);
  /* Le guide vit dans l'app, une page par langue. */
  assert.ok(html.includes(`href="${URL_APP}brancher-une-ia"`));
  assert.ok(en.includes(`href="${URL_APP}connect-an-ai"`));
});

/* --- le code et son renvoi ------------------------------------------------------ */

/* Jusqu'a la page du code. */
async function jusquauCode(i, adresse, bocal = new Bocal()) {
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const r = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse }, bocal);
  bocal.prendre(r);
  return { r, html: await r.text(), bocal };
}
const renvoyer = async (i, d, entetes) => {
  const r = await i.poster('/connexion/renvoyer', { parcours: champ(d.html, 'parcours') }, d.bocal, entetes);
  d.bocal.prendre(r);
  return { r, html: await r.text(), bocal: d.bocal };
};
const sansPropre = (html, adresse) => html.replaceAll(adresse, 'ADRESSE').replace(/name="parcours" value="[^"]+"/g, '');

test('renvoyer un code : meme parcours, meme page que l adresse ait un compte ou non', async () => {
  const i = instance();
  const connue = await renvoyer(i, await jusquauCode(i, A.email));
  assert.equal(connue.r.status, 200);
  assert.deepEqual(supabase.appels.map(a => [a.chemin, a.corps]), [
    ['/auth/v1/otp', { email: A.email, create_user: false }], ['/auth/v1/otp', { email: A.email, create_user: false }]]);
  const inconnue = await renvoyer(i, await jusquauCode(i, 'inconnue@exemple.test'));
  assert.equal(inconnue.r.status, 200);
  assert.equal(sansPropre(connue.html, A.email), sansPropre(inconnue.html, 'inconnue@exemple.test'));
  /* Le frein du fournisseur ne tombe que sur une adresse connue. */
  const autre = await jusquauCode(i, B.email);
  supabase.reponse = { '/auth/v1/otp': { statut: 429 } };
  const freinee = await renvoyer(i, autre);
  supabase.reponse = {};
  assert.equal(freinee.r.status, 200);
  assert.equal(sansPropre(freinee.html, B.email), sansPropre(inconnue.html, 'inconnue@exemple.test'));
  /* Le parcours continue jusqu'au bout. */
  const fin = await i.poster('/connexion/code', { parcours: champ(connue.html, 'parcours'), code: A.code }, connue.bocal);
  assert.equal(fin.status, 303);
  assert.equal(new URL(fin.headers.get('Location'), ORIGINE).pathname, '/autorisations');
});

test('renvoyer un code : les freins de l envoi, sans contournement', async () => {
  const i = instance();
  const d = await jusquauCode(i, A.email);
  assert.equal((await renvoyer(i, d)).r.status, 200);
  assert.equal((await renvoyer(i, d)).r.status, 200);
  const trop = await renvoyer(i, d);
  assert.equal(trop.r.status, 429, 'quatrieme envoi vers cette adresse');
  assert.match(trop.html, /action="\/connexion\/code"/, 'le dernier code recu peut encore se saisir');
  assert.equal(supabase.appels.length, 3);
  assert.equal((await jusquauCode(i, A.email)).r.status, 429, 'le meme seau que la page de l adresse');
});

test('renvoyer un code : ni adresse transmise, ni parcours emprunte, ni autre origine', async () => {
  const i = instance();
  const bocal = new Bocal();
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const avant = { parcours: champ(p.html, 'parcours') };
  assert.equal((await i.poster('/connexion/renvoyer', avant, bocal)).status, 400, 'aucun code encore demande');
  const d = await jusquauCode(i, A.email);
  const champs = { parcours: champ(d.html, 'parcours') };
  assert.equal((await i.poster('/connexion/renvoyer', champs, new Bocal())).status, 400, 'autre navigateur');
  assert.equal((await i.poster('/connexion/renvoyer', champs, d.bocal, { Origin: 'https://pirate.example' })).status, 403);
  assert.equal((await i.appeler('/connexion/renvoyer')).status, 405);
  assert.equal(supabase.appels.length, 1);
  assert.equal((await i.poster('/connexion/renvoyer', { ...champs, adresse: B.email }, d.bocal)).status, 200);
  assert.equal(supabase.appels.length, 2);
  assert.equal(supabase.appels.at(-1).corps.email, A.email, 'l adresse du parcours, jamais celle du formulaire');
});

test('avec Turnstile, un nouveau code repasse par la page qui porte le controle', async () => {
  const i = instance({ enPlus: { TURNSTILE_SITE_KEY: 'site-fictif', TURNSTILE_SECRET_KEY: 'secret-fictif' } });
  supabase.turnstile = true;
  const bocal = new Bocal();
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const r = await i.poster('/connexion/adresse', { parcours: champ(p.html, 'parcours'), adresse: A.email, 'cf-turnstile-response': 'j' }, bocal);
  bocal.prendre(r);
  const html = await r.text();
  assert.doesNotMatch(html, /\/connexion\/renvoyer/);
  assert.equal((await renvoyer(i, { html, bocal })).r.status, 400, 'force a la main : refuse sans controle');
  assert.equal(supabase.appels.length, 1);
});

/* --- l'accord -------------------------------------------------------------------- */

test('le consentement en anglais dit la meme chose', async () => {
  const i = instance();
  const poster = i.poster;
  i.poster = (chemin, champs, bocal, entetes = {}) => poster(chemin, champs, bocal, { ...entetes, 'Accept-Language': 'en' });
  const { r, html } = await i.jusquauConsentement(A, { client: CLAUDE });
  assert.equal(r.status, 200);
  assert.match(html, /lang="en"/);
  const v = visible(html);
  for (const m of ['Claude wants to access your Longward', `Longward account: ${A.email}`, 'If you did not ask for anything, refuse', 'accounts, positions, budget, history and monthly notes',
    'deletes and restores', 'without asking you again', 'backup is taken before each change', 'technically read', '30 days', 'href="/autorisations"', 'you go back to claude.ai']) assert.ok(v.includes(m), m);
});

test('le consentement dit tout ce qui engage sans rien deplier, le choix recommande d abord', async () => {
  const i = instance();
  const { r, html } = await i.jusquauConsentement(A, { client: CLAUDE });
  assert.equal(r.status, 200);
  const v = visible(html);
  for (const m of ['Claude veut accéder à ton Longward', 'Claude (claude.ai)', A.email, 'Si tu n’as rien demandé, refuse',
    'comptes, positions, budget, historique et notes', 'supprime et restaure', 'sans te redemander', 'envoie tes relevés ou des captures à ton IA', 'sauvegarde est prise avant chaque changement',
    'peut techniquement lire', '30 jours', 'href="/autorisations"', 'tu reviens sur claude.ai']) assert.ok(v.includes(m), m);
  const ordre = ['value="autoriser_ecriture"', 'value="autoriser"', 'value="refuser"'].map(x => v.indexOf(x));
  assert.ok(ordre.every(n => n > 0) && ordre[0] < ordre[1] && ordre[1] < ordre[2], String(ordre));
  assert.match(v, /value="autoriser_ecriture"><b>[^/]*recommandé/);
  assert.equal(v.split('recommandé').length, 2, 'un seul choix recommande');
  assert.doesNotMatch(html, /<script|<img|src=/);
});

test('les acces accordes : le nom, le droit et la date de fin, a trente jours', async () => {
  const i = instance();
  const t0 = Math.floor(Date.now() / 1000);
  await i.connecter(A, { client: CHATGPT, decision: 'autoriser' });
  const bocal = await i.session(A);
  const { html } = await i.page('/autorisations', bocal);
  const jour = s => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(s * 1000));
  assert.match(html, /<b>ChatGPT<\/b>/);
  const fins = [t0, t0 + 60].map(t => `valable jusqu’au ${jour(t + 30 * 24 * 3600)}`);
  assert.ok(fins.some(f => html.includes(f)), fins[0]);
  assert.match(html, /déconnecte Longward dans cette IA/);
});

test('un client refuse apprend lesquels sont acceptes', async () => {
  const i = instance();
  const u = new URL(ORIGINE + (await i.urlAutorisation(CLAUDE, aleatoire(32))));
  u.searchParams.set('client_id', 'https://pirate.example/client.json');
  const r = await i.appeler(u.pathname + u.search, { headers: NAVIGATEUR });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /Claude, Claude Code, ChatGPT et Codex/);
  assert.ok(!html.includes('pirate'), 'rien de ce qui a ete envoye ne s affiche');
});

/* --- ce que l'IA sait dire --------------------------------------------------------- */

test('les consignes : passer en ecriture, retirer un acces, controler la demonstration avant d ecrire', async () => {
  const i = instance();
  const lire = await i.rpc((await i.connecter(A, { decision: 'autoriser' })).access_token, 'initialize', INIT);
  const ecrire = await i.rpc((await i.connecter(A, { client: CHATGPT })).access_token, 'initialize', INIT);
  const [l, e] = [lire, ecrire].map(x => x.json.result.instructions);
  for (const s of [l, e]) assert.ok(s.includes(`${ORIGINE}/autorisations`));
  assert.match(l, /« Lire et modifier »/);
  assert.match(e, /Avant ta première écriture, lis get_sync_status/);
  assert.doesNotMatch(l, /get_sync_status/);
});

test('jeu de demonstration : chaque lecture et chaque apercu le disent, un vrai espace jamais', async () => {
  assert.deepEqual([{ seedVersion: 6 }, { seedVersion: '6' }, { seedVersion: 0 }, {}, null, { seedVersion: 'x' }].map(estDemonstration), [true, true, false, false, false, false]);
  const demo = { ...etatStocke, seedVersion: 6 };
  const i = instance({ comptes: [[A, REV_A, demo], [B, 'r1-bbbbbbbb-0000-4000-8000-000000000001']] });
  const ja = (await i.connecter(A)).access_token;
  const jb = (await i.connecter(B)).access_token;
  const ecriture = { compte_id: 'c_courant', affectation: 'courant', montant: 3333 };
  for (const [nom, args] of [['get_wealth', {}], ['get_positions', {}], ['get_sync_status', {}], ['list_editable_objects', {}],
    ['prepare_set_cash_balance', { ...ecriture, idempotency_key: 'demo-apercu-1' }],
    ['prepare_set_cash_balance', { ...ecriture, montant: 4444, apply_now: true, idempotency_key: 'demo-direct-1' }]]) {
    assert.equal((await i.outil(ja, nom, args)).avertissement_demonstration, AVERTISSEMENT_DEMONSTRATION, nom);
    const vrai = await i.outil(jb, nom, args);
    assert.equal(vrai.erreur, undefined, nom);
    assert.equal('avertissement_demonstration' in vrai, false, nom);
  }
});

test('restaurer la demonstration dans un vrai espace se dit autrement', async () => {
  const i = instance({ comptes: [[A, REV_A, { ...etatStocke, seedVersion: 6 }]] });
  const j = (await i.connecter(A)).access_token;
  /* Une sauvegarde de la demonstration, puis un espace qui n'en vient plus
     (l'utilisateur a tout efface et saisi les siennes). */
  const args = { compte_id: 'c_courant', affectation: 'courant', montant: 3333, apply_now: true, idempotency_key: 'demo-sauvegarde' };
  assert.equal((await i.outil(j, 'prepare_set_cash_balance', args)).application, 'applique');
  i.sql('UPDATE portfolios SET body = ?, revision = ? WHERE owner_id = ?', JSON.stringify(etatStocke), 'r1-aaaaaaaa-0000-4000-8000-000000000009', A.id);
  assert.equal((await i.outil(j, 'get_wealth')).avertissement_demonstration, undefined);
  const { sauvegardes } = await i.outil(j, 'list_backups');
  const vue = await i.outil(j, 'prepare_restore_backup', { backup_id: sauvegardes[0].backup_id });
  assert.equal(vue.statut, 'en_attente', JSON.stringify(vue));
  assert.equal(vue.avertissement_demonstration, AVERTISSEMENT_RETOUR_DEMONSTRATION);
  assert.equal((await i.outil(j, 'get_change_status', { change_id: vue.change_id })).avertissement_demonstration, AVERTISSEMENT_RETOUR_DEMONSTRATION);
});
