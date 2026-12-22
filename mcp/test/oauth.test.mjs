/* Le parcours OAuth complet, sur le Worker lui-meme, avec un faux KV
   journalise, un faux Access (OIDC, cle RSA de test) et les documents CIMD
   simules des quatre clients. Aucune donnee reelle : etat fictif, adresse
   fictive. */
import './aide/hooks.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { fauxKV } from './aide/kv.mjs';
import { etatFictif, SENTINELLE } from './donnees/etat-fictif.mjs';
import { noyauPour } from '../src/calculs.js';
import { sceller } from '../src/connexion.js';

const worker = (await import('../src/index.js')).default;

const ORIGINE = 'https://longward-mcp.exemple.workers.dev';
const EQUIPE = 'equipe-fictive.cloudflareaccess.com';
const ACCESS_ID = 'idaccessfictif12345';
const ISSUER = `https://${EQUIPE}/cdn-cgi/access/sso/oidc/${ACCESS_ID}`;
const SECRET_ACCESS = 'secret-access-fictif-0123456789';
const EMAIL = 'proprietaire@exemple.test';
const CLE_COOKIE = 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz';

const b64url = o => Buffer.from(o).toString('base64url');
const sha256 = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const aleatoire = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

/* --- le faux Access -------------------------------------------------- */

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const autreCle = await generateKeyPair('RS256');

const access = {
  attendus: new Map(),
  /* Ce que le test veut voir dans le prochain jeton d'identite. */
  reglages: {},
  async jeton(corps) {
    const code = corps.get('code');
    const a = this.attendus.get(code);
    const secretAttendu = env.ACCESS_CLIENT_SECRET || null;
    if (!a || corps.get('client_secret') !== secretAttendu || corps.get('client_id') !== ACCESS_ID
      || corps.get('redirect_uri') !== ORIGINE + '/callback' || b64url(await sha256(corps.get('code_verifier') || '')) !== a.challenge) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    this.attendus.delete(code);
    const r = { email: EMAIL, nonce: a.nonce, iss: ISSUER, aud: ACCESS_ID, cle: privateKey, exp: '5m', ...this.reglages };
    let jeton = new SignJWT({ email: r.email, nonce: r.nonce, ...(r.extra || {}) })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(r.iss).setAudience(r.aud)
      .setIssuedAt().setExpirationTime(r.exp);
    if (!r.sansSub) jeton = jeton.setSubject('sujet-fictif');
    if (r.nbf) jeton = jeton.setNotBefore(r.nbf);
    const jwt = await jeton.sign(r.cle);
    return Response.json({ id_token: jwt, access_token: 'jeton-access-fictif', token_type: 'Bearer' });
  },
};

/* --- les clients ---------------------------------------------------- */

const CLIENTS = {
  'Claude.ai': { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', retour: 'https://claude.ai/api/mcp/auth_callback',
    doc: { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' } },
  'Claude Code': { id: 'https://claude.ai/oauth/claude-code-client-metadata', retour: 'http://localhost:53682/callback',
    doc: { client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' } },
  ChatGPT: { id: 'https://chatgpt.com/oauth/client.json', retour: 'https://chatgpt.com/connector_platform_oauth_redirect',
    doc: { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], token_endpoint_auth_method: 'private_key_jwt',
      jwks_uri: 'https://chatgpt.com/oauth/jwks.json' } },
  'ChatGPT (adresse par connecteur)': { id: 'https://chatgpt.com/oauth/cb9f8e7d6c/client.json', retour: 'https://chatgpt.com/connector/oauth/cb9f8e7d6c',
    doc: { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector/oauth/cb9f8e7d6c'], token_endpoint_auth_method: 'none' } },
  Codex: { id: 'https://chatgpt.com/oauth/codex/cb0123456789/client.json', retour: 'http://127.0.0.1:41234/callback/cb0123456789',
    doc: { client_name: 'Codex', redirect_uris: ['http://127.0.0.1/callback/cb0123456789'], token_endpoint_auth_method: 'none' } },
};

const appelsSortants = [];
globalThis.fetch = async (entree, init) => {
  const req = entree instanceof Request ? entree : new Request(entree, init);
  appelsSortants.push(req.url);
  const client = Object.values(CLIENTS).find(c => c.id === req.url);
  if (req.url === 'https://claude.ai/oauth/document-en-panne') return new Response('panne ' + SENTINELLE, { status: 500 });
  if (client) {
    return Response.json({ client_id: client.id, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...client.doc },
      { headers: { 'Cache-Control': 'max-age=300' } });
  }
  if (req.url === 'https://chatgpt.com/oauth/jwks.json') return Response.json({ keys: [{ ...(await exportJWK(autreCle.publicKey)), kid: 'c1', alg: 'RS256' }] });
  if (req.url === ISSUER + '/jwks') return Response.json({ keys: [jwk] });
  if (req.url === ISSUER + '/token') return access.jeton(new URLSearchParams(await req.text()));
  return new Response('introuvable', { status: 404 });
};

/* --- le Worker sous test ------------------------------------------- */

const etatStocke = JSON.parse(JSON.stringify(noyauPour(etatFictif()).Store.state));
let kv;
let env;
function neuf() {
  kv = fauxKV({ 'state:default': { valeur: JSON.stringify(etatStocke), metadata: { revision: 'r1-fictif' } } });
  env = {
    URL_MCP: ORIGINE + '/mcp', ETAT_CLE: 'state:default', ACCESS_TEAM_DOMAIN: EQUIPE, ACCESS_CLIENT_ID: ACCESS_ID,
    ACCESS_CLIENT_SECRET: SECRET_ACCESS, EMAIL_AUTORISE: EMAIL, CLE_COOKIE, WEALTH: kv, OAUTH_KV: kv,
  };
  access.reglages = {};
}
neuf();
const appeler = req => worker.fetch(req, env, { waitUntil() {}, passThroughOnException() {}, props: {} });

class Bocal {
  constructor() { this.cookies = new Map(); }
  prendre(rep) {
    for (const c of rep.headers.getSetCookie()) {
      const [paire, ...attributs] = c.split(';');
      const i = paire.indexOf('=');
      const nom = paire.slice(0, i).trim();
      const valeur = paire.slice(i + 1).trim();
      if (attributs.some(a => /max-age=0/i.test(a.trim())) || valeur === '') this.cookies.delete(nom);
      else this.cookies.set(nom, valeur);
    }
  }
  entete() { return [...this.cookies].map(([n, v]) => `${n}=${v}`).join('; '); }
}

const formulaire = (champs, entetes = {}) => ({
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...entetes }, body: new URLSearchParams(champs).toString(),
});

function urlAutorisation(client, { verificateur, state = 'etat-client', scope = 'longward.lecture', extra = {} } = {}) {
  const u = new URL(ORIGINE + '/authorize');
  return (async () => {
    const p = { response_type: 'code', client_id: client.id, redirect_uri: client.retour, state,
      code_challenge: b64url(await sha256(verificateur)), code_challenge_method: 'S256', resource: ORIGINE + '/mcp', ...extra };
    if (scope !== null) p.scope = scope;
    u.search = new URLSearchParams(p).toString();
    return u.href;
  })();
}

/* Le debut du parcours, jusqu'a la page de consentement. */
async function jusquauConsentement(client, options = {}) {
  const bocal = options.bocal || new Bocal();
  const verificateur = aleatoire(32);
  const r1 = await appeler(new Request(await urlAutorisation(client, { verificateur, ...options })));
  assert.equal(r1.status, 302, 'autorisation');
  const vers = new URL(r1.headers.get('Location'));
  assert.equal(vers.origin + vers.pathname, ISSUER + '/authorization');
  bocal.prendre(r1);
  const code = 'code-' + aleatoire(8);
  access.attendus.set(code, { nonce: vers.searchParams.get('nonce'), challenge: vers.searchParams.get('code_challenge') });
  const r2 = await appeler(new Request(`${ORIGINE}/callback?code=${code}&state=${encodeURIComponent(vers.searchParams.get('state'))}${options.retourEnPlus || ''}`, { headers: { Cookie: bocal.entete(), ...(options.langue ? { 'Accept-Language': options.langue } : {}) } }));
  bocal.prendre(r2);
  return { r2, bocal, verificateur, html: await r2.text() };
}

async function connecter(client, options = {}) {
  const { r2, bocal, verificateur, html } = await jusquauConsentement(client, options);
  assert.equal(r2.status, 200, 'page de consentement');
  const handle = /name="handle" value="([^"]+)"/.exec(html)[1];
  /* Les en-tetes qu'un navigateur envoie avec le formulaire, sous la
     politique `same-origin` de la page. */
  const navigateur = { Origin: ORIGINE, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', Referer: ORIGINE + '/callback', ...(options.entetesConsentement || {}) };
  const r3 = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle, decision: 'autoriser', ...(options.champsEnPlus || {}) }, { ...navigateur, Cookie: bocal.entete() })));
  assert.equal(r3.status, 302, 'consentement');
  const retour = new URL(r3.headers.get('Location'));
  assert.equal(retour.origin + retour.pathname, new URL(client.retour).origin + new URL(client.retour).pathname);
  assert.equal(retour.searchParams.get('state'), options.state || 'etat-client');
  assert.equal(retour.searchParams.get('iss'), ORIGINE, 'RFC 9207');
  const r4 = await appeler(new Request(ORIGINE + '/token', formulaire({
    grant_type: 'authorization_code', code: retour.searchParams.get('code'), client_id: client.id, redirect_uri: client.retour, code_verifier: verificateur,
  })));
  const jetons = await r4.json();
  assert.equal(r4.status, 200, 'jeton : ' + JSON.stringify(jetons));
  return { ...jetons, html };
}

