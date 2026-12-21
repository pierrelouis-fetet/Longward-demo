/* Les jeux de donnees fictifs des tests de calcul. */
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { etatFictif } from './etat-fictif.mjs';
import { aujourdhuiParis } from '../../src/fuseau.js';

/* Le fixture des tests de l'app (tests/fixture.js), tel quel. */
export function fixtureApp() {
  const chemin = fileURLToPath(new URL('../../../tests/fixture.js', import.meta.url));
  return vm.runInNewContext(fs.readFileSync(chemin, 'utf8') + '\nFixture', {}).etat();
}

/* Le jeu fictif, avec des dates qui suivent le jour du test : quatorze mois
   de depenses jusqu'au mois en cours, un releve a chaque fin de mois, un
   credit verifie il y a treize mois. C'est lui qui traverse les fins de mois
   et d'annee quand le test tourne pres de minuit. */
export function etatDynamique(aujourdhui = aujourdhuiParis()) {
  const e = etatFictif();
  const [a, m] = aujourdhui.split('-').map(Number);
  const mois = [];
  for (let k = 14; k >= 0; k--) {
    const d = new Date(Date.UTC(a, m - 1 - k, 1));
    mois.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  e.budget.expenses = mois.map((x, i) => ({ month: x + '-01', v: { Courses: 300 + 10 * i, Voyages: i % 4 === 0 ? 500 : 0 }, note: i % 5 === 0 ? 'Note ' + x : '' }));
  e.monthly = mois.slice(0, -1).map((x, i) => {
    const [y, mm] = x.split('-').map(Number);
    const fin = new Date(Date.UTC(y, mm, 0)).getUTCDate();
    return { date: `${x}-${String(fin).padStart(2, '0')}`, comment: i === 3 ? 'Commentaire fictif' : '', dettes: 45000 - 300 * i,
      v: { c_courant: 2000 + 50 * i, c_livret: 6000 + 100 * i, c_pea: 9000 + 120 * i, c_cto: 600, c_immo: 118000 + 100 * i, c_pe: 2000 } };
  });
  e.etabs[2].dettes[0].verifieLe = mois[1] + '-15';
  e.budget.fixedCharges[1].echeanceLe = mois[0] + '-15';
  e.sales[0].date = mois[mois.length - 2] + '-10';
  e.budget.apports[0].date = mois[3] + '-10';
  return e;
}

/* Les cas limites que les outils doivent rendre sans rien inventer : une
   quantite infime, une ligne cotee sans prix de revient, une ligne saisie a la
   main, une ligne non cotee sans prix paye, un credit sans taux (qui ne
   s'amortit pas), un reglement de creance (qui n'est pas une vente), une
   vente sans prix de revient, un mois de depenses l'an prochain, un
   commentaire trop long, un cours horodate, deux echeances mal datees. */
export const ANNEE_SUIVANTE = String(Number(aujourdhuiParis().slice(0, 4)) + 1);
export function etatCasLimites() {
  const e = etatFictif();
  e.positions[0].quoteTime = 1766300000;
  e.positions.push(
    { id: 'p_micro', name: 'Crypto fictive', isin: '', symbol: 'FCRY', currency: 'EUR', qty: 0.000123, buyPrice: 30000, price: 40000,
      fx: 1, fxBuy: 1, account: 'c_cto', manual: false, assetClass: 'crypto', role: 'satellite' },
    { id: 'p_sans', name: 'Titre sans base fictif', isin: 'XX0000000SAN', symbol: 'FSAN', currency: 'EUR', qty: 5, buyPrice: null, price: 20,
      fx: 1, fxBuy: 1, account: 'c_cto', manual: false, assetClass: 'actions', role: 'satellite' },
    { id: 'p_man', name: 'Fonds manuel fictif', isin: '', symbol: '', currency: 'EUR', manual: true, value: 300, invested: 250,
      account: 'c_cto', assetClass: 'actions', role: 'core' },
  );
  e.comptes.find(c => c.id === 'c_pe').lignes.push({ id: 'l_art', classe: 'nonCote', libelle: 'Part sans prix fictive', valeur: 500, prixDeRevient: 0, quantite: 1, dateAcquisition: '' });
  e.etabs.find(x => x.id === 'e_courtier').dettes.push({ id: 'd_lombard', libelle: 'Crédit lombard fictif', montant: 1000, preteur: 'Courtier fictif' });
  e.sales[0].buyPrice = 40;
  e.sales.push(
    { id: 's2', date: '2026-05-20', name: 'Titre sans base vendu', symbol: 'FVSB', isin: '', qty: 3, price: 10,
      gross: 30, invested: 0, realised: 30, account: 'c_cto', currency: 'EUR', fxBuy: 1, fxSell: 1 },
    { id: 's3', date: '2026-06-05', name: 'Caution fictive', creance: true, gross: 1000, invested: 1000, realised: -50, account: 'c_courant' },
  );
  e.budget.expenses.push({ month: ANNEE_SUIVANTE + '-06-01', v: { Voyages: 700 }, note: '' });
  e.monthly[1].comment = 'x'.repeat(2500);
  /* Deux echeances que le moteur traite differemment : un mois 13 (refuse,
     donc aucune echeance) et un 31 fevrier (qui deborde sur mars). */
  e.budget.fixedCharges.push(
    { ...e.budget.fixedCharges[0], id: 'f_mois_13', label: 'Échéance mois 13 fictive', echeanceLe: ANNEE_SUIVANTE + '-13-01' },
    { ...e.budget.fixedCharges[0], id: 'f_31_fevrier', label: 'Échéance 31 février fictive', echeanceLe: ANNEE_SUIVANTE + '-02-31' },
  );
  return e;
}

export function jeuxFictifs() {
  return { fictif: etatFictif(), fixtureApp: fixtureApp(), dynamique: etatDynamique(), casLimites: etatCasLimites() };
}
