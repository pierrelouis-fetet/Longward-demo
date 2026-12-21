/* Le connecteur face aux gestionnaires de l'app, comparés à part.

   Les autres tests comparent le connecteur à lui-même (en lot et en
   séquence) ou relisent son état par le noyau de l'app : une erreur de
   transcription d'un gestionnaire y passerait inaperçue, puisque les deux
   chemins la partagent. Ici, le même geste est fait deux fois sur le même
   état fictif :
   - par l'app : le code de ses fenêtres, tiré tel quel de ses fichiers quand
     il ne touche pas à l'écran (relevé), ou les arguments exacts que la
     fenêtre passe à la fonction du store (vente), ou l'objet exact que le
     gestionnaire pousse (création d'un livret), dans le noyau de référence
     (les fichiers de l'app chargés tels quels, aide/reference-vm.mjs) ;
   - par le connecteur : l'opération publique, calculée comme pour un
     aperçu.
   Les deux états doivent coïncider, aux identifiants tirés de l'horloge près
   (et à la date du jour, que chacun lit sur sa propre horloge). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as espree from 'espree';
import { etatFictif } from './donnees/etat-fictif.mjs';
import { noyauPour, preparerNoyau } from '../src/calculs.js';
import { REGISTRE } from '../src/ecriture/registre.js';
import { calculer } from '../src/ecriture/changements.js';
import { creerNoyauReference } from './aide/reference-vm.mjs';

const ASSETS = new URL('../../assets/', import.meta.url);
const GRAINE = { meta: {}, targets: {}, strategy: {}, accountInfo: {}, now: {}, monthly: [], positions: [], budget: { expenses: [] }, accountTypes: [], accounts: [] };
const ID = 'ch_00112233445566778899aabb';
const json = x => JSON.parse(JSON.stringify(x));

/* Le source d'une fonction de l'app, tel quel. */
function source(fichier, nom) {
  const texte = fs.readFileSync(new URL(fichier, ASSETS), 'utf8');
  const ast = espree.parse(texte, { ecmaVersion: 'latest', sourceType: 'script', range: true });
  const f = ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === nom);
  assert.ok(f, `${fichier} : ${nom} introuvable`);
  return texte.slice(...f.range);
}

/* L'app : le noyau de référence sur l'état, l'écran remplacé par des
   bouchons (rendu, stockage du navigateur), l'enregistrement compté. */
function app(etat) {
  const N = preparerNoyau(creerNoyauReference(GRAINE), structuredClone(etat));
  N.__executer(`
    var historyYear = '';
    function render() {}
    globalThis.localStorage = { d: {}, getItem(k) { return k in this.d ? this.d[k] : null; }, setItem(k, v) { this.d[k] = String(v); }, removeItem(k) { delete this.d[k]; } };
    Store.save = function () { this.enregistrements = (this.enregistrements || 0) + 1; };
  `);
  return N;
}
const etatDe = N => { const e = json(N.Store.state); delete e.enregistrements; return e; };

/* Le connecteur : l'opération, calculée à l'instant présent (la même
   journée que l'horloge du noyau de référence). */
function connecteur(etat, nom, args) {
  return json(calculer(REGISTRE, etat, [{ nom, args }], { instant: Date.now(), id: ID }).apres);
}

/* La date du jour et les identifiants tirés de l'horloge, neutralisés. */
function neutre(x, jours, ids = new Map()) {
  if (Array.isArray(x)) return x.map(y => neutre(y, jours, ids));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, neutre(v, jours, ids)]));
  if (typeof x === 'string' && jours.includes(x)) return '<aujourd’hui>';
  if (typeof x === 'string' && ids.has(x)) return ids.get(x);
  return x;
}

const depart = () => {
  const e = json(noyauPour(etatFictif()).Store.state);
  e.positions.push({ id: 'p_us', name: 'Titre fictif US', isin: 'US0000000001', symbol: '', currency: 'USD', qty: 10, buyPrice: 100, price: 120, fx: 0.9,
    account: 'c_cto', manual: true, assetClass: 'actions', role: 'satellite' });
  return json(noyauPour(e).Store.state);
};