async function rpc(jeton, method, params = {}, id = 1) {
  const rep = await appeler(new Request(ORIGINE + '/mcp', {
    method: 'POST',
    headers: { Host: new URL(ORIGINE).host, Authorization: 'Bearer ' + jeton, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  }));
  const texte = await rep.text();
  if (!rep.ok) return { statut: rep.status, texte, entetes: rep.headers };
  const json = (rep.headers.get('Content-Type') || '').includes('text/event-stream')
    ? JSON.parse(texte.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).pop())
    : JSON.parse(texte);
  return { statut: rep.status, json };
}

const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
const ecrituresHorsOAuth = () => kv.ecritures().filter(o => !/^(grant|token|transaction):/.test(o.cle));

/* --- les tests ------------------------------------------------------ */

test('les metadonnees annoncent exactement ce qui est accepte', async () => {
  neuf();
  const m = await (await appeler(new Request(ORIGINE + '/.well-known/oauth-authorization-server'))).json();
  assert.equal(m.issuer, ORIGINE);
  assert.equal(m.authorization_endpoint, ORIGINE + '/authorize');
  assert.equal(m.token_endpoint, ORIGINE + '/token');
  assert.equal(m.registration_endpoint, undefined);
  assert.deepEqual(m.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(m.token_endpoint_auth_signing_alg_values_supported, undefined);
  assert.deepEqual(m.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(m.grant_types_supported, ['authorization_code', 'refresh_token']);
  assert.equal(m.client_id_metadata_document_supported, true);
  assert.deepEqual(m.scopes_supported, ['longward.lecture', 'longward.ecriture']);
  const r = await (await appeler(new Request(ORIGINE + '/.well-known/oauth-protected-resource/mcp'))).json();
  assert.equal(r.resource, ORIGINE + '/mcp');
  assert.deepEqual(r.authorization_servers, [ORIGINE]);
  assert.equal(kv.ecritures().length, 0);
});

for (const [nom, client] of Object.entries(CLIENTS)) {
  test(`parcours complet : ${nom}`, async () => {
    neuf();
    const jetons = await connecter(client);
    assert.equal(jetons.scope, 'longward.lecture');
    assert.ok(jetons.refresh_token);
    const init = await rpc(jetons.access_token, 'initialize', INIT);
    assert.equal(init.statut, 200, init.texte);
    const liste = await rpc(jetons.access_token, 'tools/list', {}, 2);
    const noms = liste.json.result.tools.map(t => t.name);
    assert.equal(noms.length, 15);
    for (const t of liste.json.result.tools) {
      assert.equal(t.annotations.readOnlyHint, true, t.name);
      assert.equal(t.annotations.destructiveHint, false, t.name);
      assert.ok(t.outputSchema, t.name);
    }
    const appel = await rpc(jetons.access_token, 'tools/call', { name: 'get_wealth', arguments: {} }, 3);
    assert.equal(appel.json.result.isError, undefined, JSON.stringify(appel.json));
    assert.equal(appel.json.result.structuredContent.net, 104150);
    assert.equal(appel.json.result.structuredContent.revision, 'r1-fictif');
    assert.deepEqual(ecrituresHorsOAuth(), []);
    assert.ok(!kv.journal.some(o => (o.op === 'put' || o.op === 'delete') && o.cle.startsWith('state:')));
  });
}

test('rafraichissement puis revocation', async () => {
  neuf();
  const client = CLIENTS['Claude Code'];
  const j = await connecter(client);
  const r = await appeler(new Request(ORIGINE + '/token', formulaire({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: client.id })));
  const j2 = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j2));
  assert.equal(j2.scope, 'longward.lecture');
  assert.equal((await rpc(j2.access_token, 'tools/call', { name: 'get_accounts', arguments: {} })).statut, 200);
  const rv = await appeler(new Request(ORIGINE + '/token', formulaire({ token: j2.access_token, client_id: client.id })));
  assert.equal(rv.status, 200);
  assert.equal((await rpc(j2.access_token, 'tools/list')).statut, 401);
});

