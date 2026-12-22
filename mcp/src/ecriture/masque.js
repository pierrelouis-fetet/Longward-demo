/* Ce que l'IA ne voit pas, et comment elle designe ce qu'elle ne voit pas.

   LES CHAMPS PRIVES. Les notes (comptes, etablissements, credits, ventes,
   achats, flux, mois), le numero de compte, la date de naissance, la
   reference d'un ordre, l'adresse d'un bien et la liste des personnes du
   partage ne sortent jamais vers l'IA, ni par les outils de lecture, ni par
   un apercu. Le masquage se fait ici, sur la vue de l'IA, par nom de cle et a
   toute profondeur : un objet entier ajoute, retire ou compare en bloc ne les
   laisse pas passer. La page du changement, ouverte par l'utilisateur, les
   montre en clair.

   LES PERSONNES DU PARTAGE. L'app tire leur identifiant de leur nom
   (« Marie Dupont » devient `mariedupont`) : l'identifiant seul suffirait a
   donner le nom. L'IA recoit donc un ALIAS opaque et stable,
   `pers_` + 12 chiffres hexadecimaux d'un HMAC-SHA256 de l'identifiant par la
   cle des cookies du Worker (un secret), propre au compte en mode comptes
   (deux comptes qui partagent avec la meme personne n'ont pas le meme
   alias) ; le serveur traduit l'alias a
   l'entree des operations ; il refuse tout ce qui n'est pas un alias connu
   (un identifiant brut devine a partir d'un nom compris), avec le meme
   message. Dans un apercu, une personne s'ecrit sous forme de JETON,
   ⟦personne:<alea>:<id>⟧, ou <alea> est tire pour chaque apercu et range
   dans son enregistrement : la vue de l'IA remplace ces jetons (valeurs et
   cles) par l'alias, la page du proprietaire par le nom. Un texte saisi qui
   imiterait un jeton reste du texte : sans l'alea, il ne se traduit pas. */

export const MASQUE = '(masqué : visible sur la page du propriétaire)';
/* `reglesImport` : les regles apprises de l'import, dont les CLES sont des
   libelles bancaires importes ; masquees en entier, cle et valeur. */
export const CLES_PRIVEES = new Set(['notes', 'note', 'numero', 'naissance', 'orderId', 'adresse', 'contributors', 'reglesImport']);

export const nouvelAlea = () => [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
export const jetonPersonne = (alea, id) => `⟦personne:${alea}:${id}⟧`;
const reJeton = alea => new RegExp(`⟦personne:${alea}:([^⟧]*)⟧`, 'g');
export const RE_ALIAS = /^pers_[0-9a-f]{12}$/;

const ENC = new TextEncoder();
const hex = octets => [...new Uint8Array(octets)].map(x => x.toString(16).padStart(2, '0')).join('');

/* Les alias des identifiants donnes : { versAlias, versId }. */
export async function cartePersonnes(env, ids) {
  const versAlias = new Map();
  const versId = new Map();
  const liste = [...new Set((ids || []).filter(x => typeof x === 'string' && x))];
  if (!liste.length) return { versAlias, versId };
  if (typeof env.CLE_COOKIE !== 'string' || env.CLE_COOKIE.length < 32) throw new Error('CLE_COOKIE absente');
  const cle = await crypto.subtle.importKey('raw', ENC.encode(env.CLE_COOKIE), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const portee = env.UTILISATEUR_ID ? `personne\n${env.UTILISATEUR_ID}\n` : 'personne\n';
  for (const id of liste) {
    const alias = 'pers_' + hex(await crypto.subtle.sign('HMAC', cle, ENC.encode(portee + id))).slice(0, 12);
    versAlias.set(id, alias);
    versId.set(alias, id);
  }
  return { versAlias, versId };
}

/* Les jetons d'un texte (portant `alea`), remplaces. */
export function remplacerJetons(texte, alea, f) {
  return typeof texte === 'string' && alea ? texte.replace(reJeton(alea), (_, id) => f(id)) : texte;
}

/* Une valeur telle que l'IA peut la voir : champs prives masques, jetons de
   personne (dans les textes comme dans les cles) remplaces par l'alias. */
export function pourIA(valeur, alea, versAlias) {
  const alias = id => versAlias.get(id) || 'pers_inconnue';
  if (typeof valeur === 'string') return remplacerJetons(valeur, alea, alias);
  if (Array.isArray(valeur)) return valeur.map(x => pourIA(x, alea, versAlias));
  if (valeur && typeof valeur === 'object') {
    const r = {};
    for (const [k, x] of Object.entries(valeur)) {
      r[remplacerJetons(k, alea, alias)] = CLES_PRIVEES.has(k) && x !== '' && x !== null && x !== undefined ? MASQUE : pourIA(x, alea, versAlias);
    }
    return r;
  }
  return valeur;
}

/* Les arguments d'une operation, alias traduits en identifiants : le champ
   `personne_id` et les cles de `parts`. Tout ce qui n'est pas un alias connu
   devient une reference qui n'existe pas : l'operation la refuse, avec le
   meme message pour un alias inconnu et pour un identifiant brut. */
const INCONNUE = '\u0000personne-inconnue';
export function traduireArguments(args, versId) {
  if (!args || typeof args !== 'object') return args;
  const vers = v => (typeof v === 'string' && RE_ALIAS.test(v) && versId.has(v) ? versId.get(v) : null);
  const r = { ...args };
  if (typeof r.personne_id === 'string') r.personne_id = vers(r.personne_id) ?? INCONNUE;
  if (r.parts && typeof r.parts === 'object' && !Array.isArray(r.parts)) {
    r.parts = Object.fromEntries(Object.entries(r.parts).map(([k, v], i) => [vers(k) ?? `${INCONNUE}-${i}`, v]));
  }
  return r;
}