test('relevé du mois : la fenêtre de l’app (indexReleve, appliquerReleve) et set_monthly_statement écrivent la même ligne', () => {
  const etat = depart();
  const cas = [
    /* Un mois sans relevé : la ligne se crée, à sa place dans l'ordre des dates. */
    { app: { cle: '2026-05-01', v: { c_courant: 2700, c_livret: 7300, c_pea: 9900 }, comment: 'Relevé fictif', dettes: '41000' },
      mcp: { releve: '2026-05', montants: { c_courant: 2700, c_livret: 7300, c_pea: 9900 }, commentaire: 'Relevé fictif', dettes: 41000 } },
    /* Un relevé existant : la fenêtre repart des montants enregistrés. */
    { app: { date: '2026-06-30', changes: { c_courant: 2850.5, c_cto: 0 }, comment: 'Corrigé', dettes: '40000' },
      mcp: { releve: '2026-06-30', montants: { c_courant: 2850.5, c_cto: 0 }, commentaire: 'Corrigé', dettes: 40000 } },
  ];
  for (const { app: a, mcp } of cas) {
    const N = app(etat);
    N.__executer([
      source('app-10-formulaire-generique.js', 'indexReleve'),
      source('app-10-formulaire-generique.js', 'appliquerReleve'),
      source('app-01-socle.js', 'sauvegardeAvantEcrasement'),
    ].join('\n'));
    const i = a.cle ? N.__executer(`indexReleve(${JSON.stringify(a.cle)})`) : N.Store.state.monthly.findIndex(r => r.date === a.date);
    const ligne = json(N.Store.state.monthly[i]);
    const saisi = { v: { ...ligne.v, ...(a.v || {}), ...(a.changes || {}) }, comment: a.comment, dettes: a.dettes };
    assert.equal(N.__executer(`appliquerReleve(${i}, ${JSON.stringify(saisi)})`), true);
    const apresApp = etatDe(N);
    const apresMcp = connecteur(etat, 'set_monthly_statement', mcp);
    const jours = [N.todayISO(), noyauPour(apresMcp).todayISO()];
    assert.deepEqual(neutre(apresMcp.monthly, jours), neutre(apresApp.monthly, jours), mcp.releve);
  }
});