test('sans jeton, /mcp repond 401 et dit ou trouver l autorisation', async () => {
  neuf();
  const r = await appeler(new Request(ORIGINE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  assert.equal(r.status, 401);
  assert.match(r.headers.get('WWW-Authenticate') || '', /resource_metadata="https:\/\/longward-mcp\.exemple\.workers\.dev\/\.well-known\/oauth-protected-resource\/mcp"/);
});

test('aucune ecriture KV sans authentification, sur toutes les routes publiques', async () => {
  neuf();
  const claude = CLIENTS['Claude.ai'];
  const verificateur = aleatoire(32);
  const urlOk = await urlAutorisation(claude, { verificateur });
  const sans = u => { const x = new URL(u); return x; };
  const requetes = [
    ['autorisation valide', new Request(urlOk), 302],
    ['client inconnu', new Request(urlOk.replace(encodeURIComponent(claude.id), encodeURIComponent('https://pirate.example/client.json'))), 400],
    ['client sur claude.ai hors /oauth', new Request(urlOk.replace(encodeURIComponent(claude.id), encodeURIComponent('https://claude.ai/autre/doc'))), 400],
    ['client sur claude.ai a deux segments', new Request(urlOk.replace(encodeURIComponent(claude.id), encodeURIComponent('https://claude.ai/oauth/a/b'))), 400],
    ['retour d OpenAI pour un client Claude', new Request((() => { const x = sans(urlOk); x.searchParams.set('redirect_uri', 'https://chatgpt.com/connector_platform_oauth_redirect'); return x.href; })()), 400],
    ['retour en boucle locale sur un autre chemin', new Request((() => { const x = sans(urlOk); x.searchParams.set('redirect_uri', 'http://localhost:5000/autre'); return x.href; })()), 400],
    ['document CIMD en panne', new Request(urlOk.replace(encodeURIComponent(claude.id), encodeURIComponent('https://claude.ai/oauth/document-en-panne'))), 400],
    ['client_id double', new Request(urlOk + '&client_id=' + encodeURIComponent(claude.id)), 400],
    ['redirect_uri double', new Request(urlOk + '&redirect_uri=x'), 400],
    ['sans PKCE', new Request((() => { const x = sans(urlOk); x.searchParams.delete('code_challenge'); return x.href; })()), 400],
    ['PKCE plain', new Request((() => { const x = sans(urlOk); x.searchParams.set('code_challenge_method', 'plain'); return x.href; })()), 400],
    ['response_type token', new Request((() => { const x = sans(urlOk); x.searchParams.set('response_type', 'token'); return x.href; })()), 400],
    ['redirect_uri etrangere', new Request((() => { const x = sans(urlOk); x.searchParams.set('redirect_uri', 'https://pirate.example/cb'); return x.href; })()), 400],
    ['POST /authorize', new Request(urlOk, { method: 'POST' }), 405],
    ['jeton : assertion signee', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'a:b:c', client_id: CLIENTS.ChatGPT.id, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: 'e.e.e', code_verifier: verificateur, redirect_uri: CLIENTS.ChatGPT.retour })), 401],
    ['jeton : en-tete Basic', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'a:b:c', code_verifier: verificateur }, { Authorization: 'Basic ' + btoa('x:y') })), 401],
    ['jeton : secret', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'a:b:c', client_id: claude.id, client_secret: 's', code_verifier: verificateur })), 401],
    ['jeton : client inconnu', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'a:b:c', client_id: 'https://pirate.example/c.json', code_verifier: verificateur })), 401],
    ['jeton : code faux', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'proprietaire:abc:def', client_id: claude.id, redirect_uri: claude.retour, code_verifier: verificateur })), 400],
    ['jeton : sans verificateur', new Request(ORIGINE + '/token', formulaire({ grant_type: 'authorization_code', code: 'proprietaire:abc:def', client_id: claude.id, redirect_uri: claude.retour })), 400],
    ['jeton : rafraichissement faux', new Request(ORIGINE + '/token', formulaire({ grant_type: 'refresh_token', refresh_token: 'proprietaire:abc:def', client_id: claude.id })), 400],
    ['jeton : revocation d un jeton inconnu', new Request(ORIGINE + '/token', formulaire({ token: 'proprietaire:abc:def', client_id: claude.id })), 200],
    ['jeton : client_credentials', new Request(ORIGINE + '/token', formulaire({ grant_type: 'client_credentials', client_id: claude.id })), 400],
    ['jeton : JSON', new Request(ORIGINE + '/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), 400],
    ['jeton : corps trop gros', new Request(ORIGINE + '/token', formulaire({ grant_type: 'refresh_token', refresh_token: 'x'.repeat(20000), client_id: claude.id })), 413],
    ['jeton : GET', new Request(ORIGINE + '/token'), 405],
    ['retour sans cookie', new Request(ORIGINE + '/callback?code=x&state=' + 'a'.repeat(12) + '.' + 'b'.repeat(43)), 400],
    ['retour sans state', new Request(ORIGINE + '/callback?code=x'), 400],
    ['consentement sans transaction', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { Origin: ORIGINE })), 400],
    ['consentement sans origine', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' })), 403],
    ['consentement d une autre origine', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { Origin: 'https://pirate.example' })), 403],
    ['consentement Origin null sans Sec-Fetch-Site', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { Origin: 'null' })), 403],
    ['consentement Origin null, meme site', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })), 400],
    ['consentement bonne Origin mais site tiers', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { Origin: ORIGINE, 'Sec-Fetch-Site': 'cross-site' })), 403],
    ['consentement sans Origin, meme site', new Request(ORIGINE + '/consentement', formulaire({ handle: 'abc', decision: 'autoriser' }, { 'Sec-Fetch-Site': 'same-origin' })), 400],
    ['mcp sans jeton', new Request(ORIGINE + '/mcp', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }), 401],
    ['mcp GET sans jeton', new Request(ORIGINE + '/mcp'), 401],
    ['mcp jeton faux', new Request(ORIGINE + '/mcp', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer proprietaire:abc:def' } }), 401],
    ['mcp corps trop gros', new Request(ORIGINE + '/mcp', { method: 'POST', body: 'x'.repeat(70000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' } }), 413],
    ['enregistrement GET', new Request(ORIGINE + '/register'), 404],
    ['enregistrement POST', new Request(ORIGINE + '/register', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }), 404],
    ['metadonnees AS', new Request(ORIGINE + '/.well-known/oauth-authorization-server'), 200],
    ['metadonnees ressource', new Request(ORIGINE + '/.well-known/oauth-protected-resource'), 200],
    ['metadonnees AS en HEAD', new Request(ORIGINE + '/.well-known/oauth-authorization-server', { method: 'HEAD' }), 200],
    ['metadonnees ressource en HEAD', new Request(ORIGINE + '/.well-known/oauth-protected-resource', { method: 'HEAD' }), 200],
    ['autre hote', new Request('https://autre.exemple.workers.dev/mcp'), 404],
    ['accueil', new Request(ORIGINE + '/'), 200],
    ['chemin inconnu', new Request(ORIGINE + '/state:default'), 404],
  ];
  const ecarts = [];
  for (const [nom, req, attendu] of requetes) {
    const r = await appeler(req);
    if (r.status !== attendu) ecarts.push(`${nom} : ${r.status} au lieu de ${attendu} ${(await r.text()).slice(0, 120)}`);
  }
  assert.deepEqual(ecarts, []);
  assert.deepEqual(kv.ecritures(), []);
  assert.ok(!appelsSortants.some(u => u.includes('pirate.example')), 'aucun document de client inconnu n est telecharge');
});

test('la page d aide ne renvoie pas au guide, que l app de cette instance ne sert pas forcement', async () => {
  neuf();
  const html = await (await appeler(new Request(ORIGINE + '/'))).text();
  assert.match(html, /claude\.ai\/customize\/connectors/);
  assert.doesNotMatch(html, /brancher-une-ia|connect-an-ai/);
});

test('une autre identite Access est refusee, sans aucune ecriture', async () => {
  neuf();
  access.reglages = { email: 'quelqu-un@exemple.test' };
  const { r2, html } = await jusquauConsentement(CLIENTS['Claude.ai']);
  assert.equal(r2.status, 403);
  assert.match(html, /n’a pas accès/);
  assert.deepEqual(kv.ecritures(), []);
});

test('jeton d identite : nonce, emetteur, audience, cle, dates, azp, sujet ou adresse non verifiee, refuses', async () => {
  const maintenant = Math.floor(Date.now() / 1000);
  const cas = {
    'mauvais nonce': { nonce: 'autre' }, 'nonce non textuel': { nonce: 12345 }, 'nonce vide': { nonce: '' },
    emetteur: { iss: 'https://pirate.example' }, audience: { aud: 'autre-client' }, cle: { cle: autreCle.privateKey },
    expire: { exp: maintenant - 120 }, 'pas encore valable': { nbf: maintenant + 300 },
    'azp different': { extra: { azp: 'autre-client' } }, 'audiences multiples sans azp': { aud: [ACCESS_ID, 'autre-client'] },
    'sans sujet': { sansSub: true }, 'adresse non verifiee': { extra: { email_verified: false } },
  };
  for (const [nom, reglages] of Object.entries(cas)) {
    neuf();
    access.reglages = reglages;
    const { r2 } = await jusquauConsentement(CLIENTS.ChatGPT);
    assert.equal(r2.status, 403, nom);
    assert.deepEqual(kv.ecritures(), [], nom);
  }
  neuf();
  access.reglages = { aud: [ACCESS_ID, 'autre-client'], extra: { azp: ACCESS_ID, email_verified: true } };
  assert.equal((await jusquauConsentement(CLIENTS.ChatGPT)).r2.status, 200, 'audiences multiples avec le bon azp');
});

test('retour d Access : un parametre iss qui n est pas l emetteur attendu est refuse', async () => {
  neuf();
  const faux = await jusquauConsentement(CLIENTS['Claude.ai'], { retourEnPlus: '&iss=' + encodeURIComponent('https://pirate.example') });
  assert.equal(faux.r2.status, 403);
  neuf();
  const bon = await jusquauConsentement(CLIENTS['Claude.ai'], { retourEnPlus: '&iss=' + encodeURIComponent(ISSUER) });
  assert.equal(bon.r2.status, 200);
});

test('cookie de parcours : falsifie, expire ou d un autre parcours, refuse', async () => {
  neuf();
  const client = CLIENTS['Claude.ai'];
  const verificateur = aleatoire(32);
  const r1 = await appeler(new Request(await urlAutorisation(client, { verificateur })));
  const state = new URL(r1.headers.get('Location')).searchParams.get('state');
  const [nom, valeur] = r1.headers.getSetCookie()[0].split(';')[0].split('=');
  const essais = [
    `${nom}=${valeur.slice(0, -4)}AAAA`,
    `${nom}=${await sceller(CLE_COOKIE, nom, { v: 1, q: '', s: state, n: 'n', p: 'p', e: Math.floor(Date.now() / 1000) - 1 })}`,
    `${nom}=${await sceller(CLE_COOKIE, nom, { v: 1, q: '', s: state.slice(0, 13) + 'x'.repeat(43), n: 'n', p: 'p', e: Math.floor(Date.now() / 1000) + 100 })}`,
    `${nom}=${await sceller('une-autre-cle-de-cookie-0123456789abcdefghijk', nom, { v: 1, q: '', s: state, n: 'n', p: 'p', e: Math.floor(Date.now() / 1000) + 100 })}`,
    `${nom}=${valeur}; ${nom}=${valeur}`,
  ];
  for (const cookie of essais) {
    const r = await appeler(new Request(`${ORIGINE}/callback?code=x&state=${encodeURIComponent(state)}`, { headers: { Cookie: cookie } }));
    assert.equal(r.status, 400, cookie.slice(0, 40));
  }
  const cookie = r1.headers.getSetCookie()[0];
  assert.match(cookie, /^__Host-lw-oidc-[A-Za-z0-9_-]{12}=/);
  assert.match(cookie, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  assert.ok(!/Domain=/i.test(cookie));
  assert.deepEqual(kv.ecritures(), []);
});

test('deux connexions ouvertes en meme temps aboutissent toutes les deux', async () => {
  neuf();
  const bocal = new Bocal();
  /* Les deux autorisations partent avant le moindre retour d'Access : les
     deux cookies OIDC coexistent dans le navigateur. */
  const ouvrir = async (client, state) => {
    const verificateur = aleatoire(32);
    const r1 = await appeler(new Request(await urlAutorisation(client, { verificateur, state })));
    assert.equal(r1.status, 302, 'autorisation ' + state);
    bocal.prendre(r1);
    const vers = new URL(r1.headers.get('Location'));
    const code = 'code-' + aleatoire(8);
    access.attendus.set(code, { nonce: vers.searchParams.get('nonce'), challenge: vers.searchParams.get('code_challenge') });
    return { code, etatAccess: vers.searchParams.get('state'), state };
  };
  const a = await ouvrir(CLIENTS['Claude.ai'], 'etat-a');
  const b = await ouvrir(CLIENTS.ChatGPT, 'etat-b');
  assert.equal([...bocal.cookies.keys()].filter(n => n.startsWith('__Host-lw-oidc-')).length, 2, 'deux cookies OIDC');
  /* Retours d'Access dans l'ordre inverse des ouvertures. */
  for (const x of [b, a]) {
    const r2 = await appeler(new Request(`${ORIGINE}/callback?code=${x.code}&state=${encodeURIComponent(x.etatAccess)}`, { headers: { Cookie: bocal.entete() } }));
    assert.equal(r2.status, 200, 'consentement ' + x.state);
    bocal.prendre(r2);
    x.handle = /name="handle" value="([^"]+)"/.exec(await r2.text())[1];
  }
  /* Puis les consentements, encore dans l'autre ordre. */
  for (const x of [a, b]) {
    const r = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle: x.handle, decision: 'autoriser' },
      { Origin: ORIGINE, 'Sec-Fetch-Site': 'same-origin', Cookie: bocal.entete() })));
    assert.equal(r.status, 302, 'retour ' + x.state);
    assert.equal(new URL(r.headers.get('Location')).searchParams.get('state'), x.state);
  }
});

