/* Chaque operation publique, au moins une fois, sur l'etat fictif : elle
   calcule un apercu, ou refuse par un motif explique (jamais une erreur de
   programme). Puis l'etat produit se relit par le modele de l'app. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etatFictif, SENTINELLE } from './donnees/etat-fictif.mjs';
import { noyauPour } from '../src/calculs.js';
import { REGISTRE, OPERATIONS_PUBLIQUES } from '../src/ecriture/registre.js';
import { calculer, ErreurOperation, vuePublique } from '../src/ecriture/changements.js';
import { decrire, indicateurs, personnes } from '../src/ecriture/apercu.js';

const ENV_VUE = { CLE_COOKIE: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz' };
/* Ce que l'IA recevrait de ce calcul : la vue publique de son apercu. */
async function vueIA(c) {
  const rec = { id: ID, statut: 'en_attente', niveau: 'simple', creeLe: INSTANT, expireLe: INSTANT + 1, resumes: c.resumes, crees: c.crees,
    personnes: personnes(c.Navant, c.Napres), alea: '0011223344556677',
    apercu: { lignes: decrire(c.entrees, c.Navant, c.Napres, '0011223344556677'), effets: indicateurs(c.Navant, c.Napres, c.entrees) }, revisionBase: 'r1-x' };
  return JSON.stringify(await vuePublique(ENV_VUE, rec, 'https://h.exemple'));
}

const etat = JSON.parse(JSON.stringify(noyauPour(etatFictif()).Store.state));
const ID = 'ch_00112233445566778899aabb';
const INSTANT = Date.parse('2026-12-21T09:00:00Z');

/* [operation, arguments, attendu, verifier?, preparer?] ; attendu : 'ok' ou
   le code du refus. `verifier(apres, avant)` controle l'effet metier d'un
   succes ; `preparer(copie)` part d'un etat fictif modifie. */
const cpt = (e, id) => e.comptes.find(c => c.id === id);
const part = (e, id, aff) => (cpt(e, id)?.cash || []).find(x => x.affectation === aff);
const totalCash = (e, id) => (cpt(e, id)?.cash || []).reduce((t, x) => t + x.montant, 0);
const ligne = (e, id, l) => (cpt(e, id)?.lignes || []).find(x => x.id === l);
const pos = (e, id) => e.positions.find(p => p.id === id);
const dette = (e, id) => e.etabs.flatMap(x => x.dettes || []).find(d => d.id === id);
const mois = (e, m) => e.budget.expenses.find(r => r.month === m);
const releve = (e, d) => e.monthly.find(r => r.date === d);
/* Une photo du gain telle que l'app l'ecrit sur un releve, en centimes. */
const PHOTO_GAIN = { le: '2026-06-30', centimes: 123400, devise: 'EUR', convention: 1, sansBase: 0, ventesEcartees: 0 };
/* Deux participations au nom voisin, sur deux comptes de parts : l'app
   propose de les rapprocher. */
