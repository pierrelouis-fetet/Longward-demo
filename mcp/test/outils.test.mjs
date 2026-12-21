/* Ce que chaque outil de lecture rend, sur des cas choisis : une absence
   reste une absence, une quantite garde sa precision, un total se retrouve
   dans son detail, un perimetre se dit. Jeux entierement fictifs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executerLecture } from '../src/outils-lecture.js';
import { noyauPour, nouveauNoyau, preparerNoyau } from '../src/calculs.js';
import { ErreurEtat } from '../src/etat.js';
import { etatFictif } from './donnees/etat-fictif.mjs';
import { etatCasLimites, ANNEE_SUIVANTE } from './donnees/jeux.mjs';

function envAvec(etat) {
  const texte = JSON.stringify(etat);
  return { ETAT_CLE: 'state:default', WEALTH: { async getWithMetadata(cle) { return cle === 'state:default' ? { value: texte, metadata: { revision: 'r-test' } } : { value: null, metadata: null }; } } };
}
const lire = (nom, args = {}, etat = etatCasLimites()) => executerLecture(nom, args, envAvec(etat));

test('positions : une absence reste null, une quantite infime garde sa precision', async () => {
  const p = await lire('get_positions');
  const par = Object.fromEntries(p.positions.map(x => [x.id, x]));
  assert.equal(par.p_micro.quantite, 0.000123);
  assert.equal(par.p_micro.valeur, 4.92);
  assert.equal(par.p_micro.investi, 3.69);
  assert.equal(par.p_micro.plus_value, 1.23);
  /* Sans prix de revient : ni investi, ni plus-value, ni pourcentage ; pas zero. */
  for (const cle of ['prix_de_revient_unitaire', 'investi', 'plus_value', 'plus_value_pct']) assert.equal(par.p_sans[cle], null, cle);
  assert.equal(par.p_sans.valeur, 100);
  /* Saisie a la main : la valeur et l'investi saisis, aucune quantite ni cours. */
  assert.equal(par.p_man.saisie_manuelle, true);
  assert.equal(par.p_man.quantite, null);
  assert.equal(par.p_man.cours, null);
  assert.equal(par.p_man.prix_de_revient_unitaire, null);
  assert.equal(par.p_man.valeur, 300);
  assert.equal(par.p_man.investi, 250);
  const s = p.synthese_portefeuille_cote;
  assert.equal(s.lignes_sans_prix_de_revient, 1);
  assert.equal(s.valeur_sans_prix_de_revient, 100);
  assert.equal(p.cours_au, new Date(1766300000 * 1000).toISOString());
});

test('non cote : l inventaire garde les lignes sans prix paye, la performance reprend latentNonCote', async () => {
  const p = await lire('get_positions');
  const art = p.non_cotes.find(x => x.nom === 'Part sans prix fictive');
  assert.ok(art);
  assert.equal(art.valeur, 500);
  assert.equal(art.investi, null);
  assert.equal(art.plus_value, null);
  const perf = await lire('get_performance');
  const N = noyauPour(etatCasLimites());
  const nc = N.latentNonCote();
  assert.equal(perf.non_cote.valeur, nc.value);
  assert.equal(perf.non_cote.investi, nc.invested);
  assert.equal(perf.non_cote.plus_value, nc.pnl);
  assert.deepEqual([perf.non_cote.valeur, perf.non_cote.investi, perf.non_cote.plus_value], [122000, 112500, 9500]);
});

test('historique : chaque point a ses huit poches, dont la somme vaut le brut ; la photo du jour est entiere', async () => {
  const h = await lire('get_history');
  const w = await lire('get_wealth');
  assert.ok(h.releves.length >= 4);
  for (const r of h.releves) {
    assert.equal(Object.keys(r.poches).length, 8);
    const somme = Object.values(r.poches).reduce((s, v) => s + v, 0);
    assert.ok(Math.abs(somme - r.brut) < 0.05, `${r.date} : ${somme} contre ${r.brut}`);
  }
  const jour = h.releves.at(-1);
  assert.equal(jour.photo_du_jour, true);
  assert.equal(jour.brut, w.brut);
  assert.equal(jour.dettes, w.dettes);
  assert.equal(jour.net, w.net);
});

test('credits : le mois de fin d un credit amortissable, null pour un credit sans taux', async () => {
  const l = await lire('get_loans');
  const par = Object.fromEntries(l.credits.map(c => [c.libelle, c]));
  assert.match(par['Prêt studio'].fin, /^\d{4}-\d{2}$/);
  assert.equal(par['Crédit lombard fictif'].fin, null);
  assert.equal(par['Crédit lombard fictif'].taux_pct, null);
});

test('charges fixes : une echeance au mois 13 n existe pas, comme pour le moteur', async () => {
  const f = await lire('get_fixed_expenses');
  const par = Object.fromEntries(f.charges.map(c => [c.libelle, c]));
  assert.equal(par['Échéance mois 13 fictive'].prochaine_echeance, null);
  assert.equal(f.charges_omises, 0);
});