test('refus du consentement : retour au client avec access_denied, aucune autorisation creee', async () => {
  neuf();
  const { bocal, html } = await jusquauConsentement(CLIENTS.Codex);
  const handle = /name="handle" value="([^"]+)"/.exec(html)[1];
  const r = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle, decision: 'refuser' }, { Origin: ORIGINE, Cookie: bocal.entete() })));
  assert.equal(r.status, 302);
  assert.equal(new URL(r.headers.get('Location')).searchParams.get('error'), 'access_denied');
  assert.ok(!kv.ecritures().some(o => o.op === 'put' && o.cle.startsWith('grant:')));
});

test('consentement : une seule fois, et seulement depuis le navigateur qui s est authentifie', async () => {
  neuf();
  const { bocal, html } = await jusquauConsentement(CLIENTS['Claude.ai']);
  const handle = /name="handle" value="([^"]+)"/.exec(html)[1];
  const autreNavigateur = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle, decision: 'autoriser' }, { Origin: ORIGINE })));
  assert.equal(autreNavigateur.status, 400);
  const double = await appeler(new Request(ORIGINE + '/consentement', { ...formulaire({}, { Origin: ORIGINE, Cookie: bocal.entete() }), body: `handle=${handle}&handle=${handle}&decision=autoriser` }));
  assert.equal(double.status, 400);
  const ok = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle, decision: 'autoriser' }, { Origin: ORIGINE, Cookie: bocal.entete() })));
  assert.equal(ok.status, 302);
  const rejeu = await appeler(new Request(ORIGINE + '/consentement', formulaire({ handle, decision: 'autoriser' }, { Origin: ORIGINE, Cookie: bocal.entete() })));
  assert.equal(rejeu.status, 400);
});

