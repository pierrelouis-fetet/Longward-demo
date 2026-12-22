/* Le Worker du connecteur MCP de Longward.

   Ordre de passage d'une requete :
   1. l'hote doit etre l'hote canonique (URL_MCP) ;
   2. le frontal refuse ce que le connecteur n'accepte pas (clients,
      methodes d'authentification, parametres doubles, corps trop gros) ;
   3. la bibliotheque OAuth verifie les jetons et sert /authorize, /token et
      les metadonnees ; elle appelle connexion.js pour les pages et
      serveur.js pour /mcp.

   Le meme namespace KV que l'app est lie deux fois : `WEALTH` (l'etat et
   les changements du connecteur) et `OAUTH_KV` (les autorisations OAuth).
   Chacun passe par un garde qui refuse ce qui sort de son role, route par
   route : sur /mcp, les outils de lecture lisent l'etat et les apercus ;
   seuls les outils d'ecriture, sous la portee d'ecriture, recoivent le garde
   qui ecrit l'etat, ses sauvegardes et le journal (serveur.js) ; les pages
   du proprietaire (/changement, /autorisations) completent un changement en
   place et gerent la suspension ; la bibliotheque OAuth n'ecrit que ses
   propres cles.

   En mode comptes (UTILISATEURS = "comptes", comptes.js), une instance sert
   plusieurs personnes : l'environnement ne porte aucune liaison d'etat avant
   l'identification, et chaque appel recoit ensuite la sienne. Sans cette
   variable, rien ne change : un seul proprietaire, `ETAT_CLE`. */

import { OAuthProvider, OAuthError } from '@cloudflare/workers-oauth-provider';
import { controlerAutorisation, controlerJeton, controlerMcp, navigationHumaine, reecrireMetadonnees } from './frontal.js';
import { gestionnaireConnexion, configuration, pageErreur } from './connexion.js';
import { gestionnaireMcp } from './serveur.js';
import { PORTEE_LECTURE, PORTEE_ECRITURE } from './portees.js';
import { gardeOAuth, gardeEtat, ErreurGarde } from './gardes.js';
import { ouvrirComptes, purger, compteValide, generationValide } from './comptes.js';
import { journaliser, museler, parmi, CODES_OAUTH } from './journal.js';

export { gardeOAuth, gardeEtat, ErreurGarde };

museler(console);

export const modeDeRoute = chemin => (chemin === '/mcp' ? 'apercu'
  : chemin === '/autorisations' || chemin.startsWith('/changement/') ? 'application' : 'lecture');

let fournisseur = null;
let pour = null;

/* Un jeton ne s'emet ni ne se renouvelle, en mode comptes, que pour un
   compte actif, sous la generation qui a donne l'accord. Un refus certain
   fait revoquer l'autorisation par la bibliotheque ; une base muette, non. */
async function controlerEmission({ userId, props, env }) {
  const refuser = motif => {
    journaliser('jeton_refuse', { motif });
    return new OAuthError('invalid_grant', { description: 'Authorization is no longer valid.' });
  };
  if (props?.v !== 2 || !compteValide(props.id) || !generationValide(props.g) || props.id !== userId) throw refuser('identite');
  let acces;
  try { acces = await env.COMPTES.acces(props.id, props.g); }
  catch {
    journaliser('jeton_refuse', { motif: 'indisponible' });
    throw new OAuthError('temporarily_unavailable', { description: 'Account verification is temporarily unavailable.', statusCode: 503 });
  }
  if (acces.statut !== 'actif') throw refuser('acces_' + acces.statut);
}

function fournisseurPour(conf) {
  const cle = `${conf.comptes ? 'comptes' : 'proprietaire'} ${conf.origine}`;
  if (fournisseur && pour === cle) return fournisseur;
  fournisseur = new OAuthProvider({
    apiRoute: '/mcp',
    apiHandler: gestionnaireMcp,
    defaultHandler: gestionnaireConnexion,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    scopesSupported: [PORTEE_LECTURE, PORTEE_ECRITURE],
    requiredScopes: [PORTEE_LECTURE],
    accessTokenTTL: 3600,
    refreshTokenTTL: 30 * 24 * 3600,
    clientIdMetadataDocumentEnabled: true,
    clientIdMetadataDocumentFallback: false,
    resourceMetadata: { resource: conf.origine + '/mcp', authorization_servers: [conf.origine], resource_name: 'Longward' },
    cookiePrefix: '__Host-lw-',
    ...(conf.comptes ? { tokenExchangeCallback: controlerEmission } : {}),
    onError: ({ status, code }) => journaliser('oauth_erreur', { statut: status, code: parmi(code, CODES_OAUTH) }),
  });
  pour = cle;
  return fournisseur;
}