const deuxParticipations = e => {
  for (const [id, l, nom, v] of [['c_pe_a1', 'cs_a1', 'Alpha Fictive', 500], ['c_pe_a2', 'cs_a2', 'ALPHA FICTIVE SAS', 700]]) {
    e.comptes.push({ id, etabId: 'e_pe', type: 'pe', statut: 'ouvert', libelle: 'Parts ' + id, ouvertLe: '2024-01-01', numero: '', notes: '', cash: [],
      lignes: [{ id: 'l_' + id, libelle: nom, valeur: v, classe: 'nonCote', cleSociete: l }] });
  }
  return e;
};
/* Un achat passé déjà noté, tel que l'app l'enregistre (achatNettoye). */
const unAchat = e => { e.purchases = [...(e.purchases || []), { id: 'a_fictif', date: '2025-03-01', name: 'Achat passé fictif', qty: 3, price: 20, currency: 'EUR', note: '', declaree: true }]; return e; };
const CAS = [
  ['create_account', { type: 'livret', libelle: 'Livret fictif 2', etablissement_id: 'e_banque', cash: [{ montant: 1500, affectation: 'precaution' }] }, 'ok', e => { const c = e.comptes.find(x => x.libelle === 'Livret fictif 2'); assert.equal(c.type, 'livret'); assert.equal(c.etabId, 'e_banque'); assert.deepEqual(c.cash.map(x => [x.montant, x.affectation]), [[1500, 'precaution']]); }],
  ['create_account', { type: 'immo', libelle: 'Parking fictif', nouvel_etablissement: 'Parking fictif', ligne_initiale: { valeur: 15000, prix_achat: 12000, usage: 'locative' } }, 'ok', e => { const c = e.comptes.find(x => x.libelle === 'Parking fictif'); assert.equal(c.type, 'immo'); assert.equal(e.etabs.find(x => x.id === c.etabId).nom, 'Parking fictif'); assert.deepEqual([c.lignes.length, c.lignes[0].valeur, c.lignes[0].prixAchat, c.lignes[0].usage], [1, 15000, 12000, 'locative']); }],
  ['create_account', { type: 'inconnu-x', libelle: 'x', etablissement_id: 'e_banque' }, 'valeur'],
  ['update_account', { compte_id: 'c_livret', libelle: 'Livret A fictif', plafond: 22950 }, 'ok', e => { assert.equal(cpt(e, 'c_livret').libelle, 'Livret A fictif'); assert.equal(cpt(e, 'c_livret').plafond, 22950); }],
  ['set_cash_balance', { compte_id: 'c_pea', affectation: 'investir', montant: 1600 }, 'ok', e => assert.equal(part(e, 'c_pea', 'investir').montant, 1600)],
  ['add_cash_part', { compte_id: 'c_courant', affectation: 'projet', montant: 200 }, 'ok', (e, b) => { assert.equal(part(e, 'c_courant', 'projet').montant, 200); assert.equal(part(e, 'c_courant', 'courant').montant, part(b, 'c_courant', 'courant').montant); }],
  ['remove_cash_part', { compte_id: 'c_pea', affectation: 'investir' }, 'ok', e => assert.equal(part(e, 'c_pea', 'investir'), undefined)],
  ['confirm_account_values', { compte_id: 'c_courant' }, 'ok', e => assert.equal(part(e, 'c_courant', 'courant').saisiLe, '2026-12-21')],
  ['archive_account', { compte_id: 'c_livret', motif: 'transfert', vers_compte_id: 'c_courant', vers_affectation: 'courant' }, 'ok', (e, b) => { assert.equal(cpt(e, 'c_livret').statut, 'archive'); assert.equal(part(e, 'c_livret', 'precaution')?.montant ?? 0, 0); assert.equal(part(e, 'c_courant', 'courant').montant, part(b, 'c_courant', 'courant').montant + totalCash(b, 'c_livret')); }],
  ['archive_account', { compte_id: 'c_pea' }, 'valeur'],
  ['restore_account', { compte_id: 'c_vieux' }, 'ok', e => { assert.equal(cpt(e, 'c_vieux').statut, 'ouvert'); assert.equal(cpt(e, 'c_vieux').clotureLe, undefined); }],
  ['delete_account', { compte_id: 'c_vieux' }, 'ok', e => assert.equal(cpt(e, 'c_vieux'), undefined)],
  ['delete_closed_accounts', { compte_ids: ['c_vieux'] }, 'valeur'],
  ['delete_closed_accounts', { compte_ids: ['c_clos'] }, 'ok', e => assert.ok(!(e.accounts || []).some(a => a.id === 'c_clos')), e => { e.accounts = [...(e.accounts || []), { id: 'c_clos', label: 'Ancien compte clos', group: 'cash', broker: 'Banque fictive', legacy: true, type: 'livret' }]; return JSON.parse(JSON.stringify(noyauPour(e).Store.state)); }],
  ['move_positions', { depuis_compte_id: 'c_cto', vers_compte_id: 'c_pea' }, 'valeur'],
  ['move_positions', { depuis_compte_id: 'c_vieux', vers_compte_id: 'c_cto' }, 'ok', (e, b) => { assert.ok(e.positions.filter(p => p.account === 'c_vieux').length === 0); assert.equal(e.positions.filter(p => p.account === 'c_cto').length, b.positions.filter(p => p.account === 'c_cto').length + 1); }, e => { e.positions.push({ id: 'p_vieux', name: 'Titre d’un compte clos', isin: 'XX0000000VX', symbol: '', currency: 'EUR', qty: 3, buyPrice: 10, price: 12, fx: 1, account: 'c_vieux', manual: false, assetClass: 'actions', role: 'satellite' }); const c = e.comptes.find(x => x.id === 'c_vieux'); c.type = 'cto'; return e; }],
  ['add_holding', { compte_id: 'c_pe', libelle: 'Projet fictif 2', valeur: 1000, prix_de_revient: 1000 }, 'ok', e => { const l = cpt(e, 'c_pe').lignes.find(x => x.libelle === 'Projet fictif 2'); assert.deepEqual([l.valeur, l.prixDeRevient], [1000, 1000]); }],
  ['add_holding', { compte_id: 'c_fnc', libelle: 'Part fictive', valeur: 800 }, 'ok', e => assert.equal(cpt(e, 'c_fnc').lignes.find(x => x.libelle === 'Part fictive').estimeLe, '2026-12-21'), e => { e.comptes.push({ id: 'c_fnc', etabId: 'e_banque', type: 'fondsNonCote', statut: 'ouvert', libelle: 'Fonds fictif', ouvertLe: '2024-01-01', numero: '', notes: '', cash: [], lignes: [] }); return e; }],
  ['add_holding', { compte_id: 'c_crowd', libelle: 'Prêt fictif', valeur: 500 }, 'ok', e => assert.ok(!cpt(e, 'c_crowd').lignes.find(x => x.libelle === 'Prêt fictif').estimeLe), e => { e.comptes.push({ id: 'c_crowd', etabId: 'e_banque', type: 'crowdfunding', statut: 'ouvert', libelle: 'Prêts fictifs', ouvertLe: '2024-01-01', numero: '', notes: '', cash: [], lignes: [] }); return e; }],
  ['create_account', { type: 'fondsNonCote', libelle: 'Fonds fictif 2', nouvel_etablissement: 'Plateforme fictive', ligne_initiale: { valeur: 900 } }, 'ok', e => assert.equal(e.comptes.find(x => x.libelle === 'Fonds fictif 2').lignes[0].estimeLe, '2026-12-21')],
  ['update_holding', { compte_id: 'c_pe', ligne_id: 'l_pe', valeur: 2100 }, 'ok', e => assert.equal(ligne(e, 'c_pe', 'l_pe').valeur, 2100)],
  ['update_holding', { compte_id: 'c_immo', ligne_id: 'l_immo', valeur: 125000, surface: 25 }, 'ok', e => { const l = ligne(e, 'c_immo', 'l_immo'); assert.deepEqual([l.valeur, l.surface, l.estimeLe], [125000, 25, '2026-12-21']); }],
  ['delete_holding', { compte_id: 'c_pe', ligne_id: 'l_pe' }, 'ok', e => assert.equal(ligne(e, 'c_pe', 'l_pe'), undefined)],
  ['delete_holding', { compte_id: 'c_immo', ligne_id: 'l_immo' }, 'valeur'],
  ['dispose_holding', { compte_id: 'c_pe', ligne_id: 'l_pe', date: '2026-12-01', produit: 2200, credite_compte_id: 'c_courant', credite_affectation: 'courant' }, 'ok', (e, b) => { assert.equal(cpt(e, 'c_pe').statut, 'archive'); assert.equal(ligne(e, 'c_pe', 'l_pe'), undefined); assert.equal(part(e, 'c_courant', 'courant').montant, part(b, 'c_courant', 'courant').montant + 2200); assert.equal(e.sales.length, b.sales.length + 1); }],
  ['sell_property', { compte_id: 'c_immo', date: '2026-12-01', prix: { l_immo: 130000 }, remboursements: { d_pret: 60000 }, credite_compte_id: 'c_courant', credite_affectation: 'courant' }, 'ok', (e, b) => { assert.equal(cpt(e, 'c_immo').statut, 'archive'); assert.equal(dette(e, 'd_pret'), undefined); assert.equal(part(e, 'c_courant', 'courant').montant, part(b, 'c_courant', 'courant').montant + 130000 - 60000); assert.ok(!e.budget.fixedCharges.some(f => f.creditId === 'd_pret')); }],
  ['update_property_settings', { compte_id: 'c_immo', mois_loues: 11, taux_impot: 30 }, 'ok', e => assert.deepEqual([cpt(e, 'c_immo').moisLoues, cpt(e, 'c_immo').tauxImpot], [11, 30])],
  ['set_availability', { position_id: 'p_or', mobilite: 'differe' }, 'ok', e => assert.equal(pos(e, 'p_or').mobilite, 'differe')],
  ['add_credit', { etablissement_id: 'e_banque', libelle: 'Prêt auto fictif', restant_du: 8000, initial: 12000, mensualite: 250, taux: 3.5 }, 'ok', e => { const d = e.etabs.find(x => x.id === 'e_banque').dettes.find(x => x.libelle === 'Prêt auto fictif'); assert.deepEqual([d.montant, d.initial, d.mensualite, d.taux], [8000, 12000, 250, 3.5]); }],
  ['add_credit', { etablissement_id: 'e_banque', libelle: 'Prêt hors bornes', restant_du: 1e13 }, 'valeur'],
  ['update_credit', { credit_id: 'd_pret', restant_du: 59000 }, 'ok', (e) => assert.deepEqual([dette(e, 'd_pret').montant, dette(e, 'd_pret').mensualite, dette(e, 'd_pret').tauxAssurance], [59000, 450, 0.3]), e => { Object.assign(dette(e, 'd_pret'), { mensualite: 450, tauxAssurance: 0.3 }); return e; }],
  ['update_credit', { credit_id: 'd_pret', restant_du: 59000 }, 'ok', (e, b) => { const d = dette(e, 'd_pret'); assert.equal(d.montant, 59000); assert.equal(d.verifieLe, '2026-12-21'); assert.deepEqual([d.initial, d.taux, d.preteur], [60000, 1.5, 'Banque fictive']); }],
  ['delete_credit', { credit_id: 'd_pret' }, 'ok', e => { assert.equal(dette(e, 'd_pret'), undefined); assert.ok(e.budget.fixedCharges.some(f => f.label === 'Mensualité prêt studio' && f.creditId === undefined)); }],
  ['update_institution', { etablissement_id: 'e_banque', nom: 'Banque fictive 2' }, 'ok', e => assert.equal(e.etabs.find(x => x.id === 'e_banque').nom, 'Banque fictive 2')],
  ['set_default_account', { classe: 'actions', compte_id: 'c_pea' }, 'ok', e => assert.equal(e.meta.comptesParDefaut.titres, 'c_pea')],
  ['add_position', { nom: 'Action fictive 2', compte_id: 'c_cto', classe: 'actions', quantite: 2, prix_de_revient_unitaire: 40, isin: 'FR0000120271' }, 'ok', e => { const p = e.positions.find(x => x.isin === 'FR0000120271'); assert.deepEqual([p.name, p.account, p.qty, p.buyPrice, p.assetClass], ['Action fictive 2', 'c_cto', 2, 40, 'actions']); }],
  ['add_position', { nom: 'ISIN faux', compte_id: 'c_cto', isin: 'FR0000120272', quantite: 1, prix_de_revient_unitaire: 1 }, 'valeur'],
  ['update_position', { position_id: 'p_or', nom: 'Or fictif', role: 'core' }, 'ok', e => assert.deepEqual([pos(e, 'p_or').name, pos(e, 'p_or').role], ['Or fictif', 'core'])],
  ['reclassify_positions', { position_ids: ['p_etf'], nature: 'fonds' }, 'ok', e => assert.equal(pos(e, 'p_etf').nature, 'fonds')],
  ['delete_position', { position_id: 'p_etf' }, 'ok', e => assert.equal(pos(e, 'p_etf'), undefined)],
  ['buy_position', { position_id: 'p_etf', quantite: 10, prix_unitaire: 92, debit: { compte_id: 'c_pea', affectation: 'investir' } }, 'ok', (e, b) => { assert.equal(pos(e, 'p_etf').qty, 110); assert.equal(pos(e, 'p_etf').buyPrice, Math.round((100 * 80 + 10 * 92) / 110 * 1e4) / 1e4); assert.equal(part(e, 'c_pea', 'investir').montant, part(b, 'c_pea', 'investir').montant - 920); }],
  ['sell_position', { position_id: 'p_or', date: '2026-12-15', quantite: 5, prix_unitaire: 66, destination: 'aucune' }, 'ok', (e, b) => { assert.equal(pos(e, 'p_or').qty, 5); const v = e.sales.find(x => !b.sales.some(y => y.id === x.id)); assert.deepEqual([v.qty, v.price, v.gross, v.date], [5, 66, 330, '2026-12-15']); }],
  ['sell_position', { position_id: 'p_or', date: '2026-12-15', quantite: 50, prix_unitaire: 66, destination: 'aucune' }, 'valeur'],
  ['record_past_sale', { date: '2025-06-01', nom: 'Vente passée fictive', montant_brut: 1000, resultat: 150 }, 'ok', (e, b) => { const v = e.sales.find(x => x.name === 'Vente passée fictive'); assert.deepEqual([v.gross, v.realised, v.date], [1000, 150, '2025-06-01']); assert.deepEqual(e.positions, b.positions); }],
  ['update_sale', { vente_id: 's1', nom: 'Action fictive renommée' }, 'ok', e => assert.equal(e.sales.find(x => x.id === 's1').name, 'Action fictive renommée')],
  ['update_sale', { vente_id: 's1', montant_brut: 600 }, 'valeur'],
  ['cancel_sale', { vente_id: 's1' }, 'ok', (e, b) => { assert.equal(e.sales.find(x => x.id === 's1'), undefined); const p = e.positions.find(x => x.isin === 'XX0000000ACT'); assert.deepEqual([p.qty, p.account], [10, 'c_cto']); assert.equal(e.positions.length, b.positions.length + 1); }],
  ['record_past_purchase', { date: '2025-03-01', nom: 'Achat passé fictif', quantite: 3, prix_unitaire: 20, devise: 'EUR' }, 'ok', e => { const x = e.purchases.find(y => y.name === 'Achat passé fictif'); assert.deepEqual([x.qty, x.price, x.currency, x.date], [3, 20, 'EUR', '2025-03-01']); }],
  ['update_purchase', { achat_id: 'inconnu', nom: 'x' }, 'reference'],
  ['update_purchase', { achat_id: 'a_fictif', quantite: 4, note: 'corrigé' }, 'ok', e => { const x = e.purchases.find(y => y.id === 'a_fictif'); assert.deepEqual([x.qty, x.price, x.note], [4, 20, 'corrigé']); }, unAchat],
  ['remove_purchase', { achat_id: 'inconnu' }, 'reference'],
  ['remove_purchase', { achat_id: 'a_fictif' }, 'ok', e => assert.ok(!(e.purchases || []).some(y => y.id === 'a_fictif')), unAchat],
  ['set_month_expenses', { mois: '2026-10', montants: { Voyages: 800 }, mode: 'remplacer', note: 'Vacances fictives' }, 'ok', e => { const m = mois(e, '2026-10-01'); assert.deepEqual(m.v, { Voyages: 800 }); assert.equal(m.note, 'Vacances fictives'); }],
  ['clear_month_expenses', { mois: '2026-01' }, 'ok', e => { const m = mois(e, '2026-01-01'); assert.deepEqual(m ? Object.keys(m.v || {}) : [], []); }],
  ['set_monthly_spending_goal', { montant: 1800 }, 'ok', e => assert.equal(e.budget.monthlyTarget, 1800)],
  ['add_expense_category', { nom: 'Courses' }, 'valeur'],
  ['add_expense_category', { nom: 'Loisirs fictifs' }, 'ok', (e, b) => { assert.equal(e.budget.categories.length, b.budget.categories.length + 1); assert.ok(e.budget.categories.includes('Loisirs fictifs')); }],
  ['rename_expense_category', { nom: 'Divers', nouveau_nom: 'Autres' }, 'ok', e => { assert.ok(e.budget.categories.includes('Autres') && !e.budget.categories.includes('Divers')); assert.equal(mois(e, '2026-04-01').v.Autres, 60); assert.ok(Object.values(e.budget.reglesImport).includes('Autres') && !Object.values(e.budget.reglesImport).includes('Divers')); }],
  ['move_expense_category', { nom: 'Voyages', sens: 'monter' }, 'ok', e => assert.deepEqual(e.budget.categories, ['Courses', 'Voyages', 'Restaurants', 'Divers'])],
  ['retire_expense_category', { nom: 'Voyages' }, 'ok', e => assert.ok(e.budget.retirees.includes('Voyages') && e.budget.categories.includes('Voyages'))],
  ['restore_expense_category', { nom: 'Voyages' }, 'sans_effet'],
  ['restore_expense_category', { nom: 'Voyages' }, 'ok', e => { assert.ok(!e.budget.retirees.includes('Voyages')); assert.ok(e.budget.categories.includes('Voyages')); }, e => { e.budget.retirees.push('Voyages'); return e; }],
  ['delete_expense_category', { nom: 'Divers' }, 'ok', e => { assert.ok(!e.budget.categories.includes('Divers')); assert.equal(mois(e, '2026-04-01').v.Divers, undefined); assert.ok(!Object.values(e.budget.reglesImport).includes('Divers')); assert.equal(e.budget.reglesImport['CB SUPERMARCHE FICTIF'], 'Courses'); }],
  ['set_expense_detail', { mode: 'une_seule_case' }, 'ok', e => { assert.ok(e.budget.categories.includes('Tout confondu')); for (const c of ['Courses', 'Restaurants', 'Voyages', 'Divers']) assert.ok(e.budget.retirees.includes(c)); }],
  ['add_income', { libelle: 'Loyer studio', montant: 600, bien_id: 'c_immo' }, 'ok', e => assert.deepEqual(e.budget.income.at(-1), { label: 'Loyer studio', amount: 600, period: 'mois', bienId: 'c_immo' })],
  ['update_income', { rang: 0, libelle_actuel: 'Salaire', montant: 3600 }, 'ok', e => assert.deepEqual([e.budget.income[0].label, e.budget.income[0].amount], ['Salaire', 3600])],
  ['remove_income', { rang: 1, libelle_actuel: 'Prime annuelle' }, 'ok', e => assert.deepEqual(e.budget.income.map(x => x.label), ['Salaire'])],
  ['add_fixed_charge', { libelle: 'Électricité', montant: 80, organisme: 'Fournisseur fictif', parts: { k1: 40 } }, 'ok', e => { const f = e.budget.fixedCharges.find(x => x.label === 'Électricité'); assert.deepEqual([f.amount, f.provider, f.shares], [80, 'Fournisseur fictif', { k1: 40 }]); }],
  ['add_fixed_charge', { libelle: 'Trop partagé', montant: 80, parts: { k1: 100 } }, 'valeur'],
  ['update_fixed_charge', { rang: 0, libelle_actuel: 'Loyer', montant: 950 }, 'ok', e => assert.equal(e.budget.fixedCharges[0].amount, 950)],
  ['remove_fixed_charge', { rang: 1, libelle_actuel: 'Assurance habitation' }, 'ok', e => assert.ok(!e.budget.fixedCharges.some(f => f.label === 'Assurance habitation'))],
  ['remove_household_member', { personne_id: 'k1', effacer_parts: false }, 'ok', e => { assert.equal(e.budget.contributors.length, 0); assert.deepEqual(e.budget.fixedCharges[0].shares, { k1: 450 }); }, e => { e.budget.fixedCharges[0].shares = { k1: 450 }; return e; }],
  ['remove_household_member', { personne_id: 'k1' }, 'ok', e => { assert.equal(e.budget.contributors.length, 0); assert.deepEqual(e.budget.fixedCharges[0].shares, {}); }, e => { e.budget.fixedCharges[0].shares = { k1: 450 }; return e; }],
  ['add_one_off_flow', { sens: 'sortie', libelle: 'Voiture fictive', montant: 9000, date: '2026-09-01' }, 'ok', e => { const f = e.budget.apports.find(x => x.libelle === 'Voiture fictive'); assert.deepEqual([f.montant, f.date], [-9000, '2026-09-01']); }],
  ['update_one_off_flow', { flux_id: 'a1', montant: 5500 }, 'ok', e => assert.equal(e.budget.apports.find(x => x.id === 'a1').montant, 5500)],
  ['update_one_off_flow', { flux_id: 'a1', supprimer: true }, 'ok', e => assert.equal(e.budget.apports.find(x => x.id === 'a1'), undefined)],
  ['set_monthly_statement', { releve: '2026-12', montants: { c_courant: 3100, c_livret: 8000 }, commentaire: 'Relevé fictif' }, 'ok', e => { const r = releve(e, '2026-12-01'); assert.deepEqual([r.v.c_courant, r.v.c_livret, r.comment], [3100, 8000, 'Relevé fictif']); }],
  ['set_monthly_statement', { releve: '2026-06-30', montants: { c_courant: 2850 } }, 'ok', (e, b) => { assert.equal(releve(e, '2026-06-30').v.c_courant, 2850); assert.equal(releve(e, '2026-06-30').v.c_livret, releve(b, '2026-06-30').v.c_livret); }],
  ['clear_monthly_statement', { date: '2026-06-30' }, 'ok', e => assert.equal(releve(e, '2026-06-30'), undefined)],
  /* Le gain de Marches qu'un releve pris dans l'app garde sur sa ligne : une
     correction par le connecteur le laisse tel quel ; il part avec un releve
     que la correction vide, ou qu'on efface. */
  ['set_monthly_statement', { releve: '2026-06-30', montants: { c_courant: 2860 }, commentaire: 'Correction fictive' }, 'ok', e => { assert.equal(releve(e, '2026-06-30').v.c_courant, 2860); assert.deepEqual(releve(e, '2026-06-30').gainMarches, PHOTO_GAIN); }, e => { releve(e, '2026-06-30').gainMarches = { ...PHOTO_GAIN }; return e; }],
  ['set_monthly_statement', { releve: '2026-06-30', montants: { c_courant: null, c_livret: null, c_pea: null, c_cto: null, c_immo: null, c_pe: null }, dettes: 0 }, 'ok', e => { const r = releve(e, '2026-06-30'); assert.ok(r, 'la ligne reste'); assert.deepEqual(r.v, {}); assert.equal('gainMarches' in r, false); }, e => { releve(e, '2026-06-30').gainMarches = { ...PHOTO_GAIN }; return e; }],
  ['clear_monthly_statement', { date: '2026-10-01' }, 'ok', e => { const r = releve(e, '2026-10-01'); assert.ok(r, 'la ligne du calendrier reste'); assert.deepEqual(r.v, {}); assert.equal('gainMarches' in r, false); }, e => { e.monthly.push({ date: '2026-10-01', comment: '', v: { c_courant: 2900 }, gainMarches: { ...PHOTO_GAIN, le: '2026-10-12' } }); e.monthly.sort((x, y) => x.date.localeCompare(y.date)); return e; }],
  ['set_wealth_goal', { montant: 400000, annee: 2040, depart: 'aujourdhui' }, 'ok', e => assert.deepEqual([e.meta.objective, e.meta.objectiveYear, e.meta.objectifDepart.date], [400000, 2040, '2026-12-21'])],
  ['set_projection_settings', { rendement_marche: 7, inflation: 2, horizon: 25, versement_mensuel: 'budget' }, 'ok', e => assert.deepEqual([e.meta.projRate, e.meta.projHorizon, e.meta.projScenario], [7, 25, 'perso'])],
  ['set_projection_settings', { scenario: 'prudent', rendement_marche: 5 }, 'valeur'],
  ['set_allocation_targets', { cibles: { actions: 60, cashToInvest: 10 } }, 'ok', e => assert.deepEqual([e.targets.classes.actions, e.targets.cashToInvest], [60, 10])],
  ['update_allocation_class', { action: 'decouper', classe: 'actions' }, 'ok', e => assert.deepEqual(e.targets.classes.actions, { core: 70, satellite: 0 })],
  ['update_allocation_class', { action: 'exclure', classe: 'crypto' }, 'ok', e => { assert.ok(e.targets.exclues.includes('crypto')); assert.equal(e.targets.classes.crypto, 0); }],
  ['update_allocation_class', { action: 'reintegrer', classe: 'crypto' }, 'sans_effet'],
  ['apply_allocation_model', { modele: 'actions80' }, 'ok', e => assert.deepEqual(e.targets.classes, { actions: 80, obligations: 20 })],
  ['keep_initial_targets', {}, 'ok', e => assert.equal(e.targets.origineRevue, true)],
  ['update_company', { societe_id: 'soc_inconnue', nom: 'x' }, 'reference'],
  ['update_company', { societe_id: 'soc_a', nom: 'Société fictive renommée' }, 'ok', e => { assert.equal(e.societes.find(x => x.id === 'soc_a').nom, 'Société fictive renommée'); assert.equal(e.comptes.find(c => c.id === 'c_pe_a1').lignes[0].societeId, 'soc_a'); }, e => { deuxParticipations(e); e.societes = [...(e.societes || []), { id: 'soc_a', nom: 'Société fictive A' }]; e.comptes.find(c => c.id === 'c_pe_a1').lignes[0].societeId = 'soc_a'; return e; }],
  ['resolve_company_match', { entite_a: 'l:x', entite_b: 'l:y', reponse: 'ecarter' }, 'reference'],
  ['resolve_company_match', { entite_a: 'l:cs_a1', entite_b: 'l:cs_a2', reponse: 'regrouper', nom: 'Alpha fictive' }, 'ok', e => { const ls = e.comptes.flatMap(c => c.lignes || []).filter(l => /alpha/i.test(l.libelle)); assert.equal(ls.length, 2); assert.ok(ls[0].societeId && ls[0].societeId === ls[1].societeId); assert.equal(e.societes.find(x => x.id === ls[0].societeId).nom, 'Alpha fictive'); assert.deepEqual(noyauPour(e).suggestionsRapprochement(), []); }, deuxParticipations],
  ['resolve_company_match', { entite_a: 'l:cs_a1', entite_b: 'l:cs_a2', reponse: 'ecarter' }, 'ok', e => { const ls = e.comptes.flatMap(c => c.lignes || []).filter(l => /alpha/i.test(l.libelle)); assert.ok(ls.every(l => !l.societeId)); assert.deepEqual(noyauPour(e).suggestionsRapprochement(), []); }, deuxParticipations],
  ['resolve_company_match', { entite_a: 'l:cs_a1', entite_b: 'l:cs_a1', reponse: 'regrouper' }, 'valeur', null, deuxParticipations],
  ['resolve_company_match', { entite_a: 'l:cs_a1', entite_b: 'l:cs_a1', reponse: 'ecarter' }, 'valeur', null, deuxParticipations],
  ['resolve_company_match', { entite_a: 'l:cs_a2', entite_b: 'l:cs_a1', reponse: 'ecarter' }, 'ok', e => assert.deepEqual(noyauPour(e).suggestionsRapprochement(), []), deuxParticipations],
  ['resolve_company_match', { entite_a: 'l:cs_a1', entite_b: 'l:cs_a2', reponse: 'regrouper' }, 'reference', null, e => { deuxParticipations(e); e.comptes.find(c => c.id === 'c_pe_a2').lignes[0].libelle = 'Beta Fictive'; return e; }],
  ['set_reminders', { action: 'reafficher_alertes' }, 'sans_effet'],
  ['set_reminders', { action: 'reafficher_alertes' }, 'ok', e => assert.deepEqual(e.meta.notifsMasquees, []), e => { e.meta.notifsMasquees = ['warn:une-alerte', 'charges']; return e; }],
  ['set_reminders', { action: 'reafficher_alerte', cle: 'charges' }, 'ok', e => assert.deepEqual(e.meta.notifsMasquees, ['warn:une-alerte']), e => { e.meta.notifsMasquees = ['warn:une-alerte', 'charges']; return e; }],
  ['set_reminders', { action: 'declarer_etape', etape: 'charges' }, 'ok', e => assert.ok(e.meta.notifsMasquees.includes('charges'))],
  ['set_reminders', { action: 'fermer_demarrage' }, 'ok', e => assert.ok(e.meta.notifsMasquees.includes('demarrage-fini'))],
  ['set_preferences', { jour_rappel: 5, familles_alertes: { cours: false }, place_cotation: '.AS' }, 'ok', e => assert.deepEqual([e.meta.jourRappel, e.meta.preferredExchange, e.meta.notifsReglages.cours], [5, '.AS', false])],
  ['set_preferences', { devise: 'USD' }, 'ok', e => assert.equal(e.meta.devise, 'USD')],
  ['set_preferences', { masquer_a_retenir: true, replier_a_retenir: true }, 'ok', e => assert.deepEqual([e.meta.retenirMasquee, e.meta.retenirReplie], [true, true])],
  /* Les points a retenir ferment la page par defaut : la carte qui les precede descend d'un cran et passe apres eux. */
  ['set_page_layout', { page: 'apercu', action: 'descendre', carte: 'objectif' }, 'ok', e => assert.deepEqual(e.meta.apercu.ordre.slice(-2), ['retenir', 'objectif'])],
  ['set_page_layout', { page: 'marches', action: 'masquer', carte: 'achats' }, 'ok', e => assert.deepEqual(e.meta.marches.masquees, ['achats'])],
  ['set_page_layout', { page: 'apercu', action: 'retablir' }, 'sans_effet'],
  ['set_page_layout', { page: 'apercu', action: 'monter', carte: 'inconnue' }, 'reference'],
  ['set_reminders', { action: 'reafficher_alerte', cle: 'warn:inexistante' }, 'reference'],
];

