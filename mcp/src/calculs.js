/* Les calculs de Longward, faits par le code meme de l'app.

   `noyau.genere.js` est construit a chaque deploiement par
   scripts/construire-noyau.mjs a partir des parties de `assets/store.js` :
   aucun calcul n'est recopie ici, un chiffre rendu par le connecteur est celui
   que l'app afficherait. Chaque requete cree un noyau neuf (l'etat du store
   est un global de ses scripts) et calcule sans `await` entre la pose de
   l'etat et le calcul : deux requetes du meme isolat ne se melangent pas.

   Avant tout calcul, l'etat lu est controle : un schema plus recent que celui
   du noyau, ou une structure inattendue, font refuser la reponse plutot que
   rendre un chiffre faux. */

import { creerNoyau, VERSION_SOURCES } from './noyau.genere.js';
import { ErreurEtat } from './etat.js';

export { VERSION_SOURCES };

/* La graine n'apporte que la structure, aucune donnee : le `seed.js` de
   l'app peut en contenir de personnelles dans une instance privee, il ne doit
   pas etre copie dans le connecteur. Elle est recreee a chaque noyau. */
const graine = () => ({
  meta: {}, targets: {}, strategy: {}, accountInfo: {}, now: {},
  monthly: [], positions: [], budget: { expenses: [] }, accountTypes: [], accounts: [],
});

export function nouveauNoyau() {
  return creerNoyau(graine());
}

/* La version de schema que parle ce noyau. */
let schemaDuNoyau = null;
export function schemaConnecteur() {
  if (schemaDuNoyau === null) schemaDuNoyau = nouveauNoyau().SCHEMA_VERSION;
  return schemaDuNoyau;
}

const estObjet = x => !!x && typeof x === 'object' && !Array.isArray(x);
const tableauDObjets = x => Array.isArray(x) && x.every(estObjet);

/* Les formes que les calculs lisent. `avant` : l'etat tel qu'il est stocke
   (le worker exige deja `positions` et `monthly`). `apres` : l'etat migre,
   sur lequel tournent les outils. */
function problemesDeStructure(etat, moment) {
  const p = [];
  if (!estObjet(etat)) return ['l’état n’est pas un objet'];
  const facultatif = (cle, test, quoi) => { if (etat[cle] !== undefined && !test(etat[cle])) p.push(`${cle} : ${quoi} attendu`); };
  const obligatoire = (cle, test, quoi) => { if (!test(etat[cle])) p.push(`${cle} : ${quoi} attendu`); };
  obligatoire('positions', tableauDObjets, 'tableau d’objets');
  obligatoire('monthly', tableauDObjets, 'tableau d’objets');
  /* Au format actuel, les comptes et les etablissements portent tout le
     patrimoine : la migration les recreerait VIDES s'ils manquaient
     (`migrerModele`), et le brut tomberait a zero sans erreur. Un etat plus
     ancien doit au moins porter l'ancien modele (`accounts`) a convertir. */
  if (moment === 'avant') {
    if (Number(etat.schemaVersion ?? 0) >= 2 || etat.comptes !== undefined) {
      obligatoire('comptes', tableauDObjets, 'tableau d’objets');
      obligatoire('etabs', tableauDObjets, 'tableau d’objets');
    } else {
      /* Un ancien modele vide se convertirait en patrimoine nul : refuse. */
      obligatoire('accounts', x => tableauDObjets(x) && x.length > 0, 'tableau d’objets non vide (ancien modèle)');
    }
  }
  if (Array.isArray(etat.comptes)) {
    for (const c of etat.comptes) {
      if (!estObjet(c)) continue;
      if ((c.cash !== undefined && !tableauDObjets(c.cash)) || (c.lignes !== undefined && !tableauDObjets(c.lignes))) { p.push('comptes : cash ou lignes mal formés'); break; }
    }
  }
  if (Array.isArray(etat.etabs)) {
    for (const e of etat.etabs) {
      if (estObjet(e) && e.dettes !== undefined && !tableauDObjets(e.dettes)) { p.push('etabs : dettes mal formées'); break; }
    }
  }
  facultatif('meta', estObjet, 'objet');
  facultatif('budget', estObjet, 'objet');
  /* Les collections du budget se controlent des avant la migration : elle
     remplacerait en silence des categories mal formees par celles par defaut,
     et leverait une TypeError sur des depenses qui ne sont pas un tableau. */
  if (estObjet(etat.budget)) {
    for (const cle of ['categories', 'retirees']) {
      const v = etat.budget[cle];
      if (v !== undefined && !Array.isArray(v)) p.push(`budget.${cle} : tableau attendu`);
    }
    for (const cle of ['expenses', 'fixedCharges', 'income', 'apports']) {
      const v = etat.budget[cle];
      if (v !== undefined && !tableauDObjets(v)) p.push(`budget.${cle} : tableau d’objets attendu`);
    }
  }
  facultatif('sales', tableauDObjets, 'tableau d’objets');
  facultatif('targets', estObjet, 'objet');
  if (moment === 'apres') {
    obligatoire('comptes', tableauDObjets, 'tableau d’objets');
    obligatoire('etabs', tableauDObjets, 'tableau d’objets');
    obligatoire('budget', estObjet, 'objet');
    if (estObjet(etat.budget) && !tableauDObjets(etat.budget.expenses)) p.push('budget.expenses : tableau d’objets attendu');
    for (const r of etat.monthly) {
      if (typeof r.date !== 'string' || (r.v !== undefined && !estObjet(r.v))) { p.push('monthly : relevé mal formé'); break; }
    }
    if (estObjet(etat.budget) && Array.isArray(etat.budget.expenses)) {
      for (const r of etat.budget.expenses) {
        if (typeof r.month !== 'string' || (r.v !== undefined && r.v !== null && !estObjet(r.v))) { p.push('budget.expenses : mois mal formé'); break; }
      }
    }
  }
  return p;
}