test('portees : rien demande, offline_access, une portee inconnue a cote de la lecture ou glissee dans le formulaire donnent la lecture seule', async () => {
  for (const options of [{ scope: null }, { scope: 'offline_access' }, { scope: 'longward.lecture offline_access' },
    { scope: 'longward.lecture longward.ecriture' }, { champsEnPlus: { scope: 'longward.ecriture' } }]) {
    neuf();
    const j = await connecter(CLIENTS['Claude Code'], options);
    assert.equal(j.scope, 'longward.lecture', JSON.stringify(options));
  }
});

test('portees : une liste explicite sans aucune portee du connecteur rend invalid_scope au client', async () => {
  for (const scope of ['openid email', 'longward.admin']) {
    neuf();
    const client = CLIENTS['Claude.ai'];
    const url = await urlAutorisation(client, { verificateur: aleatoire(32), scope });
    const r = await appeler(new Request(url));
    assert.equal(r.status, 302, scope);
    const retour = new URL(r.headers.get('Location'));
    assert.equal(retour.origin + retour.pathname, client.retour);
    assert.equal(retour.searchParams.get('error'), 'invalid_scope');
    assert.equal(retour.searchParams.get('iss'), new URL(url).origin, 'RFC 9207 : iss aussi sur une erreur');
    assert.equal(retour.searchParams.get('state'), 'etat-client');
    assert.equal(r.headers.getSetCookie().length, 0);
    assert.deepEqual(kv.ecritures(), []);
  }
});

test('rafraichissement : un jeton de rafraichissement revoque ne sert plus', async () => {
  neuf();
  const client = CLIENTS.Codex;
  const j = await connecter(client);
  const rv = await appeler(new Request(ORIGINE + '/token', formulaire({ token: j.refresh_token, token_type_hint: 'refresh_token', client_id: client.id })));
  assert.equal(rv.status, 200);
  const r = await appeler(new Request(ORIGINE + '/token', formulaire({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: client.id })));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'invalid_grant');
});

test('un outil d ecriture inexistant est refuse, sans aucune ecriture', async () => {
  neuf();
  const j = await connecter(CLIENTS['Claude.ai']);
  for (const name of ['set_budget', 'update_position', 'execute_sql']) {
    const r = await rpc(j.access_token, 'tools/call', { name, arguments: { montant: 1 } });
    const refuse = r.statut !== 200 || r.json.error || r.json.result?.isError;
    assert.ok(refuse, name + ' : ' + JSON.stringify(r.json || r.texte).slice(0, 200));
  }
  assert.deepEqual(ecrituresHorsOAuth(), []);
});

test('metadonnees : OPTIONS et methodes interdites ne font pas d erreur interne', async () => {
  neuf();
  for (const chemin of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    for (const method of ['OPTIONS', 'POST', 'DELETE']) {
      const r = await appeler(new Request(ORIGINE + chemin, { method }));
      assert.ok(r.status < 500, `${method} ${chemin} : ${r.status}`);
    }
  }
});