test('chaque opération publique est couverte au moins une fois', () => {
  const couvertes = new Set(CAS.map(c => c[0]));
  const manquantes = OPERATIONS_PUBLIQUES.map(d => d.nom).filter(n => !couvertes.has(n));
  assert.deepEqual(manquantes, []);
});

test('chaque opération publique réussit au moins une fois, effet vérifié', () => {
  const sansSucces = OPERATIONS_PUBLIQUES.map(d => d.nom).filter(n => !CAS.some(c => c[0] === n && c[2] === 'ok' && typeof c[3] === 'function'));
  assert.deepEqual(sansSucces, []);
});

for (const [nom, args, attendu, verifier, preparer] of CAS) {
  test(`${nom} ${JSON.stringify(args).slice(0, 80)} → ${attendu}${preparer ? ' (état préparé)' : ''}`, async () => {
    const def = REGISTRE.get(nom);
    const a = def.entree.parse(args);
    const avant = preparer ? preparer(structuredClone(etat)) : etat;
    let obtenu;
    let c;
    try {
      c = calculer(REGISTRE, avant, [{ nom, args: a }], { instant: INSTANT, id: ID });
      assert.ok(c.entrees.length > 0);
      /* L'etat produit se relit par le modele de l'app (noyauPour l'a fait dans calculer). */
      assert.ok(Array.isArray(c.apres.positions) && Array.isArray(c.apres.monthly));
      obtenu = 'ok';
    } catch (e) {
      if (!(e instanceof ErreurOperation)) throw e;
      obtenu = e.code;
      if (!attendu.split('|').includes(obtenu)) assert.fail(`${obtenu} : ${e.message}`);
    }
    assert.ok(attendu.split('|').includes(obtenu), `obtenu ${obtenu}`);
    if (c && verifier) verifier(c.apres, avant);
    if (attendu === 'ok' && !verifier) assert.fail(`${nom} : succès sans vérification métier`);
    if (c) {
      /* Rien de prive dans ce que l'IA recoit : ni note, ni numero, ni
         reference d'ordre, ni personne du partage (nom ou identifiant). */
      const vue = await vueIA(c);
      assert.ok(!vue.includes(SENTINELLE), `${nom} : un champ privé sort vers l'IA`);
      assert.ok(!vue.includes('⟦') && !/"k1"|k1›|› k1|personne:k1/.test(vue), `${nom} : une personne du partage sort vers l'IA`);
    }
  });
}