test('vente de titres : les arguments de la fenêtre de vente (askSale) et sell_position donnent la même vente', () => {
  const etat = depart();
  const aujourdhui = noyauPour(etat).todayISO();
  const cas = [
    /* Ligne en euros, produit sur le cash du PEA : la fenêtre passe un change de 1. */
    { position: 'p_etf', qty: 40, prix: '95.5', fx: { fxSell: 1, fxDate: undefined, fxSource: 'position' }, dest: { cashAccount: 'c_pea', cashPart: 'investir' }, date: '2026-12-01',
      mcp: { position_id: 'p_etf', quantite: 40, prix_unitaire: 95.5, destination: { compte_id: 'c_pea', affectation: 'investir' }, date: '2026-12-01', note: 'Vente fictive' } },
    /* Tout vendre, sans cash suivi. */
    { position: 'p_or', qty: 10, prix: '70', fx: { fxSell: 1, fxDate: undefined, fxSource: 'position' }, dest: { cashAccount: '', cashPart: '' }, date: '2026-11-15',
      mcp: { position_id: 'p_or', quantite: 10, prix_unitaire: 70, destination: 'aucune', date: '2026-11-15', note: 'Vente fictive' } },
    /* Ligne en dollars, change tapé dans la fenêtre : daté du jour de la vente, « saisi ». */
    { position: 'p_us', qty: 4, prix: '130', fx: { fxSell: 0.92, fxDate: '2026-12-02', fxSource: 'saisi' }, dest: { cashAccount: '', cashPart: '' }, date: '2026-12-02',
      mcp: { position_id: 'p_us', quantite: 4, prix_unitaire: 130, change: 0.92, destination: 'aucune', date: '2026-12-02', note: 'Vente fictive' } },
    /* Ligne en dollars vendue le jour même, change proposé par la fenêtre (celui de la ligne), pas touché. */
    { position: 'p_us', qty: 3, prix: '125', fx: { fxSell: 0.9, fxDate: undefined, fxSource: 'position' }, dest: { cashAccount: '', cashPart: '' }, date: aujourdhui,
      mcp: { position_id: 'p_us', quantite: 3, prix_unitaire: 125, destination: 'aucune', date: aujourdhui, note: 'Vente fictive' } },
  ];
  for (const c of cas) {
    const N = app(etat);
    const index = N.Store.state.positions.findIndex(p => p.id === c.position);
    /* Les arguments tels que askSale les construit (app-09-rendu.js) : le prix
       en texte, la quantité de salePreview. */
    const qty = N.__executer(`salePreview(Store.state.positions[${index}], ${c.qty}, ${JSON.stringify(c.prix)}, ${c.fx.fxSell}).qty`);
    const v = { index, qty, price: c.prix, ...c.fx, ...c.dest, date: c.date, note: 'Vente fictive' };
    const r = json(N.__executer(`sellPosition(${JSON.stringify(v)})`));
    assert.ok(r && !r.erreur, JSON.stringify(r));
    const apresApp = etatDe(N);
    const apresMcp = connecteur(etat, 'sell_position', c.mcp);
    const ids = new Map([[apresApp.sales[0].id, '<vente>'], [apresMcp.sales[0].id, '<vente>']]);
    const jours = [N.todayISO(), noyauPour(apresMcp).todayISO()];
    for (const cle of ['positions', 'sales', 'comptes']) assert.deepEqual(neutre(apresMcp[cle], jours, ids), neutre(apresApp[cle], jours, ids), `${c.position} › ${cle}`);
  }
  /* Sur une ligne en euros, la fenêtre n'a pas de champ de change (elle passe
     1) : un change donné au connecteur est refusé, jamais appliqué. */
  assert.throws(() => connecteur(etat, 'sell_position', { position_id: 'p_etf', quantite: 40, prix_unitaire: 95.5, change: 2, date: '2026-12-01',
    destination: { compte_id: 'c_pea', affectation: 'investir' } }), e => e.code === 'valeur');
});

test('création d’un livret : l’objet poussé par l’app et create_account sont le même compte', () => {
  const etat = depart();
  const apresMcp = connecteur(etat, 'create_account', { type: 'livret', libelle: 'Livret fictif 2', etablissement_id: 'e_banque', ouvert_le: '2026-02-01',
    cash: [{ montant: 1500, affectation: 'precaution' }] });
  const cree = apresMcp.comptes.find(c => !etat.comptes.some(x => x.id === c.id));
  assert.ok(cree);
  /* Le gestionnaire de création (app-08-actions-comptes.js, étape 3 d'un
     compte de liquidités) : une part datée, puis l'objet et refreshAccounts. */
  const N = app(etat);
  N.__executer(`
    (function () {
      const saisi = m => (num(m) ? { saisiLe: todayISO() } : {});
      const cash = [{ montant: num(1500), affectation: 'precaution', ...saisi(1500) }];
      Store.state.comptes.push({
        id: ${JSON.stringify(cree.id)}, etabId: 'e_banque', type: 'livret', statut: 'ouvert',
        libelle: String('Livret fictif 2').trim(), ouvertLe: '2026-02-01', numero: '', notes: '',
        cash, lignes: [],
      });
      refreshAccounts(); Store.save();
    })();
  `);
  const apresApp = etatDe(N);
  const jours = [N.todayISO(), noyauPour(apresMcp).todayISO()];
  for (const cle of ['comptes', 'etabs', 'accounts']) assert.deepEqual(neutre(apresMcp[cle], jours), neutre(apresApp[cle], jours), cle);
});
