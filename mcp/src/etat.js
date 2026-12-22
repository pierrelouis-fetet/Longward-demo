/* L'etat de Longward dans KV, lu comme le lit le worker de l'app.

   Le connecteur n'a pas sa propre copie : il lit la cle que l'app lit
   (`state:default` tant que l'app n'a pas d'identite Access), avec les memes
   regles de revision que `_worker.js` (bloc "etat : le protocole commun") :
   le jeton `r1-` des metadonnees KV, a defaut la date de l'etat, a defaut une
   empreinte de son contenu. Un test rejoue les fonctions du worker et celles-ci
   sur un meme faux KV.

   L'ECRITURE PASSE PAR UNE SEULE FONCTION, `ecrireEtat`, appelee seulement
   par l'application d'un changement accorde par l'utilisateur
   (ecriture/changements.js). Elle suit le protocole du worker de l'app :
   n'ecrase que la revision lue, et tire un nouveau jeton `r1-`.

   Ce que KV garantit, et ce qu'il ne garantit pas : une lecture peut rendre
   une version que l'app a deja remplacee ailleurs, le temps que les caches
   expirent (la doc Cloudflare parle de 60 secondes ou plus, sans borne
   garantie). Chaque reponse dit donc la date d'enregistrement et la revision
   observees.

   LE RELAIS. Le connecteur tourne la ou se trouve l'assistant, souvent loin
   de l'appareil du proprietaire : le worker de l'app, la-bas, peut lire
   encore une minute l'ancienne version et laisser l'app ecrire dessus. Apres
   chaque ecriture de R sur une base B, le connecteur laisse donc trois cles
   neuves (detail dans `_worker.js`, avant `suivreRelais`) : `<cle>:vue:<B>`,
   que chaque lecture suit (ici comme dans `_worker.js`), `<cle>:suite:<B>`,
   que seule une ecriture sur la base B consulte, juste avant d'ecrire, et
   `<cle>:rev:<R>`, qui dit la base de R. KV garde aussi en cache l'absence
   d'une cle : la vue peut rester muette un moment ; la suite n'est lue qu'au
   moment d'ecrire sur B, et le connecteur la lit puis l'ecrit dans la meme
   requete, au meme lieu, ou une ecriture remplace ce que le cache gardait.
   Les trois expirent apres un jour : passe ce delai, les caches ont rattrape
   l'etat.

   EN MODE COMPTES, L'ETAT EST DANS D1. `env.ETAT_D1` (comptes.js) le lit et
   l'ecrit pour un seul compte ; la comparaison de revision et l'ecriture y
   tiennent dans une instruction, sans cache ni relais. Tout le reste (forme,
   taille, erreurs) est commun aux deux stockages. */

export const PROTO_ETAT = '2';
export const MAX_OCTETS = 2 * 1024 * 1024;
/* La limite de l'app pour un etat dans D1 (`MAX_OCTETS_D1`, `_worker.js`) :
   au-dela, l'app elle-meme ne pourrait plus l'enregistrer. */
export const MAX_OCTETS_D1 = 1900000;
export const maxOctetsEtat = env => (env.ETAT_D1 ? MAX_OCTETS_D1 : MAX_OCTETS);
/* La duree minimale du cache de lecture KV. */
const CACHE_LECTURE = 30;

const dateDeCorps = texte => { try { return JSON.parse(texte)?.meta?.savedAt || null; } catch { return null; } };
const octets = texte => new TextEncoder().encode(texte).length;

/* Un etat ne du jeu de demonstration de l'app publique : sa graine pose
   `seedVersion`, un entier positif, et un etat saisi, vide ou importe n'en a
   pas (`issuDeLaGraine`, store-01-socle.js). Ce qui a ete saisi depuis reste
   dans le meme etat : l'avertissement ne dit donc pas que tout est faux. */
export const estDemonstration = etat => Number(etat?.seedVersion) > 0;
export const AVERTISSEMENT_DEMONSTRATION = 'Cet espace vient du jeu de démonstration de Longward : ses chiffres sont fictifs, sauf ce que l’utilisateur y a saisi depuis. '
  + 'Dis-le-lui, et demande-lui avant d’écrire dans cet espace.';
/* Un changement qui ramene la demonstration dans un espace qui n'en vient
   pas : une sauvegarde d'avant, qu'on restaure. */
export const AVERTISSEMENT_RETOUR_DEMONSTRATION = 'Ce changement remettrait en place le jeu de démonstration de Longward, aux chiffres fictifs, à la place des données actuelles. '
  + 'Dis-le à l’utilisateur, et demande-lui avant de l’appliquer.';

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

export const SAUTS_RELAIS = 8;
export const DUREE_RELAIS = 24 * 3600;
export const cleVue = (cle, revision) => `${cle}:vue:${revision}`;
export const cleSuite = (cle, revision) => `${cle}:suite:${revision}`;
export const cleRev = (cle, revision) => `${cle}:rev:${revision}`;

/* Pose le relais de l'ecriture de `revision` (corps `texte`) sur `base` :
   la suite, la vue, puis `rev:` en dernier, et seulement si les deux
   premieres sont posees ; `rev:` presente veut donc dire relais complet. Ne
   leve jamais : rend vrai si les trois cles sont posees. */
export async function poserRelais(env, base, texte, revision) {
  const cle = cleEtat(env);
  const cles = [[cleSuite(cle, base), { revision }], [cleVue(cle, base), { revision }], [cleRev(cle, revision), { revision, base }]];
  for (const [c, metadata] of cles) {
    try { await env.WEALTH.put(c, texte, { expirationTtl: DUREE_RELAIS, metadata }); }
    catch { return false; }
  }
  return true;
}