/* --- enchainements : l'objet cree par une operation, repris par la suivante */

function enchainer(depart, etapes) {
  let courant = depart;
  const crees = [];
  etapes.forEach(([nom, args], k) => {
    const a = REGISTRE.get(nom).entree.parse(typeof args === 'function' ? args(crees) : args);
    const c = calculer(REGISTRE, courant, [{ nom, args: a }], { instant: INSTANT + k * 1000, id: `ch_${String(k).padStart(2, '0')}112233445566778899aabb` });
    crees.push(...c.crees);
    courant = c.apres;
  });
  return { etat: courant, crees };
}

test('deux ventes dans un même lot ont deux identifiants distincts, connus dès l’aperçu', () => {
  const c = calculer(REGISTRE, etat, [
    { nom: 'record_past_sale', args: REGISTRE.get('record_past_sale').entree.parse({ date: '2025-06-01', nom: 'Vente A', montant_brut: 100, resultat: 10 }) },
    { nom: 'record_past_sale', args: REGISTRE.get('record_past_sale').entree.parse({ date: '2025-06-02', nom: 'Vente B', montant_brut: 200, resultat: 20 }) },
  ], { instant: INSTANT, id: ID });
  const ids = c.crees.map(x => x.vente_id);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(c.apres.sales.filter(s => ids.includes(s.id)).map(s => s.name).sort(), ['Vente A', 'Vente B']);
  /* Recalculé à la validation : mêmes identifiants. */
  const d = calculer(REGISTRE, etat, [
    { nom: 'record_past_sale', args: REGISTRE.get('record_past_sale').entree.parse({ date: '2025-06-01', nom: 'Vente A', montant_brut: 100, resultat: 10 }) },
    { nom: 'record_past_sale', args: REGISTRE.get('record_past_sale').entree.parse({ date: '2025-06-02', nom: 'Vente B', montant_brut: 200, resultat: 20 }) },
  ], { instant: INSTANT, id: ID });
  assert.deepEqual(d.crees, c.crees);
});

