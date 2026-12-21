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
   propres cles. */

import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { controlerAutorisation, controlerJeton, controlerMcp, reecrireMetadonnees } from './frontal.js';
import { gestionnaireConnexion, configuration, pageErreur } from './connexion.js';
import { gestionnaireMcp } from './serveur.js';
import { PORTEE_LECTURE, PORTEE_ECRITURE } from './portees.js';
import { CLE_SUSPENSION } from './ecriture/changements.js';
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

/* L'etat et les cles du connecteur, selon la route.
   - 'lecture' (pages OAuth) : la seule cle de l'etat, en lecture ;
   - 'apercu' (/mcp, outils de lecture) : en plus, lire et ecrire ses
     apercus (`mcp:changement:`) et le compteur du jour
     (`mcp:quota:`), lire le journal, les marqueurs, les lignees, les
     sauvegardes et la suspension ;
   - 'application' (/mcp sous la portee d'ecriture, /changement,
     /autorisations) : en plus, ecrire l'etat, ses sauvegardes, les
     marqueurs de tentative et d'application, les lignees, le journal et la
     suspension.
   Rien d'autre : ni les cles de l'app (sauvegardes de l'app, demo), ni
   aucune autre. */
const LECTURE_CONNECTEUR = /^mcp:(changement|journal|applique|tentative|lignee|lignee-reserve|quota|idem):/;
const ECRITURE_APERCU = /^mcp:(changement|quota|idem):/;
const ECRITURE_APPLICATION = /^mcp:(changement|journal|applique|tentative|lignee|lignee-reserve|quota|idem):/;
export function gardeEtat(kv, cleEtat, mode = 'lecture') {
  const refuser = quoi => { throw new ErreurGarde('kv_etat_' + quoi); };
  const sauvegarde = cle => typeof cle === 'string' && cle.startsWith(cleEtat + ':backup:mcp:');
  /* Le relais (etat.js) : la vue se lit partout ou l'etat se lit ; la suite
     et `rev:` ne se lisent, et le relais ne s'ecrit, qu'a l'application. */
  const relais = (cle, sorte) => typeof cle === 'string' && cle.startsWith(`${cleEtat}:${sorte}:`) && cle.length > cleEtat.length + sorte.length + 2;
  const lisible = cle => cle === cleEtat || relais(cle, 'vue')
    || (mode === 'application' && (relais(cle, 'suite') || relais(cle, 'rev')))
    || (mode !== 'lecture' && (LECTURE_CONNECTEUR.test(cle) || sauvegarde(cle) || cle === CLE_SUSPENSION));
  const inscriptible = cle => (mode === 'apercu' && ECRITURE_APERCU.test(cle))
    || (mode === 'application' && (cle === cleEtat || sauvegarde(cle) || relais(cle, 'vue') || relais(cle, 'suite') || relais(cle, 'rev') || ECRITURE_APPLICATION.test(cle) || cle === CLE_SUSPENSION));
  return {
    getWithMetadata: (cle, ...r) => (lisible(cle) ? kv.getWithMetadata(cle, ...r) : refuser('lecture')),
    get: (cle, ...r) => (lisible(cle) ? kv.get(cle, ...r) : refuser('lecture')),
    put: (cle, ...r) => (inscriptible(cle) ? kv.put(cle, ...r) : refuser('ecriture')),
    delete: cle => (mode === 'application' && cle === CLE_SUSPENSION ? kv.delete(cle) : refuser('suppression')),
    list: (opts = {}) => (mode !== 'lecture' && typeof opts.prefix === 'string'
      && (opts.prefix === 'mcp:journal:' || opts.prefix === cleEtat + ':backup:mcp:') ? kv.list(opts) : refuser('liste')),
  };
}

export const modeDeRoute = chemin => (chemin === '/mcp' ? 'apercu'
  : chemin === '/autorisations' || chemin.startsWith('/changement/') ? 'application' : 'lecture');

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
    scopesSupported: [PORTEE_LECTURE, PORTEE_ECRITURE],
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
      WEALTH: gardeEtat(env.WEALTH, env.ETAT_CLE, modeDeRoute(chemin)),
      /* Sur /mcp seulement : le garde d'application, que serveur.js ne
         remet qu'aux outils d'ecriture d'un jeton qui en a la portee. */
      ...(chemin === '/mcp' ? { WEALTH_APPLICATION: gardeEtat(env.WEALTH, env.ETAT_CLE, 'application') } : {}),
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