/* L'environnement des routes. Mode historique : les liaisons de l'app,
   chacune sous son garde. Mode comptes : une liste close, sans liaison
   brute ; `COMPTES` ouvre les donnees d'un compte une fois connu. */
function environnementHistorique(env, conf, chemin) {
  return {
    ...env,
    OAUTH_KV: gardeOAuth(env.OAUTH_KV),
    WEALTH: gardeEtat(env.WEALTH, env.ETAT_CLE, modeDeRoute(chemin)),
    /* Sur /mcp seulement : le garde d'application, que serveur.js ne
       remet qu'aux outils d'ecriture d'un jeton qui en a la portee. */
    ...(chemin === '/mcp' ? { WEALTH_APPLICATION: gardeEtat(env.WEALTH, env.ETAT_CLE, 'application') } : {}),
    HOTE_CANONIQUE: conf.hote,
  };
}
function environnementComptes(env, conf) {
  return {
    OAUTH_KV: gardeOAuth(env.OAUTH_KV),
    COMPTES: ouvrirComptes({ kv: env.WEALTH, db: env.DB }, conf),
    CONF: conf,
    HOTE_CANONIQUE: conf.hote,
  };
}

const introuvable = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env, ctx) {
    const conf = configuration(env);
    const url = new URL(request.url);
    /* Une instance a plusieurs comptes mal reglee ne sert rien, sur aucune
       route. */
    if (conf.comptes && !conf.pret && (!conf.origine || url.origin === conf.origine)) {
      journaliser('configuration_incomplete', {});
      return pageErreur(request, 'erreur_configuration', 503);
    }
    if (!conf.origine || url.origin !== conf.origine) return introuvable();
    const chemin = url.pathname;

    let requete = request;
    /* Les metadonnees de la ressource sont publiees au chemin de /mcp (RFC
       9728) ; la racine y renvoie, pour les clients qui la cherchent la. */
    if (chemin === '/.well-known/oauth-protected-resource') {
      requete = new Request(conf.origine + '/.well-known/oauth-protected-resource/mcp', { method: request.method, headers: request.headers });
    } else if (chemin === '/authorize') {
      const refus = controlerAutorisation(url);
      if (refus) {
        journaliser('autorisation_refusee', { motif: refus.motif });
        return pageErreur(request, refus.motif === 'client_refuse' || refus.motif === 'retour_refuse' ? 'erreur_client' : 'erreur_requete', 400);
      }
    } else if (chemin === '/token') {
      const r = await controlerJeton(request);
      if (r.reponse) { journaliser('jeton_refuse', { motif: r.motif || 'methode' }); return r.reponse; }
      requete = r.requete;
    } else if (chemin === '/mcp') {
      if (navigationHumaine(request)) {
        return new Response(null, { status: 303, headers: { Location: conf.origine + '/', 'Cache-Control': 'no-store', Vary: 'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest' } });
      }
      const r = await controlerMcp(request);
      if (r.reponse) { journaliser('mcp_refuse', { motif: r.motif }); return r.reponse; }
      requete = r.requete;
    } else if (chemin === '/register' || chemin.startsWith('/register/')) {
      return introuvable();
    }

    const envGarde = conf.comptes ? environnementComptes(env, conf) : environnementHistorique(env, conf, chemin);
    try {
      const reponse = await fournisseurPour(conf).fetch(requete, envGarde, ctx);
      if (chemin === '/.well-known/oauth-authorization-server' || chemin === '/.well-known/openid-configuration') {
        return await reecrireMetadonnees(reponse, request.method);
      }
      return reponse;
    } catch (e) {
      journaliser('erreur_interne', { garde: e instanceof ErreurGarde ? e.message : 'non' });
      return new Response('Internal error', { status: 500, headers: { 'Cache-Control': 'no-store' } });
    }
  },
  /* Le passage planifie (wrangler.beta.jsonc) : la purge des comptes
     supprimes. Sans objet en mode historique, qui ne le declare pas. */
  async scheduled(evenement, env) {
    const conf = configuration(env);
    if (!conf.comptes || !conf.pret) return;
    try { await purger({ kv: env.WEALTH, kvOAuth: env.OAUTH_KV, db: env.DB }); }
    catch { journaliser('purge', { resultat: 'echec' }); }
  },
};
