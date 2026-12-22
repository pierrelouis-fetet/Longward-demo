/* Le banc du mode comptes : le Worker lui-meme, un faux KV, un faux D1, un
   faux Supabase et les documents CIMD de deux clients. Tout est fictif. */
import './hooks.mjs';
import assert from 'node:assert/strict';
import { fauxKV } from './kv.mjs';
import { fauxD1 } from './d1.mjs';
import { etatFictif } from '../donnees/etat-fictif.mjs';
import { noyauPour } from '../../src/calculs.js';

const worker = (await import('../../src/index.js')).default;

export const ORIGINE = 'https://longward-beta-mcp.exemple.workers.dev';
export const URL_APP = 'https://app.exemple.test/';
export const SUPABASE = 'https://projet-fictif.supabase.co';
export const A = { id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', email: 'alice@exemple.test', code: '111111' };
export const B = { id: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb', email: 'bob@exemple.test', code: '222222' };
export const REV_A = 'r1-aaaaaaaa-0000-4000-8000-000000000001';
export const REV_B = 'r1-bbbbbbbb-0000-4000-8000-000000000001';

const b64url = o => Buffer.from(o).toString('base64url');
export const sha256 = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
export const aleatoire = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

export const CLAUDE = { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', retour: 'https://claude.ai/api/mcp/auth_callback',
  doc: { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' } };
export const CHATGPT = { id: 'https://chatgpt.com/oauth/client.json', retour: 'https://chatgpt.com/connector_platform_oauth_redirect',
  doc: { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'none' } };

/* --- le faux Supabase ------------------------------------------------- */

/* `annuaire` : les comptes qui existent chez Supabase. `reponse` : une panne
   ou une reponse forcee pour le prochain appel d'un chemin. */
export const supabase = { annuaire: new Map(), appels: [], reponse: {}, turnstile: null };
function repondreSupabase(chemin, corps, entetes) {
  supabase.appels.push({ chemin, corps, entetes });
  const forcee = supabase.reponse[chemin.split('?')[0]];
  if (forcee instanceof Error) throw forcee;
  if (forcee instanceof Response) return forcee;
  if (forcee) return Response.json(forcee.corps || {}, { status: forcee.statut || 200 });
  const compte = supabase.annuaire.get(corps.email);
  if (chemin === '/auth/v1/otp') return compte ? Response.json({}) : Response.json({ msg: 'Signups not allowed for otp' }, { status: 422 });
  if (chemin === '/auth/v1/verify') {
    return compte && corps.token === compte.code
      ? Response.json({ access_token: 'jeton-supabase-fictif', user: { id: compte.id, email: compte.email, email_confirmed_at: '2026-01-01T00:00:00Z' } })
      : Response.json({ msg: 'Token has expired or is invalid' }, { status: 403 });
  }
  if (chemin.startsWith('/auth/v1/logout')) return new Response(null, { status: 204 });
  return new Response('introuvable', { status: 404 });
}
globalThis.fetch = async (entree, init) => {
  const req = entree instanceof Request ? entree : new Request(entree, init);
  const client = [CLAUDE, CHATGPT].find(c => c.id === req.url);
  if (client) {
    return Response.json({ client_id: client.id, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...client.doc },
      { headers: { 'Cache-Control': 'max-age=300' } });
  }
  const u = new URL(req.url);
  if (u.origin === SUPABASE) return repondreSupabase(u.pathname + u.search, JSON.parse(await req.text() || '{}'), req.headers);
  if (u.hostname === 'challenges.cloudflare.com') {
    if (supabase.turnstile === null) throw new Error('injoignable');
    return Response.json({ success: supabase.turnstile });
  }
  return new Response('introuvable', { status: 404 });
};

/* --- le Worker sous test --------------------------------------------------- */

export const etatStocke = JSON.parse(JSON.stringify(noyauPour(etatFictif()).Store.state));

export const reglages = () => ({
  UTILISATEURS: 'comptes', URL_MCP: ORIGINE + '/mcp', URL_APP, SUPABASE_URL: SUPABASE,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fictive0123456789', CLE_COOKIE: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz',
});

export class Bocal {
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

export const NAVIGATEUR = { Origin: ORIGINE, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '192.0.2.1' };
export const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
export const champ = (html, nom) => new RegExp(`name="${nom}" value="([^"]*)"`).exec(html)?.[1];

/* Une instance neuve. `patrimoine: false` : le compte existe, sans etat. */
export function instance({ enPlus = {}, comptes = [[A, REV_A], [B, REV_B]] } = {}) {
  const kv = fauxKV();
  const d1 = fauxD1();
  supabase.annuaire = new Map([[A.email, A], [B.email, B]]);
  supabase.appels = [];
  supabase.reponse = {};
  supabase.turnstile = null;
  for (const [c, revision, etat = etatStocke] of comptes) d1.compte(c.id, c.email, revision ? JSON.stringify(etat) : null, revision || undefined);
  const env = { ...reglages(), WEALTH: kv, OAUTH_KV: kv, DB: d1, ...enPlus };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  const attentes = [];
  const i = {
    kv, d1, env, attentes,
    appeler: (chemin, init = {}) => worker.fetch(chemin instanceof Request ? chemin : new Request(new URL(chemin, ORIGINE), init), env,
      { waitUntil: p => attentes.push(p), passThroughOnException() {}, props: {} }),
    planifier: () => worker.scheduled({ cron: '17 * * * *' }, env, { waitUntil() {} }),
    poster: (chemin, champs, bocal, entetes = {}) => i.appeler(chemin, {
      method: 'POST', headers: { ...NAVIGATEUR, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: bocal.entete(), ...entetes },
      body: new URLSearchParams(champs).toString(),
    }),
    async page(chemin, bocal) {
      const r = await i.appeler(chemin, { headers: { Cookie: bocal.entete() } });
      bocal.prendre(r);
      return { r, html: await r.text() };
    },
    /* L'adresse puis le code, depuis la page qui vient de s'ouvrir. */
    async identifier(html, qui, bocal, { code = qui.code, enPlus: plus = {} } = {}) {
      const r1 = await i.poster('/connexion/adresse', { parcours: champ(html, 'parcours'), adresse: qui.email, ...plus }, bocal);
      bocal.prendre(r1);
      const h1 = await r1.text();
      if (r1.status !== 200) return { r: r1, html: h1 };
      const r2 = await i.poster('/connexion/code', { parcours: champ(h1, 'parcours'), code }, bocal);
      bocal.prendre(r2);
      return { r: r2, html: await r2.text() };
    },
    async urlAutorisation(client, verificateur, scope = 'longward.lecture longward.ecriture') {
      const u = new URL(ORIGINE + '/authorize');
      u.search = new URLSearchParams({ response_type: 'code', client_id: client.id, redirect_uri: client.retour, state: 'etat-client', scope,
        code_challenge: b64url(await sha256(verificateur)), code_challenge_method: 'S256', resource: ORIGINE + '/mcp' }).toString();
      return u.pathname + u.search;
    },
    /* Jusqu'a la page de consentement. */
    async jusquauConsentement(qui, { client = CLAUDE, bocal = new Bocal() } = {}) {
      const verificateur = aleatoire(32);
      const p = await i.page(await i.urlAutorisation(client, verificateur), bocal);
      assert.equal(p.r.status, 200, 'page de l adresse');
      const c = await i.identifier(p.html, qui, bocal);
      return { ...c, bocal, verificateur, client, handle: champ(c.html, 'handle'), preuve: champ(c.html, 'preuve') };
    },
    async echanger(c, r) {
      const code = new URL(r.headers.get('Location')).searchParams.get('code');
      return i.appeler('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
        grant_type: 'authorization_code', code, client_id: c.client.id, redirect_uri: c.client.retour, code_verifier: c.verificateur }).toString() });
    },
    /* Le parcours entier d'une IA. Rend ses jetons. */
    async connecter(qui, { client = CLAUDE, decision = 'autoriser_ecriture' } = {}) {
      const c = await i.jusquauConsentement(qui, { client });
      assert.equal(c.r.status, 200, 'consentement : ' + c.html);
      const r = await i.poster('/consentement', { handle: c.handle, preuve: c.preuve, decision }, c.bocal);
      assert.equal(r.status, 302, 'accord');
      const t = await i.echanger(c, r);
      const jetons = await t.json();
      assert.equal(t.status, 200, JSON.stringify(jetons));
      return { ...jetons, client };
    },
    rafraichir: j => i.appeler('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: j.refresh_token, client_id: j.client.id }).toString() }),
    /* Une session des pages (/autorisations, /changement). */
    async session(qui, retour = '/autorisations') {
      const bocal = new Bocal();
      const p = await i.page('/connexion?retour=' + encodeURIComponent(retour), bocal);
      const { r } = await i.identifier(p.html, qui, bocal);
      assert.equal(r.status, 303, 'session');
      return bocal;
    },
    async rpc(jeton, method, params = {}) {
      const r = await i.appeler('/mcp', { method: 'POST',
        headers: { Host: new URL(ORIGINE).host, Authorization: 'Bearer ' + jeton, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const texte = await r.text();
      if (!r.ok) return { statut: r.status, texte, entetes: r.headers };
      const json = (r.headers.get('Content-Type') || '').includes('text/event-stream')
        ? JSON.parse(texte.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).pop()) : JSON.parse(texte);
      return { statut: r.status, json, texte };
    },
    /* Un outil : sa sortie structuree, ou { erreur } avec son texte. */
    async outil(jeton, name, args = {}) {
      const r = await i.rpc(jeton, 'tools/call', { name, arguments: args });
      assert.equal(r.statut, 200, r.texte);
      return r.json.result.isError ? { erreur: r.json.result.content[0].text } : r.json.result.structuredContent;
    },
    cles: prefixe => [...kv.donnees.keys()].filter(k => k.startsWith(prefixe)),
    sql: (requete, ...p) => d1.db.prepare(requete).run(...p),
    lire: (requete, ...p) => d1.db.prepare(requete).all(...p).map(x => ({ ...x })),
  };
  return i;
}