test('allocation : la vue brute sans dettes, la vue nette avec la dette de chaque classe', async () => {
  const a = await lire('get_allocation', {}, etatFictif());
  assert.ok(a.par_classe.every(x => !('dettes' in x)));
  const immo = a.par_classe_net.find(x => x.cle === 'immobilier');
  assert.ok(immo && immo.dettes > 0, 'la dette immobiliere se lit dans la vue nette');
  assert.equal(Math.round((immo.brut - immo.dettes) * 100), Math.round(immo.net * 100));
  const w = await lire('get_wealth', {}, etatFictif());
  const somme = a.par_classe_net.reduce((t, x) => t + x.net, 0);
  assert.ok(Math.abs(somme - w.net) < 0.05, `somme des parts nettes ${somme} = net ${w.net}`);
});

test('ventes : un reglement de creance n est pas une vente, une vente sans base n a pas de resultat', async () => {
  const v = await lire('get_sales');
  assert.equal(v.ventes.length, 2);
  assert.ok(!v.ventes.some(x => x.nom === 'Caution fictive'));
  const par = Object.fromEntries(v.ventes.map(x => [x.nom, x]));
  assert.equal(par['Action fictive'].fiable, true);
  assert.equal(par['Action fictive'].plus_value, 100);
  assert.equal(par['Titre sans base vendu'].fiable, false);
  assert.equal(par['Titre sans base vendu'].plus_value, null);
  assert.equal(par['Titre sans base vendu'].raison, 'prixDeRevient');
  assert.deepEqual([v.synthese.ventes, v.synthese.ventes_fiables, v.synthese.ventes_exclues, v.synthese.realise, v.synthese.partiel], [2, 1, 1, 100, true]);
  const perf = await lire('get_performance');
  assert.equal(perf.plus_values_realisees.realise, 100);
  assert.equal(perf.plus_values_realisees.ventes_exclues, 1);
  /* Sans aucune vente fiable : null, jamais 0. */
  const e = etatFictif();
  const sans = await lire('get_sales', {}, e);
  assert.equal(sans.synthese.ventes_fiables, 0);
  assert.equal(sans.synthese.realise, null);
});

test('variation annuelle : l age reel et la nature du releve de reference', async () => {
  for (const nom of ['get_wealth', 'get_performance']) {
    const r = await lire(nom);
    const va = r.variation_annuelle;
    assert.ok(va, nom);
    assert.ok(['an', 'debut'].includes(va.reference));
    assert.ok(Number.isInteger(va.mois) && va.mois >= 1);
    const [a, m] = r.date_reference.split('-').map(Number);
    const [ad, md] = va.depuis.split('-').map(Number);
    assert.equal(va.mois, a * 12 + m - (ad * 12 + md));
  }
});

test('objectif : ecart signe, reste a atteindre et depassement separes', async () => {
  const w = await lire('get_wealth');
  assert.equal(w.objectif.montant, 300000);
  assert.equal(w.objectif.ecart, Math.round((w.net - 300000) * 100) / 100);
  assert.equal(w.objectif.reste_a_atteindre, Math.round((300000 - w.net) * 100) / 100);
  assert.equal(w.objectif.depassement, 0);
  const e = etatCasLimites();
  e.meta.objective = 1000;
  const d = await lire('get_wealth', {}, e);
  assert.equal(d.objectif.reste_a_atteindre, 0);
  assert.equal(d.objectif.depassement, Math.round((d.net - 1000) * 100) / 100);
  e.meta.objective = 0;
  assert.equal((await lire('get_wealth', {}, e)).objectif, null);
});

test('reequilibrage : un plan seulement sur des cibles completes ; sans cible, pas de cible zero', async () => {
  const a = await lire('get_allocation');
  assert.equal(a.reequilibrage.etat_cibles, 'incomplete');
  assert.equal(a.reequilibrage.plan_possible, false);
  assert.equal(a.reequilibrage.somme_cibles_pct, 105);
  const sans = etatCasLimites();
  sans.targets = { cashToInvest: 0, classes: {}, exclues: [] };
  const b = await lire('get_allocation', {}, sans);
  assert.equal(b.reequilibrage.etat_cibles, 'aucune');
  assert.ok(b.reequilibrage.classes.length > 0);
  for (const c of b.reequilibrage.classes) assert.deepEqual([c.cible_pct, c.cible_montant, c.ecart], [null, null, null]);
  const exclu = etatCasLimites();
  exclu.targets.exclues = ['crypto'];
  exclu.targets.classes = { actions: 70, obligations: 10, metaux: 5, monetaire: 10 };
  const c = await lire('get_allocation', {}, exclu);
  assert.equal(c.reequilibrage.etat_cibles, 'complete');
  assert.equal(c.reequilibrage.plan_possible, true);
  assert.deepEqual(c.reequilibrage.classes_exclues.map(x => [x.cle, x.montant]), [['crypto', 4.92]]);
});