test('achat passé : noter, corriger, retirer', () => {
  const { etat: e, crees } = enchainer(etat, [
    ['record_past_purchase', { date: '2025-03-01', nom: 'Achat passé fictif', quantite: 3, prix_unitaire: 20, devise: 'EUR' }],
    ['update_purchase', c => ({ achat_id: c[0].achat_id, quantite: 4, note: 'corrigé' })],
  ]);
  const x = e.purchases.find(p => p.id === crees[0].achat_id);
  assert.equal(x.qty, 4);
  const { etat: f } = enchainer(e, [['remove_purchase', { achat_id: crees[0].achat_id }]]);
  assert.equal((f.purchases || []).some(p => p.id === crees[0].achat_id), false);
});

test('sociétés : rattacher deux participations, renommer, fusionner', () => {
  const { etat: e, crees } = enchainer(etat, [
    ['create_account', { type: 'pe', libelle: 'Parts fictives', etablissement_id: 'e_pe', ligne_initiale: { libelle: 'Part A', valeur: 1000, prix_de_revient: 800 } }],
    ['add_holding', c => ({ compte_id: c[0].compte_id, libelle: 'Part B', valeur: 500 })],
  ]);
  const compte = e.comptes.find(c => c.id === crees[0].compte_id);
  const [la, lb] = compte.lignes.map(l => l.id);
  const { etat: f } = enchainer(e, [
    ['update_holding', { compte_id: compte.id, ligne_id: la, nouvelle_societe: 'Société fictive A' }],
    ['update_holding', { compte_id: compte.id, ligne_id: lb, nouvelle_societe: 'Société fictive B' }],
  ]);
  assert.equal(f.societes.length, 2);
  const [sa, sb] = f.societes.map(x => x.id);
  assert.notEqual(sa, sb);
  const { etat: g } = enchainer(f, [['update_company', { societe_id: sa, nom: 'Société fictive renommée' }]]);
  assert.equal(g.societes.find(x => x.id === sa).nom, 'Société fictive renommée');
  const { etat: h } = enchainer(g, [['update_company', { societe_id: sa, absorber_societe_id: sb }]]);
  assert.deepEqual(h.societes.map(x => x.id), [sa]);
  assert.ok(h.comptes.find(c => c.id === compte.id).lignes.every(l => l.societeId === sa));
});