test('la page de consentement nomme le client, previent, et se protege', async () => {
  neuf();
  const { r2, html } = await jusquauConsentement(CLIENTS.ChatGPT);
  assert.match(html, /ChatGPT \(chatgpt\.com\)/);
  assert.match(html, /Lire seulement/);
  assert.match(html, /refuse/);
  const csp = r2.headers.get('Content-Security-Policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /form-action 'self' https:\/\/chatgpt\.com/);
  assert.equal(r2.headers.get('Cache-Control'), 'no-store');
  assert.equal(r2.headers.get('Referrer-Policy'), 'same-origin');
  /* Ce qui engage se lit sans rien deplier, dans les deux langues, et nomme
     le compte que l'accord ouvre. */
  for (const [langue, mots] of [
    ['fr', ['ChatGPT veut accéder à ton Longward', `Compte Longward : ${EMAIL}`, 'Si tu n’as rien demandé, refuse', 'supprime et restaure', '30 jours', 'tu reviens sur chatgpt.com']],
    ['en', ['ChatGPT wants to access your Longward', `Longward account: ${EMAIL}`, 'If you did not ask for anything, refuse', 'deletes and restores', '30 days', 'you go back to chatgpt.com']],
  ]) {
    const c = await jusquauConsentement(CLIENTS.ChatGPT, { langue });
    assert.ok(c.html.includes(`lang="${langue}"`), langue);
    const visible = c.html.replace(/<details>[\s\S]*?<\/details>/g, '');
    for (const m of mots) assert.ok(visible.includes(m), `${langue} : ${m}`);
  }
  /* Chaque client par son nom, et la vraie destination du retour. */
  for (const [cle, nom, retour] of [['Claude.ai', 'Claude', 'claude.ai.'], ['ChatGPT (adresse par connecteur)', 'ChatGPT', 'chatgpt.com.'],
    ['Claude Code', 'Claude Code', 'localhost (une application sur cet ordinateur).'], ['Codex', 'Codex', '127.0.0.1 (une application sur cet ordinateur).']]) {
    const c = await jusquauConsentement(CLIENTS[cle]);
    assert.ok(c.html.includes(`<h1>${nom} veut accéder à ton Longward</h1>`), cle);
    assert.ok(c.html.includes(`tu reviens sur ${retour}`), `${cle} : ${/tu reviens sur [^<]*/.exec(c.html)?.[0]}`);
  }
});

test('le journal ne contient ni montant, ni adresse, ni jeton, ni texte libre', async () => {
  neuf();
  const lignes = [];
  const log = console.log;
  const warn = console.warn;
  console.log = (...a) => lignes.push(a.join(' '));
  console.warn = (...a) => lignes.push('WARN ' + a.join(' '));
  let jetons;
  try {
    jetons = await connecter(CLIENTS['Claude.ai']);
    for (const nom of ['get_wealth', 'get_monthly_notes', 'get_positions']) await rpc(jetons.access_token, 'tools/call', { name: nom, arguments: {} });
    await rpc(jetons.access_token, 'tools/call', { name: 'get_budget', arguments: { annee: 'xx' } });
    await rpc(jetons.access_token, 'tools/call', { name: 'get_budget', arguments: { annee: SENTINELLE } });
    await rpc(jetons.access_token, 'tools/call', { name: SENTINELLE, arguments: {} });
    access.reglages = { email: 'intrus@exemple.test' };
    await jusquauConsentement(CLIENTS['Claude.ai']);
  } finally { console.log = log; console.warn = warn; }
  assert.ok(lignes.length > 0);
  const interdits = [EMAIL, 'intrus@exemple.test', jetons.access_token, jetons.refresh_token, '104150', '144150', 'Janvier calme', SENTINELLE, 'state:default', CLE_COOKIE, SECRET_ACCESS];
  for (const l of lignes) {
    for (const x of interdits) assert.ok(!l.includes(x), `journal : ${l.slice(0, 100)}`);
    if (!l.startsWith('WARN')) assert.doesNotThrow(() => JSON.parse(l), l);
  }
});

test('configuration incomplete : les pages le disent, rien ne s ouvre', async () => {
  neuf();
  delete env.CLE_COOKIE;
  const r = await appeler(new Request(await urlAutorisation(CLIENTS['Claude.ai'], { verificateur: aleatoire(32) })));
  assert.equal(r.status, 503);
  assert.deepEqual(kv.ecritures(), []);
});

test('sans secret Access (PKCE public) : le parcours aboutit, aucun secret n est envoye', async () => {
  neuf();
  delete env.ACCESS_CLIENT_SECRET;
  const j = await connecter(CLIENTS['Claude.ai']);
  assert.equal(j.scope, 'longward.lecture');
  neuf();
  env.ACCESS_CLIENT_SECRET = 'court';
  const r = await appeler(new Request(await urlAutorisation(CLIENTS['Claude.ai'], { verificateur: aleatoire(32) })));
  assert.equal(r.status, 503, 'un secret present mais implausible est une erreur de configuration');
});

test('un echec de document CIMD se journalise par sa nature, sans l adresse du client ni le message', async () => {
  neuf();
  const lignes = [];
  const log = console.log;
  console.log = (...a) => lignes.push(a.join(' '));
  try {
    const u = await urlAutorisation({ id: 'https://claude.ai/oauth/document-en-panne', retour: 'https://claude.ai/api/mcp/auth_callback' }, { verificateur: aleatoire(32) });
    assert.equal((await appeler(new Request(u))).status, 400);
  } finally { console.log = log; }
  assert.ok(lignes.some(l => JSON.parse(l).nature === 'cimd_echec'), lignes.join('\n'));
  for (const l of lignes) {
    assert.ok(!l.includes('document-en-panne') && !l.includes(SENTINELLE) && !l.includes('panne'), l);
  }
});


/* --- l'ecriture, de bout en bout -------------------------------------- */

/* Une session du proprietaire sur les pages de validation : /connexion,
   faux Access, retour. */
async function sessionProprietaire(retour, bocal = new Bocal()) {
  const r1 = await appeler(new Request(`${ORIGINE}/connexion?retour=${encodeURIComponent(retour)}`, { headers: { Cookie: bocal.entete() } }));
  assert.equal(r1.status, 302);
  const vers = new URL(r1.headers.get('Location'));
  assert.equal(vers.origin + vers.pathname, ISSUER + '/authorization');
  bocal.prendre(r1);
  const code = 'code-' + aleatoire(8);
  access.attendus.set(code, { nonce: vers.searchParams.get('nonce'), challenge: vers.searchParams.get('code_challenge') });
  const r2 = await appeler(new Request(`${ORIGINE}/callback?code=${code}&state=${encodeURIComponent(vers.searchParams.get('state'))}`, { headers: { Cookie: bocal.entete() } }));
  assert.equal(r2.status, 302, await r2.clone().text());
  assert.equal(r2.headers.get('Location'), ORIGINE + retour);
  bocal.prendre(r2);
  assert.ok(bocal.cookies.has('__Host-lw-session'));
  return bocal;
}
const navigateur = bocal => ({ Origin: ORIGINE, 'Sec-Fetch-Site': 'same-origin', Cookie: bocal.entete() });
const etatKV = () => JSON.parse(kv.donnees.get('state:default').valeur);

test('écriture : consentement « lecture et écriture », l’IA applique elle-même, l’utilisateur consulte', async () => {
  neuf();
  const lecture = await connecter(CLIENTS['Claude.ai']);
  assert.equal(lecture.scope, 'longward.lecture');
  const outilsLecture = (await rpc(lecture.access_token, 'tools/list')).json.result.tools.map(o => o.name);
  assert.equal(outilsLecture.some(n => n.startsWith('prepare_') || n === 'apply_change'), false, 'un jeton de lecture n’a aucun outil d’écriture');
  const refus = await rpc(lecture.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 1, apply_now: true, idempotency_key: 'cle-oauth-1' } });
  assert.ok(refus.json.error || refus.json.result?.isError, 'appel refusé sans la portée d’écriture');
  const refus2 = await rpc(lecture.access_token, 'tools/call', { name: 'apply_change', arguments: { change_id: 'ch_000000000000000000000000' } });
  assert.ok(refus2.json.error || refus2.json.result?.isError);

  const j = await connecter(CLIENTS['Claude.ai'], { champsEnPlus: { decision: 'autoriser_ecriture' } });
  assert.deepEqual(j.scope.split(' ').sort(), ['longward.ecriture', 'longward.lecture']);
  assert.match(j.html, /autoriser_ecriture/);
  /* Le consentement dit ce que l'écriture fait vraiment : l'IA applique
     elle-même, sans validation ; sauvegarde et annulation ; ni virement ni
     ordre ; suspension et révocation. Aucune page de validation promise. */
  for (const m of [/directement, sans te redemander confirmation/, /Une sauvegarde est prise avant chaque modification/, /Aucun virement, aucun ordre de bourse/, /Suspension et révocation/]) assert.match(j.html, m);
  assert.doesNotMatch(j.html, /valid|approuv/i);
  const { texteDe } = await import('../src/textes.js');
  const anglais = texteDe('en', 'consentement_portee_ecriture');
  assert.match(anglais, /directly, without asking you to confirm again/);
  assert.doesNotMatch(anglais, /valid|approv/i);
  const outils = (await rpc(j.access_token, 'tools/list')).json.result.tools;
  const prep = outils.find(o => o.name === 'prepare_set_cash_balance');
  assert.ok(prep && outils.some(o => o.name === 'get_wealth') && outils.some(o => o.name === 'apply_change'));
  assert.equal(prep.annotations.readOnlyHint, false);
  assert.ok(prep.inputSchema.properties.apply_now);

  /* Un aperçu, puis apply_change. */
  const avant = kv.donnees.get('state:default').valeur;
  const r = await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 3333, idempotency_key: 'bout-en-bout-01' } });
  const vue = r.json.result.structuredContent;
  assert.equal(vue.statut, 'en_attente', JSON.stringify(r.json));
  assert.equal(kv.donnees.get('state:default').valeur, avant, 'l’aperçu n’a rien modifié');
  const app = (await rpc(j.access_token, 'tools/call', { name: 'apply_change', arguments: { change_id: vue.change_id } })).json.result.structuredContent;
  assert.equal(app.application, 'applique', JSON.stringify(app));
  assert.equal(etatKV().comptes.find(c => c.id === 'c_courant').cash.find(p => p.affectation === 'courant').montant, 3333);
  /* Rejouer n'applique pas deux fois. */
  const encore = (await rpc(j.access_token, 'tools/call', { name: 'apply_change', arguments: { change_id: vue.change_id } })).json.result.structuredContent;
  assert.equal(encore.application, 'deja_applique');
  /* Une autre IA connectée n'applique pas ce qu'elle n'a pas préparé. */
  const autre = await connecter(CLIENTS.ChatGPT, { champsEnPlus: { decision: 'autoriser_ecriture' } });
  const v2 = (await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 4444 } })).json.result.structuredContent;
  const vol = await rpc(autre.access_token, 'tools/call', { name: 'apply_change', arguments: { change_id: v2.change_id } });
  assert.equal(vol.json.result.isError, true);
  /* apply_now : en une fois. */
  const direct = (await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 3500, apply_now: true, idempotency_key: 'cle-oauth-2' } })).json.result.structuredContent;
  assert.equal(direct.application, 'applique');
  const comptes = (await rpc(j.access_token, 'tools/call', { name: 'get_accounts', arguments: {} })).json.result.structuredContent;
  assert.equal(comptes.comptes.find(c => c.id === 'c_courant').valeur, 3500);

  /* La page du propriétaire : session exigée, consultation sans formulaire. */
  const chemin = new URL(direct.lien_proprietaire).pathname;
  const sans = await appeler(new Request(direct.lien_proprietaire));
  assert.equal(sans.status, 302);
  assert.match(sans.headers.get('Location'), /\/connexion\?retour=/);
  const bocal = await sessionProprietaire(chemin);
  const pageV = await appeler(new Request(direct.lien_proprietaire, { headers: { Cookie: bocal.entete() } }));
  assert.equal(pageV.status, 200);
  const html = await pageV.text();
  assert.match(html, /3500/);
  assert.doesNotMatch(html, /<form/);
  assert.match(pageV.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
  assert.equal((await appeler(new Request(direct.lien_proprietaire, formulaire({ action: 'appliquer' }, navigateur(bocal))))).status, 405);
  /* L'ancienne adresse de validation n'existe plus. */
  assert.notEqual((await appeler(new Request(`${ORIGINE}/valider/${direct.change_id}`, { headers: { Cookie: bocal.entete() } }))).status, 200);
});

