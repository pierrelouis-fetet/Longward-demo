/* L'espace vierge d'une personne qui branche son IA avant d'avoir ouvert
   l'app (mode comptes). C'est celui que l'app poserait a sa premiere ouverture
   (`blankState()`, dans le `seed.js` de la demonstration publique) : de la
   structure, aucune donnee.

   Il est ecrit ici, jamais emprunte a `assets/seed.js` : dans une instance
   privee, ce fichier porte de vraies donnees, et sa strategie aussi. Celle-ci
   est la strategie d'exemple deja publiee avec la demonstration. Les tests
   comparent la structure a celle de l'arbre courant (test/espace.test.mjs), et
   refusent qu'un texte d'une strategie privee entre dans le noyau.

   `meta.creePar` dit a l'app que personne n'a encore rien saisi en ligne : une
   saisie locale jamais envoyee peut alors prendre la place de cet espace
   (`saisieAGarder()`, cloudsync.js). Le marqueur ne vaut que pour lui : toute
   decision enregistree, dans l'app ou par le connecteur, le retire. */

import { noyauPour } from './calculs.js';
import { aujourdhuiParis } from './fuseau.js';

export const CREE_PAR_CONNECTEUR = 'connecteur';

const TYPES_DE_COMPTE = [
  { id: 'banque', label: 'Banks', group: 'cash' },
  { id: 'cto', label: 'CTO', group: 'bourse' },
  { id: 'crypto', label: 'Crypto', group: 'bourse' },
  { id: 'levier', label: 'Leverage / debt', group: 'bourse' },
  { id: 'pe', label: 'Private equity', group: 'pe' },
  { id: 'crowdfunding', label: 'Crowdfunding', group: 'pe' },
];

const STRATEGIE = {
  rule: 'Ordre d\'achat sur l\'ETF Core toujours à 3 % sous le cours.',
  reserveMonthly: 300,
  reserveBase: 1500,
  reservePct: 30,
  thresholds: [
    { label: 'Session −2%', pct: 25 },
    { label: 'Drawdown −5 %', pct: 25 },
    { label: 'Drawdown −10 %', pct: 25 },
    { label: 'Drawdown −15 %', pct: 25 },
  ],
  models: [
    { name: 'Core-Satellite', note: 'Un socle large, quelques convictions autour', lines: [
      { label: 'Core ETF World', pct: 45, vehicles: 'ETF MSCI World capitalisant' },
      { label: 'Core ETF Nasdaq', pct: 15, vehicles: 'ETF Nasdaq-100' },
      { label: 'Satellites convictions', pct: 15, vehicles: 'three to five holdings at most' },
      { label: 'Or', pct: 8, vehicles: 'ETC or physique' },
      { label: 'Private markets', pct: 7, vehicles: 'Fonds evergreen / ELTIF' },
      { label: 'Crypto', pct: 4, vehicles: 'BTC, ETH' },
      { label: 'Tactical cash', pct: 4, vehicles: 'dry powder for dips' },
      { label: 'Everyday cash', pct: 2, vehicles: 'Current account' },
    ] },
    { name: 'All in ETFs', note: 'the easiest to keep up over time', lines: [
      { label: 'ETF World', pct: 70, vehicles: 'Une seule ligne, versement automatique' },
      { label: 'ETF obligations', pct: 12, vehicles: 'Obligations d\'État zone euro' },
      { label: 'Or', pct: 8, vehicles: 'ETC or physique' },
      { label: 'Everyday cash', pct: 7, vehicles: 'Savings account' },
    ] },
  ],
};

/* Les postes de depenses de depart, dans la langue de la personne : ce sont
   ses donnees, l'app ne les retraduit pas ensuite. */
const CATEGORIES = {
  fr: ['Courses', 'Restaurants', 'Imprévus', 'Abonnements', 'Achats', 'Voyages', 'Loisirs', 'Transport', 'Autre'],
  en: ['Groceries', 'Dining', 'Unexpected', 'Subscriptions', 'Shopping', 'Travel', 'Leisure', 'Transport', 'Other'],
};

function brut(annee, langue) {
  const mois = Array.from({ length: 12 }, (_, i) => `${annee}-${String(i + 1).padStart(2, '0')}-01`);
  return {
    version: 1,
    meta: {
      objective: 0, objectiveYear: annee, expectedInflow: 0, modelCapital: 100000, devise: 'EUR',
      autoRefresh: true, preferredExchange: 'auto', projScenario: 'dynamique', projInflation: 2, projTarget: 0, projHorizon: 20,
    },
    quotes: { lastRun: null, fx: {}, changes: [] },
    sales: [], purchases: [], now: {}, positions: [], accountInfo: {}, accounts: [],
    monthly: mois.map(date => ({ date, comment: '', v: {} })),
    targets: { classes: {}, cashToInvest: 0, exclues: [], origineRevue: true },
    strategy: structuredClone(STRATEGIE),
    accountTypes: structuredClone(TYPES_DE_COMPTE),
    budget: {
      monthlyTarget: 0, categories: [...(CATEGORIES[langue] || CATEGORIES.fr)], income: [], contributors: [], fixedCharges: [], toReview: [], supplements: [], apports: [],
      expenses: mois.map(month => ({ month, note: '', v: {} })),
    },
  };
}

/* L'etat vierge au format actuel, tel que l'app l'enregistrerait, en texte. */
export function texteEtatVierge({ langue = 'fr', instant = Date.now() } = {}) {
  const N = noyauPour({ ...brut(Number(aujourdhuiParis(instant).slice(0, 4)), langue), comptes: [], etabs: [] });
  const etat = JSON.parse(JSON.stringify(N.Store.state));
  etat.meta = { ...etat.meta, savedAt: new Date(instant).toISOString(), creePar: CREE_PAR_CONNECTEUR };
  return JSON.stringify(etat);
}