test('compte clos (sans fiche) : retiré, les relevés gardent leur total ; un compte archivé est refusé', () => {
  const depart = structuredClone(etat);
  depart.accounts = [...(depart.accounts || []), { id: 'c_clos', label: 'Ancien compte clos', group: 'cash', broker: 'Banque fictive', legacy: true, type: 'livret' }];
  const releve = depart.monthly.find(r => r.v && Object.keys(r.v).length);
  releve.v.c_clos = 1234.56;
  const migre = JSON.parse(JSON.stringify(noyauPour(depart).Store.state));
  const N0 = noyauPour(migre);
  assert.deepEqual(N0.comptesAnciens().clos.map(x => x.id), ['c_clos']);
  const total = r => Math.round(N0.rowTotal(r) * 100) / 100;
  const totaux = Object.fromEntries(N0.Store.state.monthly.map(r => [r.date, total(r)]));
  const { etat: e } = enchainer(migre, [['delete_closed_accounts', { compte_ids: ['c_clos'] }]]);
  const N1 = noyauPour(e);
  assert.deepEqual(N1.comptesAnciens().clos, []);
  assert.ok(!(e.accounts || []).some(a => a.id === 'c_clos'));
  for (const r of N1.Store.state.monthly) assert.equal(Math.round(N1.rowTotal(r) * 100) / 100, totaux[r.date], `total du relevé ${r.date}`);
  /* Le compte archivé, lui, se rouvre : il n'est pas un compte clos. */
  assert.throws(() => enchainer(migre, [['delete_closed_accounts', { compte_ids: ['c_clos', 'c_vieux'] }]]), x => x.code === 'valeur');
});