/* Le relais d'une ecriture deja faite, s'il manque : `rev:` dit s'il est
   complet. Il se repose si l'etat porte cette revision. Si ce lieu ne voit
   encore que la base, le corps manque : 'incomplet', une finalisation
   suivante reessaiera. Ne leve jamais : rend 'present', 'pose', 'incomplet'
   ou 'depasse' (l'etat porte une autre revision, plus recente). */
export async function assurerRelais(env, base, revision) {
  /* D1 n'a pas de cache a rattraper : rien a relayer. */
  if (env.ETAT_D1) return 'present';
  try {
    const cle = cleEtat(env);
    const r = await env.WEALTH.getWithMetadata(cleRev(cle, revision), { type: 'text', cacheTtl: CACHE_LECTURE });
    if (typeof r?.value === 'string' && r.value && r.metadata?.base === base) return 'present';
    const lu = await lireEnPlace(env, cle);
    if (lu && lu.revision === base) return 'incomplet';
    if (!lu || lu.revision !== revision) return 'depasse';
    return (await poserRelais(env, base, lu.texte, revision)) ? 'pose' : 'incomplet';
  } catch { return 'incomplet'; }
}

/* La valeur en place et sa revision, relais suivi. Rend null si l'etat est
   absent ou vide. */
async function lireEnPlace(env, cle) {
  const { value, metadata } = await env.WEALTH.getWithMetadata(cle, { type: 'text', cacheTtl: CACHE_LECTURE });
  if (value === null || value === undefined || value === '') return null;
  let e = { texte: value, revision: await revisionDe(value, metadata) };
  for (let i = 0; i < SAUTS_RELAIS; i++) {
    const v = await env.WEALTH.getWithMetadata(cleVue(cle, e.revision), { type: 'text', cacheTtl: CACHE_LECTURE });
    if (typeof v?.value !== 'string' || !v.value || !v.metadata?.revision) break;
    e = { texte: v.value, revision: v.metadata.revision };
  }
  return e;
}

/* Lit l'etat. Rend { texte, etat, revision, octets } ou leve ErreurEtat. */
export async function lireEtat(env) {
  const cle = cleEtat(env);
  const enPlace = env.ETAT_D1 ? await env.ETAT_D1.lire() : await lireEnPlace(env, cle);
  if (!enPlace) {
    throw new ErreurEtat('absent', env.ETAT_D1
      ? `Ton espace Longward n’a pas de données en ligne : ouvre ${env.URL_APP}, connecte-toi avec la même adresse, puis réessaie.`
      : 'Aucun état Longward en ligne.');
  }
  const value = enPlace.texte;
  if (octets(value) > MAX_OCTETS) throw new ErreurEtat('volume', 'L’état en ligne dépasse la taille attendue.');
  let etat;
  try { etat = JSON.parse(value); }
  catch { throw new ErreurEtat('illisible', 'L’état en ligne est illisible.'); }
  if (!etat || typeof etat !== 'object' || Array.isArray(etat)) {
    throw new ErreurEtat('format', 'L’état en ligne n’a pas le format attendu.');
  }
  return { texte: value, etat, revision: enPlace.revision, octets: octets(value) };
}

/* Ecrit l'etat si la revision en place est encore `revisionAttendue`, comme
   `ecrireEtatKV` dans `_worker.js` : relecture, comparaison, suite de la base,
   ecriture avec un nouveau jeton de revision (tire d'avance par l'appelant
   s'il doit le noter avant d'ecrire), puis le relais. Leve
   ErreurEtat('conflit') si un autre enregistrement est passe entre-temps.
   Rend la nouvelle revision. */
export const nouvelleRevision = () => 'r1-' + crypto.randomUUID();
export async function ecrireEtat(env, texte, revisionAttendue, revision = nouvelleRevision()) {
  const cle = cleEtat(env);
  if (typeof texte !== 'string' || octets(texte) > maxOctetsEtat(env)) throw new ErreurEtat('volume', 'L’état produit dépasse la taille permise.');
  let etat;
  try { etat = JSON.parse(texte); } catch { throw new ErreurEtat('format', 'L’état produit est illisible.'); }
  if (!etat || !Array.isArray(etat.positions) || !Array.isArray(etat.monthly)) throw new ErreurEtat('format', 'L’état produit n’a pas le format attendu.');
  const revisionValide = typeof revision === 'string' && /^r1-[0-9a-f-]{36}$/.test(revision);
  if (env.ETAT_D1) {
    if (!revisionValide || typeof revisionAttendue !== 'string' || !revisionAttendue) throw new ErreurEtat('format', 'Révision invalide.');
    await env.ETAT_D1.ecrire(texte, revisionAttendue, revision, etat);
    return revision;
  }
  const actuelle = (await lireEnPlace(env, cle))?.revision ?? null;
  if (actuelle !== revisionAttendue) throw new ErreurEtat('conflit', 'Les données ont changé depuis leur lecture.');
  if (!revisionValide) throw new ErreurEtat('format', 'Révision invalide.');
  const suite = await env.WEALTH.getWithMetadata(cleSuite(cle, revisionAttendue), { type: 'text', cacheTtl: CACHE_LECTURE });
  if (typeof suite?.value === 'string' && suite.value && suite.metadata?.revision !== revision) {
    throw new ErreurEtat('conflit', 'Les données ont changé depuis leur lecture.');
  }
  await env.WEALTH.put(cle, texte, { metadata: { revision } });
  /* Le relais apres l'etat, jamais avant : une suite posee pour une ecriture
     qui n'a pas eu lieu ferait passer une version jamais enregistree pour la
     version en ligne. Un relais manque n'annule pas l'ecriture faite : la
     finalisation du changement le repose (assurerRelais). */
  await poserRelais(env, revisionAttendue, texte, revision);
  return revision;
}