test('budget : le detail des mois couvre exactement le total, mois futur compris', async () => {
  for (const annee of ['2026', ANNEE_SUIVANTE]) {
    const b = await lire('get_budget', { annee });
    const somme = b.mois.reduce((s, m) => s + m.total, 0);
    assert.ok(Math.abs(somme - b.synthese_annee.total) < 0.01, `${annee} : ${somme} contre ${b.synthese_annee.total}`);
    assert.equal(b.mois.length, b.synthese_annee.mois_saisis);
  }
  const futur = await lire('get_budget', { annee: ANNEE_SUIVANTE });
  assert.deepEqual(futur.mois.map(m => [m.mois, m.total, m.futur]), [[ANNEE_SUIVANTE + '-06', 700, true]]);
  assert.match(futur.perimetre, /cadre actuel/);
});

test('budget : un mois saisi deux fois sort deux fois, comme la synthese le compte', async () => {
  const e = etatFictif();
  const premier = e.budget.expenses[0];
  e.budget.expenses.push({ month: premier.month.slice(0, 7), v: { Courses: 40 }, note: '' });
  const b = await lire('get_budget', { annee: premier.month.slice(0, 4) }, e);
  assert.equal(b.mois.length + b.mois_omis, b.synthese_annee.mois_saisis);
  assert.equal(b.mois_omis, 0);
  const somme = b.mois.reduce((t, m) => t + m.total, 0);
  assert.ok(Math.abs(somme - b.synthese_annee.total) < 0.01, `detail ${somme} = total ${b.synthese_annee.total}`);
});

test('budget : 13 saisies sortent toutes, au-dela de 60 le reste est compte', async () => {
  for (const [n, rendus, omis] of [[13, 13, 0], [61, 60, 1]]) {
    const e = etatFictif();
    const an = e.budget.expenses[0].month.slice(0, 4);
    e.budget.expenses = Array.from({ length: n }, (_, i) => ({ month: an + '-01', v: { Courses: 10 + i }, note: '' }));
    const b = await lire('get_budget', { annee: an }, e);
    assert.equal(b.synthese_annee.mois_saisis, n, `${n} saisies comptees`);
    assert.equal(b.mois.length, rendus);
    assert.equal(b.mois_omis, omis);
  }
});

test('bornes : un texte trop long est coupe et le dit', async () => {
  const n = await lire('get_monthly_notes');
  const long = n.commentaires_releves.find(c => c.commentaire.tronque);
  assert.ok(long);
  assert.equal(long.commentaire.texte.length, 2000);
  const h = await lire('get_history');
  assert.ok(h.releves.some(r => r.commentaire?.tronque));
});

test('net financier et perimetre sont rendus', async () => {
  const w = await lire('get_wealth');
  const N = noyauPour(etatCasLimites());
  assert.equal(w.net_financier, Math.round(N.netFinancier() * 100) / 100);
  for (const nom of ['get_wealth', 'get_positions', 'get_sales', 'get_budget', 'get_sync_status']) {
    const r = await lire(nom);
    assert.ok(r.perimetre.length > 10, nom);
    assert.equal(r.revision, 'r-test');
  }
});

test('structure : comptes manquants, format invalide, sous-structures mal formees sont refuses', () => {
  const cas = [
    e => { delete e.comptes; },
    e => { delete e.etabs; },
    e => { e.schemaVersion = '2'; },
    e => { e.schemaVersion = 1.5; },
    e => { e.schemaVersion = -1; },
    e => { e.comptes[0].cash = 'x'; },
    e => { e.comptes[0].lignes = [1]; },
    e => { e.etabs[0].dettes = {}; },
    e => { e.budget.income = ['x']; },
    e => { delete e.comptes; delete e.schemaVersion; },
    e => { e.budget.categories = {}; },
    e => { e.budget.expenses = {}; },
    e => { e.budget.retirees = 'Courses'; },
    e => { e.budget.apports = [null]; },
  ];
  for (const [i, casse] of cas.entries()) {
    const etat = etatFictif();
    casse(etat);
    assert.throws(() => noyauPour(etat), err => err instanceof ErreurEtat && err.code === 'structure', `cas ${i}`);
  }
});

test('deux noyaux aux etats differents, alternes, ne se melangent pas', () => {
  const a = etatFictif();
  const b = etatCasLimites();
  b.comptes[0].cash[0].montant = 999999;
  const N1 = preparerNoyau(nouveauNoyau(), a);
  const brutA = N1.patrimoine().brut;
  const N2 = preparerNoyau(nouveauNoyau(), b);
  const brutB = N2.patrimoine().brut;
  assert.notEqual(brutA, brutB);
  assert.equal(N1.patrimoine().brut, brutA);
  assert.equal(N2.patrimoine().brut, brutB);
  assert.equal(N1.posValue(N1.Store.state.positions[0]), 9000);
  assert.equal(N1.Store.state.positions.length, 2);
  assert.equal(N2.Store.state.positions.length, 5);
});