test('une SCPI comme un bien : sa ligne ne se supprime pas (céder ou archiver)', () => {
  const { etat: e, crees } = enchainer(etat, [['create_account', { type: 'scpi', libelle: 'SCPI fictive', nouvel_etablissement: 'Gestion fictive', ligne_initiale: { valeur: 10000, parts: 50 } }]]);
  const id = crees[0].compte_id;
  const ligne = e.comptes.find(c => c.id === id).lignes[0].id;
  assert.throws(() => enchainer(e, [['delete_holding', { compte_id: id, ligne_id: ligne }]]), x => x.code === 'valeur');
});

/* Un lot rend le même état que les mêmes actions faites l'une après l'autre
   (chaque action relit les comptes, comme l'app après chaque enregistrement). */
function memeQueLaSuite(depart, etapes, choisir) {
  const enLot = calculer(REGISTRE, depart, etapes.map(([nom, args]) => ({ nom, args: REGISTRE.get(nom).entree.parse(args) })), { instant: INSTANT, id: ID }).apres;
  let courant = depart;
  for (const [nom, args] of etapes) courant = calculer(REGISTRE, courant, [{ nom, args: REGISTRE.get(nom).entree.parse(args) }], { instant: INSTANT, id: ID }).apres;
  assert.deepEqual(choisir(enLot), choisir(courant));
  return enLot;
}

test('lot : un changement de type puis un relevé ventile le relevé selon la nouvelle poche', () => {
  /* Un compte sans avoirs ventile son relevé par la poche de son type. */
  const { etat: e0, crees } = enchainer(etat, [['create_account', { type: 'livret', libelle: 'Livret vide', etablissement_id: 'e_banque' }]]);
  const id = crees[0].compte_id;
  const ligne = e => e.monthly.find(r => String(r.date).startsWith('2026-12'));
  const e = memeQueLaSuite(e0, [
    ['update_account', { compte_id: id, type: 'pea' }],
    ['set_monthly_statement', { releve: '2026-12', montants: { c_courant: 3000, [id]: 500 } }],
  ], ligne);
  assert.deepEqual(ligne(e).parts[id], { bourse: 500 }, 'la poche du nouveau type, pas celle d’avant');
});

test('lot : un compte créé puis son relevé, dans le même changement', () => {
  const creation = ['create_account', { type: 'livret', libelle: 'Livret fictif 3', etablissement_id: 'e_banque', cash: [{ montant: 500, affectation: 'precaution' }] }];
  const id = calculer(REGISTRE, etat, [{ nom: creation[0], args: REGISTRE.get(creation[0]).entree.parse(creation[1]) }], { instant: INSTANT, id: ID }).crees[0].compte_id;
  const ligne = e => e.monthly.find(r => String(r.date).startsWith('2026-12'));
  const e = memeQueLaSuite(etat, [creation, ['set_monthly_statement', { releve: '2026-12', montants: { c_courant: 3000, [id]: 500 } }]], ligne);
  assert.deepEqual(ligne(e).parts[id], { cash: 500 }, 'le nouveau compte est ventilé dans le relevé');
});

