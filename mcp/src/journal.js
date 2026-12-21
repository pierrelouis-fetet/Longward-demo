/* Le journal du connecteur : une ligne JSON par evenement, sans aucune
   donnee financiere ni identifiante.

   Jamais un montant, un nom de compte, un argument d'outil, une adresse, un
   jeton, un code OAuth, une URL avec parametres ni le texte d'une exception.
   Les noms d'evenements et de champs sont des constantes du code. Les valeurs
   aussi, sauf celles qui viennent d'une exception ou d'une bibliotheque :
   celles-la passent par `parmi()`, une liste fermee, et tout le reste devient
   `autre`. */

const CATEGORIE = /^[a-z][a-z0-9_.]{0,47}$/;
export const categorie = x => (typeof x === 'string' && CATEGORIE.test(x) ? x : 'autre');
export const parmi = (x, liste) => (typeof x === 'string' && liste.includes(x) ? x : 'autre');

/* Les codes d'erreur OAuth (RFC 6749, 6750, 7009, 8707) que la bibliotheque
   peut rendre. */
export const CODES_OAUTH = ['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'access_denied', 'unsupported_response_type', 'server_error',
  'temporarily_unavailable', 'invalid_token', 'insufficient_scope', 'invalid_target', 'invalid_client_metadata',
  'invalid_redirect_uri', 'unsupported_token_type'];
/* Les noms d'exceptions, mis en minuscules. */
export const NOMS_ERREURS = ['error', 'typeerror', 'rangeerror', 'syntaxerror', 'referenceerror', 'aborterror',
  'timeouterror', 'zoderror', 'mcperror', 'erreuretat', 'erreurgarde'];

export function journaliser(evenement, champs = {}) {
  const ligne = { evenement: categorie(evenement) };
  for (const [k, v] of Object.entries(champs)) {
    if (!CATEGORIE.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) ligne[k] = Math.round(v);
    else if (typeof v === 'boolean') ligne[k] = v;
    else ligne[k] = categorie(v);
  }
  console.log(JSON.stringify(ligne));
}

/* Les bibliotheques ecrivent leurs avertissements en texte libre, avec
   l'identifiant du client ou le message d'une exception. Le connecteur ne
   s'en sert pas lui-meme : `console.warn` et `console.error` sont remplaces
   par une ligne du journal qui ne garde que la nature de l'avertissement. */
const AVERTISSEMENTS = [
  ['CIMD fetch failed', 'cimd_echec'],
  ['CIMD origin unavailable', 'cimd_copie'],
  ['CIMD (Client ID Metadata Document) is disabled', 'cimd_desactive'],
  ['Failed to renew client registration', 'client_renouvellement_echec'],
  ['Failed to revoke grant', 'revocation_echec'],
  ['OAuth error response', 'oauth_erreur'],
];
export function natureAvertissement(premier) {
  const t = typeof premier === 'string' ? premier : '';
  const trouve = AVERTISSEMENTS.find(([debut]) => t.startsWith(debut));
  return trouve ? trouve[1] : 'autre';
}
export function museler(console_) {
  console_.warn = premier => journaliser('avertissement', { nature: natureAvertissement(premier) });
  console_.error = premier => journaliser('erreur_bibliotheque', { nature: natureAvertissement(premier) });
}
