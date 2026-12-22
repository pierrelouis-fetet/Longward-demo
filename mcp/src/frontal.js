/* Le frontal : ce qui est refuse AVANT que la bibliotheque OAuth ne voie la
   requete.

   La bibliotheque sait authentifier beaucoup de clients de beaucoup de
   facons ; le connecteur n'en veut que quatre, et d'une seule facon :
   - clients : les documents de metadonnees (CIMD) publies par Claude
     (claude.ai, Claude Code) et par OpenAI (ChatGPT, Codex), et eux seuls ;
   - authentification au jeton : `none` (client public, PKCE), jamais de
     secret ni d'assertion signee. Une assertion verifiee ecrirait dans KV
     (anti-rejeu `client-assertion-jti:`) avant toute autorisation du
     proprietaire ;
   - autorisation : `response_type=code` avec PKCE S256, toujours.
   Chaque parametre de securite doit etre present une seule fois : un
   parametre double est une requete ambigue, refusee.

   Le frontal reecrit aussi les metadonnees du serveur d'autorisation pour
   qu'elles annoncent exactement ce qui est accepte. */

const MAX_FORMULAIRE = 16 * 1024;
export const MAX_CORPS_MCP = 64 * 1024;

/* Les identites des clients : l'hote exact, la forme du chemin des
   documents publies par chaque editeur, et les adresses de retour admises.

   Documente :
   - Claude Code : https://claude.ai/oauth/claude-code-client-metadata, retour
     en boucle locale (http://localhost:PORT/callback ou 127.0.0.1) ;
   - claude.ai (web, bureau, mobile) : retour
     https://claude.ai/api/mcp/auth_callback ; l'adresse de son document CIMD
     n'est PAS publiee (la documentation dit seulement que Claude se presente
     avec son propre document) : un seul segment sous /oauth/, en minuscules ;
   - ChatGPT : https://chatgpt.com/oauth/client.json (forme stable) ou
     /oauth/{callback_id}/client.json, retour
     https://chatgpt.com/connector_platform_oauth_redirect ou
     https://chatgpt.com/connector/oauth/{callback_id} ;
   - Codex : /oauth/codex/{id}/client.json, retour en boucle locale.
   L'adresse de retour est controlee ici en plus de la bibliotheque (qui la
   compare au document) : meme un document inattendu sur ces hotes ne peut
   renvoyer le code qu'a l'editeur ou a la machine de l'utilisateur. */
const BOUCLE_LOCALE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/callback(?:\/[A-Za-z0-9_-]{1,100})?$/;
const CLIENTS = [
  { editeur: 'claude', hote: 'claude.ai', chemin: /^\/oauth\/[a-z0-9][a-z0-9-]{0,63}$/,
    retours: [/^https:\/\/claude\.ai\/api\/mcp\/auth_callback$/, BOUCLE_LOCALE] },
  { editeur: 'openai', hote: 'chatgpt.com', chemin: /^\/oauth\/(?:codex\/)?(?:[A-Za-z0-9_-]{1,100}\/)?client\.json$/,
    retours: [/^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/, /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,100}$/, BOUCLE_LOCALE] },
];

function clientDe(id) {
  if (typeof id !== 'string' || id.length > 300) return null;
  let u;
  try { u = new URL(id); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return null;
  if (u.href !== id) return null;
  return CLIENTS.find(c => c.hote === u.hostname && c.chemin.test(u.pathname)) || null;
}
export const clientAutorise = id => clientDe(id) !== null;
/* Le nom d'un client accepte, pour les pages : deduit de l'adresse de son
   document et d'elle seule, jamais d'un texte recu. Les formes propres a
   Claude Code et a Codex sont documentees ; toute autre adresse admise ne
   prouve que son editeur, et porte le nom de son application principale. */
export function nomClient(id) {
  const c = clientDe(id);
  if (!c) return null;
  const chemin = new URL(id).pathname;
  if (c.editeur === 'claude') return chemin === '/oauth/claude-code-client-metadata' ? 'Claude Code' : 'Claude';
  return chemin.startsWith('/oauth/codex/') ? 'Codex' : 'ChatGPT';
}
export function retourAutorise(id, retour) {
  const c = clientDe(id);
  return !!c && typeof retour === 'string' && retour.length <= 300 && c.retours.some(r => r.test(retour));
}

const PARAMETRES_AUTORISATION = ['client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource', 'response_type'];
const PARAMETRES_JETON = ['grant_type', 'code', 'redirect_uri', 'client_id', 'code_verifier', 'refresh_token', 'scope', 'resource', 'token', 'token_type_hint'];
const INTERDITS_JETON = ['client_secret', 'client_assertion', 'client_assertion_type'];

const json = (statut, corps, entetes = {}) => new Response(JSON.stringify(corps), {
  status: statut,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...entetes },
});
const erreurOAuth = (statut, code, description) => json(statut, { error: code, error_description: description });

const doublon = (params, noms) => noms.find(n => params.getAll(n).length > 1);

/* Lit un corps en s'arretant au-dela de `max` octets, quel que soit
   l'en-tete Content-Length. Rend null si le corps depasse. */
export async function lireCorpsBorne(request, max) {
  if (!request.body) return new Uint8Array(0);
  const annonce = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(annonce) && annonce > max) return null;
  const lecteur = request.body.getReader();
  const morceaux = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await lecteur.cancel().catch(() => {}); return null; }
    morceaux.push(value);
  }
  const corps = new Uint8Array(total);
  let i = 0;
  for (const m of morceaux) { corps.set(m, i); i += m.byteLength; }
  return corps;
}

/* Le controle d'une demande d'autorisation (GET /authorize). Rend une
   reponse de refus, ou null. Les refus ne redirigent jamais : tant que le
   client n'est pas reconnu, son adresse de retour ne l'est pas non plus. */