test('écriture : suspension et révocation depuis /autorisations, jetons liés à l’action et à sa version', async () => {
  neuf();
  const j = await connecter(CLIENTS['Claude.ai'], { champsEnPlus: { decision: 'autoriser_ecriture' } });
  const b2 = await sessionProprietaire('/autorisations');
  const pa = await (await appeler(new Request(ORIGINE + '/autorisations', { headers: { Cookie: b2.entete() } }))).text();
  assert.match(pa, /lecture et écriture|read and write/);
  const champs = (html, action) => {
    const f = html.split('<form').find(x => x.includes(`name="action" value="${action}"`));
    return Object.fromEntries([...f.matchAll(/name="([^"]+)" value="([^"]+)"/g)].map(m => [m[1], m[2]]));
  };
  /* Un formulaire venu d'ailleurs est refusé. */
  const s1 = champs(pa, 'suspendre');
  assert.equal((await appeler(new Request(ORIGINE + '/autorisations', formulaire(s1, { ...navigateur(b2), Origin: 'https://attaquant.exemple', 'Sec-Fetch-Site': 'cross-site' })))).status, 403);
  /* Le jeton de suspension ne vaut pas pour une révocation. */
  const grant = champs(pa, 'revoquer').grant;
  assert.equal((await appeler(new Request(ORIGINE + '/autorisations', formulaire({ jeton: s1.jeton, action: 'revoquer', grant }, navigateur(b2))))).status, 400);
  const ps = await appeler(new Request(ORIGINE + '/autorisations', formulaire(s1, navigateur(b2))));
  assert.equal(ps.status, 200);
  const suspendu = await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 1, apply_now: true, idempotency_key: 'cle-oauth-3' } });
  assert.equal(suspendu.json.result.isError, true);
  assert.match(suspendu.json.result.content[0].text, /suspendu/);
  /* Rejouer le même formulaire de suspension ne vaut plus : la version a changé. */
  assert.equal((await appeler(new Request(ORIGINE + '/autorisations', formulaire(s1, navigateur(b2))))).status, 400);
  const pr = await ps.text();
  const r1 = champs(pr, 'reprendre');
  assert.equal((await appeler(new Request(ORIGINE + '/autorisations', formulaire(r1, navigateur(b2))))).status, 200);
  const ok = await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 2, apply_now: true, idempotency_key: 'cle-oauth-4' } });
  assert.equal(ok.json.result.structuredContent.application, 'applique');
  /* Le journal pointe vers la page du changement. */
  const pj = await (await appeler(new Request(ORIGINE + '/autorisations', { headers: { Cookie: b2.entete() } }))).text();
  assert.match(pj, /href="\/changement\/ch_[0-9a-f]{24}"/);
  const rv = champs(pj, 'revoquer');
  await appeler(new Request(ORIGINE + '/autorisations', formulaire(rv, navigateur(b2))));
  const apres = await rpc(j.access_token, 'tools/list');
  assert.equal(apres.statut, 401, 'un accès révoqué n’a plus de jeton valable');
});