/* Pose `etat` (une copie) dans un noyau neuf, migree comme l'app le fait au
   chargement, et rend le noyau pret a calculer. Leve ErreurEtat si l'etat ne
   peut pas etre calcule sans risque. */
export function noyauPour(etat) {
  return preparerNoyau(nouveauNoyau(), etat);
}

/* Le meme travail sur un noyau fourni (les tests y passent la variante a
   l'horloge native, pour comparer). */
/* Le numero de format : absent (etat d'avant les versions), ou un entier
   positif. Toute autre valeur rend l'etat illisible plutot que de le traiter
   comme un format 0. */
export function versionDeSchema(etat) {
  const v = etat?.schemaVersion;
  if (v === undefined || v === null) return 0;
  return Number.isInteger(v) && v >= 0 ? v : null;
}

export function preparerNoyau(N, etat) {
  const version = versionDeSchema(etat);
  if (version === null) throw new ErreurEtat('structure', 'Numéro de format de l’état invalide.');
  if (version > N.SCHEMA_VERSION) {
    throw new ErreurEtat('schema', 'L’application a un format de données plus récent que le connecteur : il faut redéployer le connecteur.');
  }
  const avant = problemesDeStructure(etat, 'avant');
  if (avant.length) throw new ErreurEtat('structure', 'Structure de l’état inattendue (' + avant.join(' ; ') + ').');
  N.Store.state = structuredClone(etat);
  N.Store.migrate();
  const apres = problemesDeStructure(N.Store.state, 'apres');
  if (apres.length) throw new ErreurEtat('structure', 'Structure de l’état inattendue après migration (' + apres.join(' ; ') + ').');
  N.refreshAccounts();
  return N;
}

/* JSON canonique : cles triees, pour comparer deux etats sans dependre de
   l'ordre des proprietes. */
export function jsonCanonique(x) {
  if (Array.isArray(x)) return '[' + x.map(jsonCanonique).join(',') + ']';
  if (x && typeof x === 'object') {
    return '{' + Object.keys(x).filter(k => x[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + jsonCanonique(x[k])).join(',') + '}';
  }
  return JSON.stringify(x === undefined ? null : x);
}

/* Ce que le connecteur observe de l'etat, sans rien en deduire pour les
   appareils : version de schema, migration neutre ou non (l'app, en
   chargeant cet etat, le modifierait-elle ?). */
export function observation(etat) {
  const N = nouveauNoyau();
  const version = versionDeSchema(etat);
  let migrationNeutre = null;
  if (version !== null && version <= N.SCHEMA_VERSION && problemesDeStructure(etat, 'avant').length === 0) {
    try {
      N.Store.state = structuredClone(etat);
      N.Store.migrate();
      migrationNeutre = jsonCanonique(N.Store.state) === jsonCanonique(etat);
    } catch { migrationNeutre = false; }
  }
  return { schemaEtat: version, schemaConnecteur: N.SCHEMA_VERSION, migrationNeutre };
}