export function controlerAutorisation(url) {
  const p = url.searchParams;
  const d = doublon(p, PARAMETRES_AUTORISATION);
  if (d) return { motif: 'parametre_double' };
  if (!clientAutorise(p.get('client_id') || '')) return { motif: 'client_refuse' };
  if (!retourAutorise(p.get('client_id'), p.get('redirect_uri'))) return { motif: 'retour_refuse' };
  if (p.get('response_type') !== 'code') return { motif: 'type_reponse' };
  if (!p.get('code_challenge') || p.get('code_challenge_method') !== 'S256') return { motif: 'pkce_absent' };
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(p.get('code_challenge'))) return { motif: 'pkce_invalide' };
  return null;
}

/* Le controle de /token (code, rafraichissement, revocation). Rend
   { reponse } pour refuser, ou { requete } a transmettre (le corps lu une
   fois et rendu a l'identique). */
export async function controlerJeton(request) {
  if (request.method !== 'POST') return { reponse: erreurOAuth(405, 'invalid_request', 'POST only') };
  if (request.headers.has('Authorization')) {
    return { reponse: erreurOAuth(401, 'invalid_client', 'Client authentication by header is not accepted'), motif: 'auth_entete' };
  }
  const type = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return { reponse: erreurOAuth(400, 'invalid_request', 'Form body expected'), motif: 'type_corps' };
  const corps = await lireCorpsBorne(request, MAX_FORMULAIRE);
  if (corps === null) return { reponse: erreurOAuth(413, 'invalid_request', 'Body too large'), motif: 'corps_trop_grand' };
  const p = new URLSearchParams(new TextDecoder().decode(corps));
  if (doublon(p, [...PARAMETRES_JETON, ...INTERDITS_JETON])) return { reponse: erreurOAuth(400, 'invalid_request', 'Duplicated parameter'), motif: 'parametre_double' };
  if (INTERDITS_JETON.some(n => p.has(n))) {
    return { reponse: erreurOAuth(401, 'invalid_client', 'Only public clients (none) are accepted'), motif: 'auth_client' };
  }
  if (!clientAutorise(p.get('client_id') || '')) return { reponse: erreurOAuth(401, 'invalid_client', 'Client not allowed'), motif: 'client_refuse' };
  const grant = p.get('grant_type');
  const revocation = !grant && p.has('token');
  if (!revocation && grant !== 'authorization_code' && grant !== 'refresh_token') {
    return { reponse: erreurOAuth(400, 'unsupported_grant_type', 'Grant type not supported'), motif: 'grant' };
  }
  if (grant === 'authorization_code' && !p.get('code_verifier')) {
    return { reponse: erreurOAuth(400, 'invalid_request', 'code_verifier is required'), motif: 'pkce_absent' };
  }
  return { requete: new Request(request, { body: corps }) };
}

/* L'adresse du connecteur ouverte dans un navigateur : une personne, pas un
   client MCP. Tout doit le dire a la fois (une navigation de document qui
   attend du HTML), et rien ne doit evoquer un client : ni jeton, ni flux
   d'evenements, ni en-tete MCP. Le moindre doute garde le 401 et son
   `WWW-Authenticate`, dont les clients ont besoin pour s'authentifier. */
export function navigationHumaine(request) {
  const e = request.headers;
  /* Les types demandes, hors ceux que le client refuse (`q=0`). */
  const types = (e.get('Accept') || '').toLowerCase().split(',').map(x => x.split(';').map(y => y.trim()));
  const demande = type => types.some(([nom, ...p]) => nom === type && !p.some(y => /^q=0(\.0*)?$/.test(y)));
  return request.method === 'GET' && e.get('Sec-Fetch-Mode') === 'navigate' && e.get('Sec-Fetch-Dest') === 'document'
    && demande('text/html') && !types.some(([nom]) => nom === 'text/event-stream')
    && !e.has('Authorization') && ![...e.keys()].some(k => k.toLowerCase().startsWith('mcp-'));
}

/* Le controle d'une requete MCP : corps borne, lu une seule fois. */
export async function controlerMcp(request) {
  if (request.method === 'GET' || request.method === 'DELETE' || request.method === 'OPTIONS' || request.method === 'HEAD') {
    return { requete: request };
  }
  const corps = await lireCorpsBorne(request, MAX_CORPS_MCP);
  if (corps === null) return { reponse: json(413, { jsonrpc: '2.0', error: { code: -32600, message: 'Request too large' }, id: null }), motif: 'corps_trop_grand' };
  return { requete: new Request(request, { body: corps }) };
}

/* Les metadonnees du serveur d'autorisation, reecrites pour annoncer ce que
   le frontal accepte, et rien d'autre. */
export async function reecrireMetadonnees(reponse, methode) {
  /* Seul un GET rend un document JSON a reecrire ; HEAD, OPTIONS et les
     refus passent tels quels. */
  if (methode !== 'GET' || !reponse.ok || !(reponse.headers.get('Content-Type') || '').includes('json')) return reponse;
  let m;
  try { m = await reponse.json(); } catch { return new Response('Internal error', { status: 500, headers: { 'Cache-Control': 'no-store' } }); }
  delete m.registration_endpoint;
  delete m.token_endpoint_auth_signing_alg_values_supported;
  delete m.authorization_grant_profiles_supported;
  m.token_endpoint_auth_methods_supported = ['none'];
  m.revocation_endpoint_auth_methods_supported = ['none'];
  m.grant_types_supported = ['authorization_code', 'refresh_token'];
  m.response_types_supported = ['code'];
  m.code_challenge_methods_supported = ['S256'];
  return json(200, m, { 'Cache-Control': 'public, max-age=300' });
}
