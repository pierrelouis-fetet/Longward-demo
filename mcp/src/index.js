/* Le Worker du connecteur MCP de Longward.

   Ordre de passage d'une requete :
   1. l'hote doit etre l'hote canonique (URL_MCP) ;
   2. le frontal refuse ce que le connecteur n'accepte pas (clients,
      methodes d'authentification, parametres doubles, corps trop gros) ;
   3. la bibliotheque OAuth verifie les jetons et sert /authorize, /token et
      les metadonnees ; elle appelle connexion.js pour les pages et
      serveur.js pour /mcp.

   Le meme namespace KV que l'app est lie deux fois : `WEALTH` (l'etat, lu
   seulement) et `OAUTH_KV` (les autorisations OAuth). Chacun passe par un
   garde qui refuse ce qui sort de son role : l'etat ne peut pas etre ecrit,
   et la bibliotheque OAuth n'ecrit que ses propres cles. */

import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { controlerAutorisation, controlerJeton, controlerMcp, reecrireMetadonnees } from './frontal.js';
import { gestionnaireConnexion, configuration, pageErreur } from './connexion.js';
import { gestionnaireMcp } from './serveur.js';
import { PORTEE_LECTURE } from './outils-lecture.js';
import { journaliser, museler, parmi, CODES_OAUTH } from './journal.js';

museler(console);

/* Les cles que la bibliotheque OAuth a le droit d'ecrire : ses
   autorisations, ses jetons et ses transactions de consentement. Le reste
   (enregistrement de clients, anti-rejeu d'assertions, copies de documents
   CIMD) correspond a des fonctions que le connecteur n'utilise pas. */
const ECRITURE_OAUTH = /^(grant|token|transaction):/;
const LECTURE_OAUTH = /^(grant|token|transaction|client):/;

export class ErreurGarde extends Error {}

export function gardeOAuth(kv) {
  const refuser = quoi => { throw new ErreurGarde('kv_oauth_' + quoi); };
  return {
    get: (cle, ...r) => (LECTURE_OAUTH.test(cle) ? kv.get(cle, ...r) : refuser('lecture')),
    getWithMetadata: (cle, ...r) => (LECTURE_OAUTH.test(cle) ? kv.getWithMetadata(cle, ...r) : refuser('lecture')),
    list: (opts = {}) => (typeof opts.prefix === 'string' && ECRITURE_OAUTH.test(opts.prefix) ? kv.list(opts) : refuser('liste')),
    put: (cle, ...r) => (ECRITURE_OAUTH.test(cle) ? kv.put(cle, ...r) : refuser('ecriture')),
    delete: cle => (ECRITURE_OAUTH.test(cle) ? kv.delete(cle) : refuser('suppression')),
  };
}

/* L'etat : la seule cle configuree, en lecture. */
export function gardeEtat(kv, cleAutorisee) {
  const refuser = quoi => { throw new ErreurGarde('kv_etat_' + quoi); };
  return {
    getWithMetadata: (cle, ...r) => (cle === cleAutorisee ? kv.getWithMetadata(cle, ...r) : refuser('lecture')),
    get: (cle, ...r) => (cle === cleAutorisee ? kv.get(cle, ...r) : refuser('lecture')),
    put: () => refuser('ecriture'),
    delete: () => refuser('suppression'),
    list: () => refuser('liste'),
  };
}

let fournisseur = null;
let pour = null;

function fournisseurPour(conf) {
  if (fournisseur && pour === conf.origine) return fournisseur;
  fournisseur = new OAuthProvider({
    apiRoute: '/mcp',
    apiHandler: gestionnaireMcp,
    defaultHandler: gestionnaireConnexion,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    scopesSupported: [PORTEE_LECTURE],
    requiredScopes: [PORTEE_LECTURE],
    accessTokenTTL: 3600,
    refreshTokenTTL: 30 * 24 * 3600,
    clientIdMetadataDocumentEnabled: true,
    clientIdMetadataDocumentFallback: false,
    resourceMetadata: { resource: conf.origine + '/mcp', authorization_servers: [conf.origine], resource_name: 'Longward' },
    cookiePrefix: '__Host-lw-',
    onError: ({ status, code }) => journaliser('oauth_erreur', { statut: status, code: parmi(code, CODES_OAUTH) }),
  });
  pour = conf.origine;
  return fournisseur;
}

const introuvable = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env, ctx) {
    const conf = configuration(env);
    const url = new URL(request.url);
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
      const r = await controlerMcp(request);
      if (r.reponse) { journaliser('mcp_refuse', { motif: r.motif }); return r.reponse; }
      requete = r.requete;
    } else if (chemin === '/register' || chemin.startsWith('/register/')) {
      return introuvable();
    }

    const envGarde = {
      ...env,
      OAUTH_KV: gardeOAuth(env.OAUTH_KV),
      WEALTH: gardeEtat(env.WEALTH, env.ETAT_CLE),
      HOTE_CANONIQUE: conf.hote,
    };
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
};
