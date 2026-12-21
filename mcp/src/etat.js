/* L'etat de Longward dans KV, lu comme le lit le worker de l'app.

   Le connecteur n'a pas sa propre copie : il lit la cle que l'app lit
   (`state:default` tant que l'app n'a pas d'identite Access), avec les memes
   regles de revision que `_worker.js` (bloc "etat : le protocole commun") :
   le jeton `r1-` des metadonnees KV, a defaut la date de l'etat, a defaut une
   empreinte de son contenu. Un test rejoue les fonctions du worker et celles-ci
   sur un meme faux KV.

   CETTE VERSION NE FAIT QUE LIRE. Aucune fonction d'ecriture de l'etat n'est
   livree : les ecritures viendront avec leur propre conception (confirmation
   dans le navigateur du proprietaire) et son accord sur les limites de KV.

   Ce que KV garantit, et ce qu'il ne garantit pas : une lecture peut rendre
   une version que l'app a deja remplacee ailleurs, le temps que les caches
   expirent (la doc Cloudflare parle de 60 secondes ou plus, sans borne
   garantie). Chaque reponse dit donc la date d'enregistrement et la revision
   observees. */

export const PROTO_ETAT = '2';
export const MAX_OCTETS = 2 * 1024 * 1024;
/* La duree minimale du cache de lecture KV. */
const CACHE_LECTURE = 30;

const dateDeCorps = texte => { try { return JSON.parse(texte)?.meta?.savedAt || null; } catch { return null; } };
const octets = texte => new TextEncoder().encode(texte).length;

export class ErreurEtat extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* La cle d'etat est une configuration obligatoire et fermee : sans elle, ou
   si elle ne designe pas un etat, rien ne se lit. Un repli silencieux sur
   `state:default` lirait le mauvais etat le jour ou l'app changerait de
   cle (identite Access). */
export function cleEtat(env) {
  const cle = env && typeof env.ETAT_CLE === 'string' ? env.ETAT_CLE : '';
  if (!/^state:[^:\s]+$/.test(cle)) {
    throw new ErreurEtat('configuration', 'Le connecteur n’est pas configuré (clé d’état absente ou invalide).');
  }
  return cle;
}

/* Une valeur ecrite avant le protocole n'a pas de jeton : sa revision est sa
   date, et, sans date, les 16 premiers octets du SHA-256 de son texte. */
export async function empreinteAncienne(texte) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte)));
  return 'kv-' + [...b].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function revisionDe(texte, metadata) {
  return metadata?.revision || dateDeCorps(texte) || await empreinteAncienne(texte);
}

/* Lit l'etat. Rend { texte, etat, revision, octets } ou leve ErreurEtat. */
export async function lireEtat(env) {
  const cle = cleEtat(env);
  const { value, metadata } = await env.WEALTH.getWithMetadata(cle, { type: 'text', cacheTtl: CACHE_LECTURE });
  if (value === null || value === undefined || value === '') {
    throw new ErreurEtat('absent', 'Aucun état Longward en ligne.');
  }
  if (octets(value) > MAX_OCTETS) throw new ErreurEtat('volume', 'L’état en ligne dépasse la taille attendue.');
  let etat;
  try { etat = JSON.parse(value); }
  catch { throw new ErreurEtat('illisible', 'L’état en ligne est illisible.'); }
  if (!etat || typeof etat !== 'object' || Array.isArray(etat)) {
    throw new ErreurEtat('format', 'L’état en ligne n’a pas le format attendu.');
  }
  return { texte: value, etat, revision: await revisionDe(value, metadata), octets: octets(value) };
}
