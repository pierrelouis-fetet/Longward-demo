/* Les gardes des liaisons KV : chaque role ne lit et n'ecrit que ses cles.
   Une cle est une chaine : une lecture groupee (un tableau de cles) est
   refusee, elle ferait passer une cle interdite derriere une cle permise. */

import { CLE_SUSPENSION } from './ecriture/changements.js';

/* Les cles que la bibliotheque OAuth a le droit d'ecrire : ses
   autorisations, ses jetons et ses transactions de consentement. Le reste
   (enregistrement de clients, anti-rejeu d'assertions, copies de documents
   CIMD) correspond a des fonctions que le connecteur n'utilise pas. */
const ECRITURE_OAUTH = /^(grant|token|transaction):/;
const LECTURE_OAUTH = /^(grant|token|transaction|client):/;

export class ErreurGarde extends Error {}

export function gardeOAuth(kv) {
  const refuser = quoi => { throw new ErreurGarde('kv_oauth_' + quoi); };
  const permise = (cle, motif) => typeof cle === 'string' && motif.test(cle);
  return {
    get: (cle, ...r) => (permise(cle, LECTURE_OAUTH) ? kv.get(cle, ...r) : refuser('lecture')),
    getWithMetadata: (cle, ...r) => (permise(cle, LECTURE_OAUTH) ? kv.getWithMetadata(cle, ...r) : refuser('lecture')),
    list: (opts = {}) => (permise(opts.prefix, ECRITURE_OAUTH) ? kv.list(opts) : refuser('liste')),
    put: (cle, ...r) => (permise(cle, ECRITURE_OAUTH) ? kv.put(cle, ...r) : refuser('ecriture')),
    delete: cle => (permise(cle, ECRITURE_OAUTH) ? kv.delete(cle) : refuser('suppression')),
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
   aucune autre.
   `etatDansKV: false` (mode comptes, comptes.js) : l'etat vit dans D1, sa
   cle et ses relais ne se lisent ni ne s'ecrivent dans KV ; seules les
   sauvegardes rangees sous elle restent permises. */
const LECTURE_CONNECTEUR = /^mcp:(changement|journal|applique|tentative|lignee|lignee-reserve|quota|idem):/;
const ECRITURE_APERCU = /^mcp:(changement|quota|idem):/;
const ECRITURE_APPLICATION = /^mcp:(changement|journal|applique|tentative|lignee|lignee-reserve|quota|idem):/;
export function gardeEtat(kv, cleEtat, mode = 'lecture', { etatDansKV = true } = {}) {
  const refuser = quoi => { throw new ErreurGarde('kv_etat_' + quoi); };
  const sauvegarde = cle => cle.startsWith(cleEtat + ':backup:mcp:');
  const estEtat = cle => etatDansKV && cle === cleEtat;
  /* Le relais (etat.js) : la vue se lit partout ou l'etat se lit ; la suite
     et `rev:` ne se lisent, et le relais ne s'ecrit, qu'a l'application. */
  const relais = (cle, sorte) => etatDansKV && cle.startsWith(`${cleEtat}:${sorte}:`) && cle.length > cleEtat.length + sorte.length + 2;
  const lisible = cle => typeof cle === 'string' && (estEtat(cle) || relais(cle, 'vue')
    || (mode === 'application' && (relais(cle, 'suite') || relais(cle, 'rev')))
    || (mode !== 'lecture' && (LECTURE_CONNECTEUR.test(cle) || sauvegarde(cle) || cle === CLE_SUSPENSION)));
  const inscriptible = cle => typeof cle === 'string' && ((mode === 'apercu' && ECRITURE_APERCU.test(cle))
    || (mode === 'application' && (estEtat(cle) || sauvegarde(cle) || relais(cle, 'vue') || relais(cle, 'suite') || relais(cle, 'rev') || ECRITURE_APPLICATION.test(cle) || cle === CLE_SUSPENSION)));
  return {
    getWithMetadata: (cle, ...r) => (lisible(cle) ? kv.getWithMetadata(cle, ...r) : refuser('lecture')),
    get: (cle, ...r) => (lisible(cle) ? kv.get(cle, ...r) : refuser('lecture')),
    put: (cle, ...r) => (inscriptible(cle) ? kv.put(cle, ...r) : refuser('ecriture')),
    delete: cle => (mode === 'application' && cle === CLE_SUSPENSION ? kv.delete(cle) : refuser('suppression')),
    list: (opts = {}) => (mode !== 'lecture' && typeof opts.prefix === 'string'
      && (opts.prefix === 'mcp:journal:' || opts.prefix === cleEtat + ':backup:mcp:') ? kv.list(opts) : refuser('liste')),
  };
}