test('écriture : le cookie de session part en SameSite=Lax, pour suivre le lien donné par l’IA et le retour d’Access', async () => {
  neuf();
  const b = new Bocal();
  const r1 = await appeler(new Request(`${ORIGINE}/connexion?retour=%2Fautorisations`));
  b.prendre(r1);
  const vers = new URL(r1.headers.get('Location'));
  const code = 'code-' + aleatoire(8);
  access.attendus.set(code, { nonce: vers.searchParams.get('nonce'), challenge: vers.searchParams.get('code_challenge') });
  const r2 = await appeler(new Request(`${ORIGINE}/callback?code=${code}&state=${encodeURIComponent(vers.searchParams.get('state'))}`, { headers: { Cookie: b.entete() } }));
  const session = r2.headers.getSetCookie().find(c => c.startsWith('__Host-lw-session='));
  assert.match(session, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200$/);
});

test('get_sync_status dit ce que la connexion permet : fermé, ouvert, suspendu', async () => {
  neuf();
  const lecture = await connecter(CLIENTS['Claude.ai']);
  const ecriture = await connecter(CLIENTS.Codex, { champsEnPlus: { decision: 'autoriser_ecriture' } });
  const dit = async j => (await rpc(j.access_token, 'tools/call', { name: 'get_sync_status', arguments: {} })).json.result.structuredContent.ecritures;
  assert.match(await dit(lecture), /^Fermées/);
  assert.match(await dit(ecriture), /^Ouvertes/);
  kv.donnees.set('mcp:ecriture:suspendue', { valeur: '1:x', metadata: null });
  assert.match(await dit(ecriture), /^Suspendues/);
  assert.match(await dit(lecture), /^Fermées/);
});

/* L'instance d'un seul proprietaire ne change pas quand le connecteur
   apprend a en servir plusieurs : memes cles, memes autorisations, et
   aucune base consultee meme si une liaison existait. */
test('mode historique : les cles ecrites et l autorisation sont figees', async () => {
  neuf();
  const interdite = new Proxy({}, { get(_, nom) { throw new Error('base consultee : ' + String(nom)); } });
  env.DB = interdite;
  const j = await connecter(CLIENTS['Claude.ai'], { champsEnPlus: { decision: 'autoriser_ecriture' } });
  const { json } = await rpc(j.access_token, 'tools/call', { name: 'prepare_set_cash_balance', arguments: { compte_id: 'c_courant', affectation: 'courant', montant: 3333, apply_now: true, idempotency_key: 'historique-01' } });
  assert.equal(json.result.structuredContent.application, 'applique');
  await appeler(new Request(ORIGINE + '/autorisations', { headers: { Cookie: (await sessionProprietaire('/autorisations')).entete() } }));
  await worker.scheduled?.({ cron: '17 * * * *' }, env, { waitUntil() {} });
  const forme = o => o.cle.replace(/r1-[0-9a-f-]{36}/g, 'r1-R').replace(/ch_[0-9a-f]{24}/g, 'ch_C').replace(/(tentative:ch_C):[0-9a-f]{12}$/, '$1:A').replace(/\d{4}-\d{2}-\d{2}/g, 'JOUR').replace(/\d{13}/g, 'INSTANT')
    .replace(/^(transaction):.*/, '$1:T').replace(/^(grant|token):([^:]+):.*/, '$1:$2:X').replace(/^(mcp:idem):.*/, '$1:I');
  assert.deepEqual([...new Set(kv.ecritures().map(o => `${o.op} ${forme(o)}`))].sort(), [
    'delete transaction:T',
    'put grant:proprietaire:X',
    'put mcp:applique:ch_C',
    'put mcp:changement:ch_C',
    'put mcp:idem:I',
    'put mcp:journal:INSTANT:ch_C',
    'put mcp:lignee-reserve:ch_C',
    'put mcp:lignee:ch_C',
    'put mcp:quota:JOUR',
    'put mcp:tentative:ch_C:A',
    'put state:default',
    'put state:default:backup:mcp:INSTANT:ch_C',
    'put state:default:rev:r1-R',
    'put state:default:suite:r1-fictif',
    'put state:default:vue:r1-fictif',
    'put token:proprietaire:X',
    'put transaction:T',
  ]);
});