test('saisies effectives : une seule date pour un bien ou un placement, refus plutôt qu’oubli', () => {
  const { etat: e1, crees: c1 } = enchainer(etat, [['create_account', { type: 'crowdfunding', libelle: 'Prêt fictif', nouvel_etablissement: 'Plateforme fictive 2', ligne_initiale: { valeur: 1000, date_acquisition: '2024-05-01' } }]]);
  const p = e1.comptes.find(c => c.id === c1[0].compte_id);
  assert.equal(p.ouvertLe, '2024-05-01');
  assert.equal(p.lignes[0].dateAcquisition, '2024-05-01');
  const { etat: e2, crees: c2 } = enchainer(etat, [['create_account', { type: 'immo', libelle: 'Garage fictif', nouvel_etablissement: 'Garage fictif', ligne_initiale: { valeur: 20000, date_acquisition: '2023-03-01' } }]]);
  const g = e2.comptes.find(c => c.id === c2[0].compte_id);
  assert.equal(g.ouvertLe, '2023-03-01');
  assert.equal(g.lignes[0].dateAcquisition, '2023-03-01');
  assert.throws(() => enchainer(etat, [['create_account', { type: 'immo', libelle: 'x', nouvel_etablissement: 'x', ouvert_le: '2023-01-01', ligne_initiale: { valeur: 1, date_acquisition: '2023-03-01' } }]]), x => x.code === 'valeur');
});

test('vente notée : le taux seul garde la devise étrangère, un effacement ne ramène pas l’ancienne valeur', () => {
  const { etat: e0, crees } = enchainer(etat, [['record_past_sale', { date: '2026-05-02', nom: 'Action fictive US', montant_brut: 1000, resultat: 100 }]]);
  const id = crees[0].vente_id;
  /* En devise de base : un change donné seul est refusé. */
  assert.throws(() => enchainer(e0, [['update_sale', { vente_id: id, change: 1.1 }]]), x => x.code === 'valeur');
  const { etat: e1 } = enchainer(e0, [['update_sale', { vente_id: id, devise_origine: 'USD', montant_origine: 1100, change: 1.1, change_date: '2026-05-02' }]]);
  const v1 = e1.sales.find(v => v.id === id);
  assert.equal(v1.currency, 'USD');
  const { etat: e2 } = enchainer(e1, [['update_sale', { vente_id: id, change: 1.2, change_date: '2026-05-03' }]]);
  const v2 = e2.sales.find(v => v.id === id);
  assert.equal(v2.currency, 'USD');
  assert.equal(v2.fxSell, 1.2);
  assert.equal(v2.grossOriginal, 1100);
  const { etat: e3 } = enchainer(e2, [['update_sale', { vente_id: id, montant_origine: null }]]);
  const v3 = e3.sales.find(v => v.id === id);
  assert.equal(v3.currency, 'USD');
  assert.equal(v3.grossOriginal ?? null, null, 'effacé, pas remplacé par l’ancienne valeur');
});

test('titres d’un compte archivé : déplacés vers un compte ouvert', () => {
  const depart = structuredClone(etat);
  const vieux = depart.comptes.find(c => c.id === 'c_vieux');
  assert.equal(vieux.statut, 'archive');
  depart.positions.push({ ...structuredClone(depart.positions.find(p => p.id === 'p_or')), id: 'p_vieux', account: 'c_vieux', compteId: 'c_vieux' });
  const migre = JSON.parse(JSON.stringify(noyauPour(depart).Store.state));
  const { etat: e } = enchainer(migre, [['move_positions', { depuis_compte_id: 'c_vieux', vers_compte_id: 'c_cto' }]]);
  const p = e.positions.find(x => x.id === 'p_vieux');
  assert.equal(p.account, 'c_cto');
});

/* --- l'annulation remet chaque element a sa place ---------------------- */

test('annulation : les éléments retirés reviennent à leur rang, les tables datées restent dans l’ordre', async () => {
  const { differences, appliquerInverse, copieJson } = await import('../src/ecriture/diff.js');
  const aller = (avant, apres) => {
    const x = copieJson(apres);
    const r = appliquerInverse(x, differences(avant, apres));
    assert.ok(r.ok, r.conflits?.join(' ; '));
    assert.deepEqual(x, avant);
  };
  const L = ids => ids.map(id => ({ id }));
  aller({ comptes: L(['a', 'b', 'c', 'd', 'e', 'f']) }, { comptes: L(['a', 'b', 'e', 'f']) });
  aller({ comptes: L(['a', 'b', 'c', 'd', 'e', 'f']) }, { comptes: L(['a', 'c', 'e']) });
  aller({ comptes: L(['a', 'b', 'c']) }, { comptes: L(['c']) });
  const M = ds => ds.map(date => ({ date, v: {} }));
  aller({ monthly: M(['2026-01-15', '2026-02-15', '2026-03-01', '2026-04-01']) }, { monthly: M(['2026-03-01']) });
  aller({ budget: { expenses: ['2026-01-01', '2026-02-01', '2026-03-01'].map(month => ({ month, note: '', v: {} })) } },
    { budget: { expenses: [{ month: '2026-02-01', note: '', v: {} }] } });
  /* Une table datée que l'utilisateur a laissée hors d'ordre n'est pas retriée. */
  aller({ monthly: M(['2026-03-01', '2026-01-15', '2026-02-15']) }, { monthly: M(['2026-03-01']) });
  /* L'app a ajouté un relevé plus ancien depuis : les rangs notés sont décalés, le tri remet l'ordre. */
  const avant = { monthly: M(['2026-01-15', '2026-02-15', '2026-03-01', '2026-04-01']) };
  const apres = { monthly: M(['2026-01-15', '2026-04-01']) };
  const entrees = differences(avant, apres);
  const actuel = { monthly: M(['2025-12-01', '2026-01-15', '2026-04-01']) };
  assert.ok(appliquerInverse(actuel, entrees).ok);
  assert.deepEqual(actuel.monthly.map(r => r.date), ['2025-12-01', '2026-01-15', '2026-02-15', '2026-03-01', '2026-04-01']);
});

test('les règles d’import ajoutées, retirées ou remplacées d’un bloc ne sortent pas vers l’IA', async () => {
  const { differences, ancrerTableaux } = await import('../src/ecriture/diff.js');
  const sans = structuredClone(etat);
  delete sans.budget.reglesImport;
  const autre = structuredClone(etat);
  autre.budget.reglesImport = { ['VIR ' + SENTINELLE + '-autre']: 'Voyages' };
  for (const [a, b] of [[sans, etat], [etat, sans], [etat, autre]]) {
    const Navant = noyauPour(structuredClone(a)), Napres = noyauPour(structuredClone(b));
    const c = { entrees: ancrerTableaux(differences(a, b), b), Navant, Napres, resumes: [], crees: [] };
    assert.ok(c.entrees.length > 0);
    const vue = await vueIA(c);
    assert.ok(!vue.includes(SENTINELLE) && !vue.includes('PRLV') && !vue.includes('VIR ') && !vue.includes('SUPERMARCHE'), vue.slice(0, 600));
  }
});
