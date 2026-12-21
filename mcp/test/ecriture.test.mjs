/* Les ecritures du connecteur, de l'apercu a l'application, sur un etat
   entierement fictif dans un faux KV. Aucune donnee reelle.

   Couvre la demande : correction d'un solde, ajout d'une depense,
   modification d'une position, reclassement en lot, suppression puis
   restauration, refus sans permission, conflit de revision, reessai sans
   doublon ; et l'equivalence : ce que l'app calcule a partir de l'etat ecrit
   (ses fichiers charges tels quels, aide/reference-vm.mjs) est ce que le
   connecteur lit. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fauxKV } from './aide/kv.mjs';
import { etatFictif, SENTINELLE } from './donnees/etat-fictif.mjs';
import { noyauPour, preparerNoyau } from '../src/calculs.js';
import { REGISTRE, OPERATIONS_PUBLIQUES } from '../src/ecriture/registre.js';
import { appliquer, statut, recalculer, suspendreEcritures, empreinte } from '../src/ecriture/changements.js';
import { executerEcriture, OUTILS_ECRITURE, objetsModifiables } from '../src/outils-ecriture.js';
import { executerLecture } from '../src/outils-lecture.js';
import { gardeEtat } from '../src/index.js';
import { creerServeur } from '../src/serveur.js';
import { creerNoyauReference } from './aide/reference-vm.mjs';

const CLE = 'state:default';
const HOTE = 'longward-mcp.exemple.workers.dev';
/* L'etat tel que l'app l'enregistre : deja migre. */
const etatStocke = JSON.parse(JSON.stringify(noyauPour(etatFictif()).Store.state));

let clesTest = 0;
function banc(etatDepart = etatStocke, optionsKV = {}) {
  const kv = fauxKV({ [CLE]: { valeur: JSON.stringify(etatDepart), metadata: { revision: 'r1-fictif' } } }, optionsKV);
  const env = mode => ({ ETAT_CLE: CLE, HOTE_CANONIQUE: HOTE, CLE_COOKIE: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz', WEALTH: gardeEtat(kv, CLE, mode) });
  return {
    kv,
    apercu: env('apercu'),
    application: env('application'),
    etat: () => JSON.parse(kv.donnees.get(CLE).valeur),
    revision: () => kv.donnees.get(CLE).metadata?.revision,
    ecrituresEtat: () => kv.ecritures().filter(o => o.cle === CLE),
    /* Les outils d'écriture reçoivent le garde d'application, comme serveur.js
       le leur remet sous la portée d'écriture. Chaque réponse passe par le
       schéma de sortie de son outil, comme dans le SDK. */
    preparer: async (nom, args, client = 'client-test') => {
      /* apply_now exige une clé d'idempotence : une clé neuve par appel. */
      const a = args?.apply_now && !args.idempotency_key ? { ...args, idempotency_key: `cle-test-${++clesTest}` } : args;
      const v = await executerEcriture(nom, a, env('application'), client);
      OUTILS_ECRITURE.find(o => o.nom === nom).sortie.parse(v);
      return v;
    },
  };
}

/* Ce que l'app affiche a partir de l'etat ecrit, par ses propres fichiers. */
function vueApp(etat) {
  const N = preparerNoyau(creerNoyauReference({ meta: {}, targets: {}, strategy: {}, accountInfo: {}, now: {}, monthly: [], positions: [], budget: { expenses: [] }, accountTypes: [], accounts: [] }), structuredClone(etat));
  const r2 = x => Math.round(x * 100) / 100;
  const pt = N.patrimoine();
  return {
    net: r2(pt.net), brut: r2(pt.brut), dettes: r2(pt.dettes),
    comptes: Object.fromEntries(N.comptesOuverts().map(c => [c.id, r2(N.valeurCompte(c))])),
    positions: Object.fromEntries(N.Store.state.positions.map(p => [p.id, { qty: p.qty, buyPrice: p.buyPrice, assetClass: p.assetClass }])),
    depenses: Object.fromEntries(N.Store.state.budget.expenses.map(r => [String(r.month).slice(0, 7), r2(N.expenseRowTotal(r))])),
  };
}

/* Ce que le connecteur lit du meme etat. */
async function vueMcp(env) {
  const w = await executerLecture('get_wealth', {}, env);
  const a = await executerLecture('get_accounts', {}, env);
  const p = await executerLecture('get_positions', {}, env);
  return { w, comptes: Object.fromEntries(a.comptes.map(c => [c.id, c.valeur])), positions: Object.fromEntries(p.positions.map(x => [x.id, x])) };
}

async function equivalence(b) {
  const app = vueApp(b.etat());
  const mcp = await vueMcp(b.apercu);
  assert.equal(mcp.w.net, app.net, 'patrimoine net identique dans l’app et via le MCP');
  assert.equal(mcp.w.brut, app.brut);
  assert.equal(mcp.w.dettes, app.dettes);
  for (const [id, v] of Object.entries(app.comptes)) assert.equal(mcp.comptes[id], v, `valeur du compte ${id}`);
  return { app, mcp };
}

/* L'IA applique elle-même ce qu'elle a préparé (apply_change). */
async function valider(b, id, client = 'client-test') {
  const v = await b.preparer('apply_change', { change_id: id }, client);
  assert.equal(v.application, 'applique', JSON.stringify(v.motif || v.application));
  return statut(b.apercu, id);
}

/* --- le relais (etat.js) ----------------------------------------------- */

test('relais : chaque clé s’écrit une fois ; manquée à l’écriture, la finalisation la repose', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3200, idempotency_key: 'relais-0001' });
  await valider(b, v.change_id);
  const rev = b.revision();
  const cles = [`${CLE}:suite:r1-fictif`, `${CLE}:vue:r1-fictif`, `${CLE}:rev:${rev}`];
  for (const c of cles) assert.equal(b.kv.ecritures().filter(o => o.cle === c).length, 1, c);

  const b2 = banc();
  const put = b2.kv.put;
  const ratees = new Set();
  b2.kv.put = async (cle, ...r) => {
    if (/:(vue|suite|rev):/.test(cle) && !ratees.has(cle)) { ratees.add(cle); throw new Error('KV en panne'); }
    return put(cle, ...r);
  };
  const v2 = await b2.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3200, idempotency_key: 'relais-0002' });
  await valider(b2, v2.change_id);
  /* La suite manque a l'ecriture, la vue a la finalisation, rev: a la
     premiere lecture du statut (qui finalise a nouveau) ; la seconde le
     complete. Tant que rev: manque, le relais se reprend. */
  assert.equal(b2.kv.donnees.get(`${CLE}:rev:${b2.revision()}`), undefined, 'pas de rev: sur un relais incomplet');
  await b2.preparer('get_change_status', { change_id: v2.change_id });
  await b2.preparer('get_change_status', { change_id: v2.change_id });
  assert.equal(ratees.size, 3, 'chaque clé a manqué une fois');
  const rev2 = b2.revision();
  for (const c of [`${CLE}:suite:r1-fictif`, `${CLE}:vue:r1-fictif`, `${CLE}:rev:${rev2}`]) {
    assert.equal(b2.kv.donnees.get(c)?.metadata?.revision, rev2, c);
  }
  assert.equal(b2.kv.donnees.get(`${CLE}:rev:${rev2}`).metadata.base, 'r1-fictif');
});

/* --- les scenarios demandes ------------------------------------------- */

test('correction d’un solde : aperçu sans écriture, puis validation, sauvegarde, journal, équivalence app/MCP', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3200, idempotency_key: 'solde-0001' });
  assert.equal(v.statut, 'en_attente');
  assert.equal(v.niveau, 'simple');
  assert.match(v.lien_proprietaire, new RegExp(`^https://${HOTE}/changement/ch_[0-9a-f]{24}$`));
  assert.match(v.consigne, /apply_change/);
  const ligne = v.changements.find(l => l.champ?.endsWith('montant'));
  assert.deepEqual([ligne.avant, ligne.apres], [3000, 3200]);
  assert.equal(v.effets.patrimoine_net.apres - v.effets.patrimoine_net.avant, 200);
  assert.deepEqual(v.effets.comptes.map(c => c.id), ['c_courant']);
  /* L'aperçu n'a rien écrit dans l'état. */
  assert.deepEqual(b.ecrituresEtat(), []);
  assert.equal(b.revision(), 'r1-fictif');

  const avant = b.kv.donnees.get(CLE).valeur;
  const rec = await valider(b, v.change_id);
  assert.equal(b.etat().comptes.find(c => c.id === 'c_courant').cash.find(p => p.affectation === 'courant').montant, 3200);
  assert.match(b.revision(), /^r1-[0-9a-f-]{36}$/);
  assert.equal(b.ecrituresEtat().length, 1);
  /* La sauvegarde est l'état d'avant, à l'octet près ; le journal le note. */
  assert.equal(b.kv.donnees.get(rec.sauvegarde).valeur, avant);
  assert.ok([...b.kv.donnees.keys()].some(k => k.startsWith('mcp:journal:')));
  /* L'enregistrement avance la date de l'état, comme l'app. */
  assert.ok(b.etat().meta.savedAt > etatStocke.meta.savedAt || !etatStocke.meta.savedAt);
  const { mcp } = await equivalence(b);
  assert.equal(mcp.comptes.c_courant, vueApp(etatStocke).comptes.c_courant + 200);
  const st = await executerEcriture('get_change_status', { change_id: v.change_id }, b.apercu);
  assert.equal(st.statut, 'applique');
  assert.equal(st.lien_validation, undefined);
});

test('ajout d’une dépense : le mois se crée, son total suit, l’app et le MCP lisent pareil', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_month_expenses', { mois: '2026-12', montants: { Courses: 123.45, Restaurants: 40 }, idempotency_key: 'depense-0001' });
  assert.deepEqual(v.effets.mois_de_depenses, [{ mois: '2026-12-01', total: { avant: 0, apres: 163.45 } }]);
  await valider(b, v.change_id);
  const { app } = await equivalence(b);
  assert.equal(app.depenses['2026-12'], 163.45);
  const budget = await executerLecture('get_budget', { annee: '2026' }, b.apercu);
  assert.equal(budget.mois.find(m => m.mois === '2026-12').total, 163.45);
  /* Compléter un mois ne touche pas aux autres catégories. */
  const v2 = await b.preparer('prepare_set_month_expenses', { mois: '2026-12', montants: { Courses: 100 } });
  await valider(b, v2.change_id);
  assert.equal(vueApp(b.etat()).depenses['2026-12'], 140);
});

test('modification d’une position : quantité et prix de revient, contrôle de la base manquante', async () => {
  const b = banc();
  const v = await b.preparer('prepare_update_position', { position_id: 'p_etf', quantite: 120, prix_de_revient_unitaire: 81 });
  await valider(b, v.change_id);
  const { app, mcp } = await equivalence(b);
  assert.deepEqual([app.positions.p_etf.qty, app.positions.p_etf.buyPrice], [120, 81]);
  assert.equal(mcp.positions.p_etf.quantite, 120);
  assert.equal(mcp.positions.p_etf.prix_de_revient_unitaire, 81);
  /* Une ligne détenue sans prix de revient est refusée, comme dans la fiche. */
  await assert.rejects(b.preparer('prepare_update_position', { position_id: 'p_etf', prix_de_revient_unitaire: null }), /prix de revient/);
  /* Une quantité hors bornes de l'app est refusée. */
  await assert.rejects(b.preparer('prepare_update_position', { position_id: 'p_etf', quantite: -5 }), e => e.code === 'valeur');
});

test('reclassement en lot : confirmation renforcée, tout ou rien', async () => {
  const b = banc();
  const v = await b.preparer('prepare_reclassify_positions', { position_ids: ['p_etf', 'p_or'], classe: 'diversifie', role: 'core' });
  assert.equal(v.niveau, 'renforce');
  await valider(b, v.change_id);
  const { app } = await equivalence(b);
  assert.equal(app.positions.p_etf.assetClass, 'diversifie');
  assert.equal(app.positions.p_or.assetClass, 'diversifie');
  /* Un identifiant inconnu fait échouer tout le lot. */
  const avant = b.kv.donnees.get(CLE).valeur;
  await assert.rejects(b.preparer('prepare_reclassify_positions', { position_ids: ['p_etf', 'p_inconnu'], classe: 'actions' }), e => e.code === 'reference');
  assert.equal(b.kv.donnees.get(CLE).valeur, avant);
  /* Un lot de plusieurs opérations : un seul aperçu, un seul enregistrement. */
  const lot = await b.preparer('prepare_batch', { operations: [
    { operation: 'set_cash_balance', arguments: { compte_id: 'c_livret', affectation: 'precaution', montant: 8500 } },
    { operation: 'add_expense_category', arguments: { nom: 'Santé' } },
  ] });
  const n = b.ecrituresEtat().length;
  await valider(b, lot.change_id);
  assert.equal(b.ecrituresEtat().length, n + 1);
  assert.ok(b.etat().budget.categories.includes('Santé'));
});

test('suppression puis restauration : la sauvegarde ramène l’état d’avant ; l’annulation défait un changement', async () => {
  const b = banc();
  const v = await b.preparer('prepare_delete_position', { position_id: 'p_or' });
  assert.equal(v.niveau, 'renforce');
  const avant = b.etat();
  await valider(b, v.change_id);
  assert.equal(b.etat().positions.some(p => p.id === 'p_or'), false);

  const { sauvegardes } = await executerEcriture('list_backups', {}, b.apercu);
  assert.equal(sauvegardes.length, 1);
  assert.equal(sauvegardes[0].avant_changement, v.change_id);
  const r = await b.preparer('prepare_restore_backup', { backup_id: sauvegardes[0].backup_id });
  assert.equal(r.niveau, 'renforce');
  await valider(b, r.change_id);
  assert.equal(await empreinte(b.etat()), await empreinte(avant), 'état restauré à l’identique (hors date d’enregistrement)');
  assert.ok(b.etat().positions.some(p => p.id === 'p_or'));

  /* L'annulation : l'inverse exact d'un changement encore en place. */
  const s = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 1 });
  await valider(b, s.change_id);
  const u = await b.preparer('prepare_undo_change', { change_id: s.change_id });
  await valider(b, u.change_id);
  assert.equal(b.etat().comptes.find(c => c.id === 'c_courant').cash.find(p => p.affectation === 'courant').montant, 3000);
  assert.equal((await statut(b.apercu, s.change_id)).annulePar, u.change_id);
  await assert.rejects(b.preparer('prepare_undo_change', { change_id: s.change_id }), e => e.code === 'deja_annule');
  await equivalence(b);
});

test('refus sans permission : lecture seule sans outil d’écriture, suspension, gardes KV par route', async () => {
  /* Un jeton de lecture n'a aucun outil d'écriture. */
  const lecture = creerServeur({}, ['longward.lecture']);
  const ecriture = creerServeur({}, ['longward.lecture', 'longward.ecriture']);
  const noms = s => Object.keys(s._registeredTools);
  const nl = noms(lecture), ne = noms(ecriture);
  assert.equal(nl.length, 15);
  assert.equal(nl.some(n => n.startsWith('prepare_') || n === 'list_editable_objects'), false);
  assert.ok(ne.includes('prepare_set_cash_balance') && ne.includes('get_wealth'));
  assert.equal(ne.length, 15 + OUTILS_ECRITURE.length);
  /* Les outils d'écriture : préparer (et appliquer aussitôt sur demande), appliquer, suivre. */
  for (const o of OUTILS_ECRITURE) assert.ok(/^prepare_/.test(o.nom) || ['apply_change', 'get_change_status', 'list_changes', 'cancel_change', 'list_backups', 'list_editable_objects'].includes(o.nom), o.nom);
  /* Par le serveur : les outils d'écriture reçoivent le garde d'application,
     les outils de lecture jamais. */
  {
    const bs = banc();
    const appels = [];
    const espion = new Proxy(bs.application.WEALTH, { get: (o, k) => (...a) => { appels.push(k); return o[k](...a); } });
    const envSrv = { ...bs.apercu, WEALTH_APPLICATION: espion };
    const sl = creerServeur(envSrv, ['longward.lecture', 'longward.ecriture']);
    await sl._registeredTools.get_wealth.handler({}, {});
    assert.deepEqual(appels, [], 'un outil de lecture n’a pas touché au garde d’application');
    const r = await sl._registeredTools.prepare_set_cash_balance.handler({ compte_id: 'c_courant', affectation: 'courant', montant: 3100, apply_now: true, idempotency_key: 'cle-test-serveur' }, {});
    assert.equal(r.structuredContent?.application, 'applique', JSON.stringify(r));
    assert.ok(appels.includes('put'));
    assert.equal(bs.ecrituresEtat().length, 1);
  }

  const b = banc();
  /* Suspension : ni aperçu ni application. */
  const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 10 });
  await suspendreEcritures(b.application, true);
  await assert.rejects(b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 11 }), e => e.code === 'suspendu');
  assert.equal((await appliquer(b.application, REGISTRE, v.change_id)).resultat, 'suspendu');
  await suspendreEcritures(b.application, false);

  /* Le garde de la route /mcp (outils de lecture) ne peut pas écrire l'état, ni la suspension ; les pages OAuth ne lisent que l'état. */
  await assert.rejects(appliquer(b.apercu, REGISTRE, v.change_id), e => e.name === 'ErreurGarde' || e.constructor?.name === 'ErreurGarde');
  assert.equal(b.revision(), 'r1-fictif');
  await assert.rejects(suspendreEcritures(b.apercu, true), e => e.constructor?.name === 'ErreurGarde');
  const lec = { ETAT_CLE: CLE, HOTE_CANONIQUE: HOTE, CLE_COOKIE: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz', WEALTH: gardeEtat(b.kv, CLE, 'lecture') };
  await assert.rejects(executerEcriture('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 12 }, lec), e => e.constructor?.name === 'ErreurGarde');
  /* Ni les clés de l'app ni d'autres ne sont accessibles. */
  assert.throws(() => b.application.WEALTH.put('state:default:backup:2026', 'x'), e => e.constructor?.name === 'ErreurGarde');
  assert.throws(() => b.application.WEALTH.get('demo:state'), e => e.constructor?.name === 'ErreurGarde');
  /* Une opération interne n'est pas demandable directement. */
  await assert.rejects(b.preparer('prepare_batch', { operations: [{ operation: '_restaurer', arguments: { sauvegarde: 'x' } }] }), e => e.code === 'inconnue');
});

test('conflit de révision : l’app enregistre entre l’aperçu et la validation, rien n’est écrasé ; recalcul possible', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3500 });
  /* L'app enregistre de son côté (nouvelle révision). */
  const parApp = b.etat();
  parApp.budget.monthlyTarget = 1234;
  await b.kv.put(CLE, JSON.stringify(parApp), { metadata: { revision: 'r1-app-entre-temps' } });
  const r = await appliquer(b.application, REGISTRE, v.change_id);
  assert.equal(r.resultat, 'conflit');
  assert.equal(r.rec.statut, 'perime');
  assert.equal(b.revision(), 'r1-app-entre-temps');
  assert.equal(b.etat().budget.monthlyTarget, 1234);
  assert.equal(b.etat().comptes.find(c => c.id === 'c_courant').cash[0].montant, 3000);
  /* Recalculé sur l'état actuel, il garde l'enregistrement de l'app. */
  const neuf = await recalculer(b.application, REGISTRE, v.change_id);
  await valider(b, neuf.id);
  assert.equal(b.etat().budget.monthlyTarget, 1234);
  assert.equal(b.etat().comptes.find(c => c.id === 'c_courant').cash[0].montant, 3500);
  assert.equal((await statut(b.apercu, v.change_id)).remplacePar, neuf.id);
});

test('réessai sans doublon : même clé, même aperçu ; double validation, une seule écriture', async () => {
  const b = banc();
  const args = { nom: 'ETF fictif bis', compte_id: 'c_pea', classe: 'actions', quantite: 3, prix_de_revient_unitaire: 50, idempotency_key: 'ajout-ligne-0001' };
  const v1 = await b.preparer('prepare_add_position', args);
  const v2 = await b.preparer('prepare_add_position', args);
  assert.equal(v2.change_id, v1.change_id);
  assert.equal(v2.rejoue, true);
  assert.equal([...b.kv.donnees.keys()].filter(k => k.startsWith('mcp:changement:')).length, 1);
  /* La même clé pour une autre demande est refusée. */
  await assert.rejects(b.preparer('prepare_add_position', { ...args, quantite: 4 }), e => e.code === 'idempotence');
  /* Une autre IA (autre client) a son propre espace de clés. */
  const v3 = await b.preparer('prepare_add_position', args, 'autre-client');
  assert.notEqual(v3.change_id, v1.change_id);
  await valider(b, v1.change_id);
  assert.equal((await appliquer(b.application, REGISTRE, v1.change_id)).resultat, 'deja_applique');
  assert.equal(b.ecrituresEtat().length, 1);
  assert.equal(b.etat().positions.filter(p => p.name === 'ETF fictif bis').length, 1);
  /* L'identifiant annoncé dès l'aperçu est celui écrit. */
  assert.equal(b.etat().positions.find(p => p.name === 'ETF fictif bis').id, v1.identifiants_crees[0].position_id);
  /* L'aperçu de l'autre client, calculé sur l'ancienne révision, ne peut plus s'appliquer. */
  assert.equal((await appliquer(b.application, REGISTRE, v3.change_id)).resultat, 'conflit');
  assert.equal(b.etat().positions.filter(p => p.name === 'ETF fictif bis').length, 1);
});

/* --- les garde-fous ------------------------------------------------------ */

test('l’IA ne voit ni les notes, ni le numéro, ni les noms du partage', async () => {
  const b = banc();
  const objets = objetsModifiables(noyauPour(etatStocke));
  assert.ok(!JSON.stringify(objets).includes(SENTINELLE));
  const v = await b.preparer('prepare_update_account', { compte_id: 'c_courant', notes: 'note privée ' + SENTINELLE });
  assert.ok(!JSON.stringify(v).includes(SENTINELLE), 'la note est masquée dans la vue de l’IA');
  const rec = await statut(b.apercu, v.change_id);
  assert.ok(JSON.stringify(rec.apercu).includes(SENTINELLE), 'la page de validation la montre au propriétaire');
  /* Le numéro de compte n'est pas un champ modifiable. */
  await assert.rejects(b.preparer('prepare_update_account', { compte_id: 'c_courant', numero: 'FR76' }));
});

test('validation des montants, dates, devises et références', async () => {
  const b = banc();
  await assert.rejects(b.preparer('prepare_set_cash_balance', { compte_id: 'c_inconnu', affectation: 'courant', montant: 1 }), e => e.code === 'reference');
  await assert.rejects(b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 1e15 }), e => e.code === 'valeur');
  await assert.rejects(b.preparer('prepare_add_one_off_flow', { sens: 'entree', libelle: 'x', montant: 10, date: '2026-02-30' }), e => e.code === 'valeur');
  await assert.rejects(b.preparer('prepare_record_past_purchase', { date: '2026-01-10', nom: 'x', quantite: 1, prix_unitaire: 1, devise: 'JPY' }));
  await assert.rejects(b.preparer('prepare_add_fixed_charge', { libelle: 'x', montant: 10, credit_id: 'd_inconnu' }), e => e.code === 'reference');
  await assert.rejects(b.preparer('prepare_update_income', { rang: 0, libelle_actuel: 'Pas le bon libellé', montant: 1 }), e => e.code === 'reference');
  /* Rien d'écrit par ces refus. */
  assert.deepEqual(b.kv.ecritures().filter(o => o.cle.startsWith('mcp:changement:')), []);
});

test('chaque opération publique a un schéma strict, un écran et une source dans l’app', () => {
  assert.ok(OPERATIONS_PUBLIQUES.length >= 60, String(OPERATIONS_PUBLIQUES.length));
  for (const d of OPERATIONS_PUBLIQUES) {
    assert.ok(d.ecran && d.source && d.description && d.titre, d.nom);
    assert.equal(d.entree.safeParse({ __inconnu: 1 }).success, false, `${d.nom} refuse un champ inconnu`);
  }
});

/* --- les gestes du quotidien, jusqu'à l'écriture ----------------------- */

test('acheter puis vendre une position dans Longward (un enregistrement, pas un ordre), le cash suit', async () => {
  const b = banc();
  const cash = () => b.etat().comptes.find(c => c.id === 'c_pea').cash.find(p => p.affectation === 'investir').montant;
  const achat = await b.preparer('prepare_buy_position', { position_id: 'p_etf', quantite: 10, prix_unitaire: 90, debit: { compte_id: 'c_pea', affectation: 'investir' } });
  await valider(b, achat.change_id);
  assert.equal(b.etat().positions.find(p => p.id === 'p_etf').qty, 110);
  assert.equal(cash(), 1500 - 900);
  const vente = await b.preparer('prepare_sell_position', { position_id: 'p_etf', date: '2026-12-20', quantite: 30, prix_unitaire: 95, destination: { compte_id: 'c_pea', affectation: 'investir' } });
  assert.equal(vente.identifiants_crees.length, 0);
  await valider(b, vente.change_id);
  const e = b.etat();
  assert.equal(e.positions.find(p => p.id === 'p_etf').qty, 80);
  assert.equal(cash(), 600 + 30 * 95);
  assert.ok(e.sales.some(s => s.name === 'ETF Monde fictif' && s.qty === 30), 'la vente entre au journal des ventes');
  await equivalence(b);
});

test('ajouter un compte avec son montant, le corriger, puis le supprimer', async () => {
  const b = banc();
  const ajout = await b.preparer('prepare_create_account', { type: 'livret', libelle: 'LDDS fictif', etablissement_id: 'e_banque', cash: [{ montant: 2000, affectation: 'precaution' }] });
  const id = ajout.identifiants_crees[0].compte_id;
  await valider(b, ajout.change_id);
  assert.equal((await vueMcp(b.apercu)).comptes[id], 2000);
  const montant = await b.preparer('prepare_set_cash_balance', { compte_id: id, affectation: 'precaution', montant: 2500 });
  await valider(b, montant.change_id);
  assert.equal((await vueMcp(b.apercu)).comptes[id], 2500);
  const suppr = await b.preparer('prepare_delete_account', { compte_id: id });
  assert.equal(suppr.niveau, 'renforce');
  await valider(b, suppr.change_id);
  assert.equal(b.etat().comptes.some(c => c.id === id), false);
  await equivalence(b);
});

test('une capture de dépenses : catégorie neuve, mois saisi et objectifs, en un seul changement validé une fois', async () => {
  const b = banc();
  const n = b.ecrituresEtat().length;
  const lot = await b.preparer('prepare_batch', { operations: [
    { operation: 'add_expense_category', arguments: { nom: 'Santé' } },
    { operation: 'set_month_expenses', arguments: { mois: '2026-12', montants: { Courses: 310.5, Restaurants: 84, Santé: 25 }, mode: 'remplacer' } },
    { operation: 'set_monthly_spending_goal', arguments: { montant: 1700 } },
    { operation: 'set_wealth_goal', arguments: { montant: 350000, annee: 2035 } },
  ] });
  assert.deepEqual(lot.effets.mois_de_depenses, [{ mois: '2026-12-01', total: { avant: 0, apres: 419.5 } }]);
  await valider(b, lot.change_id);
  assert.equal(b.ecrituresEtat().length, n + 1, 'une seule écriture pour tout le lot');
  const e = b.etat();
  assert.ok(e.budget.categories.includes('Santé'));
  assert.equal(vueApp(e).depenses['2026-12'], 419.5);
  const w = await executerLecture('get_wealth', {}, b.apercu);
  assert.equal(w.objectif.montant, 350000);
  await equivalence(b);
});

/* --- les corrections de la relecture ---------------------------------- */

test('personnes du partage : l’IA ne voit qu’un alias opaque, s’en sert, et la page du propriétaire montre le nom', async () => {
  const b = banc();
  const objets = (await executerEcriture('list_editable_objects', {}, b.apercu, 'client-test')).objets;
  const [{ id: alias }] = objets.personnes_du_partage;
  assert.match(alias, /^pers_[0-9a-f]{12}$/);
  assert.notEqual(alias, 'k1');
  /* Le même alias à chaque appel. */
  assert.equal((await executerEcriture('list_editable_objects', {}, b.apercu, 'client-test')).objets.personnes_du_partage[0].id, alias);
  /* Une charge partagée avec cet alias : l'opération reçoit l'identifiant réel. */
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Internet', montant: 40, parts: { [alias]: 20 } });
  const texte = JSON.stringify(v);
  assert.ok(!texte.includes('k1') && !texte.includes(SENTINELLE) && !texte.includes('⟦'), texte);
  await valider(b, v.change_id);
  assert.deepEqual(b.etat().budget.fixedCharges.at(-1).shares, { k1: 20 });
  /* Une part modifiée : la ligne de l'aperçu nomme la personne par son alias. */
  const rang = b.etat().budget.fixedCharges.length - 1;
  const m = await b.preparer('prepare_update_fixed_charge', { rang, libelle_actuel: 'Internet', parts: { [alias]: 25 } });
  assert.ok(m.changements.some(l => l.champ.includes(alias)), JSON.stringify(m.changements));
  assert.ok(!JSON.stringify(m).includes('k1'));
  const rec = await statut(b.apercu, m.change_id);
  const page = await pageValidation(b, m.change_id);
  assert.ok(page.includes(SENTINELLE + '-contributeur'), 'l’utilisateur voit le nom');
  assert.ok(rec.personnes.k1);
  /* Ajouter ou renommer une personne reste dans l'app (le nom serait devinable). */
  const noms = OUTILS_ECRITURE.map(o => o.nom);
  assert.ok(!noms.includes('prepare_add_household_member') && !noms.includes('prepare_update_household_member'));
  await assert.rejects(b.preparer('prepare_batch', { operations: [{ operation: 'add_household_member', arguments: { nom: 'Camille' } }] }), e => e.code === 'inconnue');
  /* Un alias inconnu est refusé sans écho d'identifiant réel ; un alias connu retire la personne. */
  await assert.rejects(b.preparer('prepare_remove_household_member', { personne_id: 'pers_000000000000' }), e => e.code === 'reference' && !e.message.includes('k1'));
  const r = await b.preparer('prepare_remove_household_member', { personne_id: alias, apply_now: true });
  assert.equal(r.application, 'applique');
  assert.equal(r.niveau, 'renforce');
  assert.deepEqual(b.etat().budget.contributors || [], []);
  assert.ok(!JSON.stringify(r).includes('k1'));
});

/* La page du changement telle que l'utilisateur la voit. */
async function pageValidation(b, id, { ancienne = false } = {}) {
  const { pagesProprietaire } = await import('../src/validation.js');
  const { sceller } = await import('../src/connexion.js');
  const conf = { origine: 'https://' + HOTE, cleCookie: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz',
    issuer: 'https://equipe-fictive.cloudflareaccess.com/cdn-cgi/access/sso/oidc/client-fictif' };
  const maintenant = Math.floor(Date.now() / 1000);
  const cookie = await sceller(conf.cleCookie, '__Host-lw-session', { v: 1, e: maintenant + 3600, a: ancienne ? maintenant - 3600 : maintenant, n: 'n'.repeat(22) });
  const r = await pagesProprietaire(new Request(`https://${HOTE}/changement/${id}`, { headers: { Cookie: `__Host-lw-session=${cookie}` } }),
    { ...b.application, OAUTH_PROVIDER: { listUserGrants: async () => ({ items: [] }) } }, conf);
  assert.equal(r.status, 200);
  return r.text();
}

test('annulation et restauration : aucune note, référence d’ordre ou personne ne sort vers l’IA', async () => {
  const b = banc();
  const v = await b.preparer('prepare_update_account', { compte_id: 'c_courant', notes: 'nouvelle note ' + SENTINELLE });
  await valider(b, v.change_id);
  const u = await b.preparer('prepare_undo_change', { change_id: v.change_id });
  assert.ok(!JSON.stringify(u).includes(SENTINELLE), JSON.stringify(u.changements));
  const s = await b.preparer('prepare_cancel_sale', { vente_id: 's1' }).catch(e => e);
  if (!(s instanceof Error)) assert.ok(!JSON.stringify(s).includes(SENTINELLE), JSON.stringify(s.changements));
  const f = await b.preparer('prepare_update_one_off_flow', { flux_id: 'a1', supprimer: true });
  assert.ok(!JSON.stringify(f).includes(SENTINELLE), JSON.stringify(f.changements));
  const sauvegardes = await executerEcriture('list_backups', {}, b.apercu, 'client-test');
  const r = await b.preparer('prepare_restore_backup', { backup_id: sauvegardes.sauvegardes[0].backup_id });
  assert.ok(!JSON.stringify(r).includes(SENTINELLE), JSON.stringify(r.changements));
});

test('appliqué reste appliqué : un enregistrement périmé ne le fait ni abandonner, ni compléter, ni recalculer', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const rec = await valider(b, v.change_id);
  /* Une autre requête réécrit l'enregistrement comme s'il était encore en attente (lecture d'un cache). */
  await b.kv.put(`mcp:changement:${v.change_id}`, JSON.stringify({ ...rec, statut: 'en_attente', appliqueLe: undefined }));
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'applique');
  await assert.rejects(b.preparer('prepare_set_monthly_spending_goal', { montant: 1900, add_to_change: v.change_id }), e => e.code === 'ajout_impossible');
  await assert.rejects(recalculer(b.application, REGISTRE, v.change_id), e => e.code === 'statut');
  assert.equal((await appliquer(b.application, REGISTRE, v.change_id)).resultat, 'deja_applique');
  assert.equal(b.ecrituresEtat().length, 1);
});

test('un complément dont l’origine a été appliquée ne s’applique pas une seconde fois', async () => {
  const b = banc();
  const a = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const c = await b.preparer('prepare_set_month_expenses', { mois: '2026-11', montants: { Courses: 10 }, add_to_change: a.change_id });
  /* L'origine a été appliquée depuis une page restée ouverte (son marqueur le dit). */
  await b.kv.put(`mcp:applique:${a.change_id}`, JSON.stringify({ etat: 'applique', at: Date.now(), revision: 'r1-x' }));
  await assert.rejects(recalculer(b.application, REGISTRE, c.change_id), e => e.code === 'deja_applique');
  const r = await appliquer(b.application, REGISTRE, c.change_id);
  assert.equal(r.resultat, 'perime');
  assert.deepEqual(b.ecrituresEtat(), []);
});

test('l’IA n’abandonne ni ne complète l’aperçu d’un autre client', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 }, 'client-a');
  await assert.rejects(b.preparer('prepare_set_monthly_spending_goal', { montant: 1900, add_to_change: v.change_id }, 'client-b'), e => e.code === 'ajout_impossible');
  await assert.rejects(executerEcriture('cancel_change', { change_id: v.change_id }, b.apercu, 'client-b'), e => e.code === 'statut');
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'en_attente');
  assert.equal((await executerEcriture('cancel_change', { change_id: v.change_id }, b.apercu, 'client-a')).statut, 'refuse');
});

const lireBrut = (b, id) => JSON.parse(b.kv.donnees.get(`mcp:changement:${id}`).valeur);
/* La tentative d'un changement : une par génération (sa révision cible). */
const cleTentativeDe = (b, id) => [...b.kv.donnees.keys()].find(k => k.startsWith(`mcp:tentative:${id}:`));

function kvQuiTombe(kv, quand) {
  return { ...kv, put: async (cle, ...r) => { if (quand(cle)) throw new Error('panne simulée'); return kv.put(cle, ...r); } };
}

test('panne après l’écriture de l’état : le changement passe pour appliqué ou incertain, jamais pour en attente', async () => {
  /* L'enregistrement final ne s'écrit pas : le marqueur d'application dit « appliqué ». */
  const b = banc();
  const v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const panne = { ...b.application, WEALTH: kvQuiTombe(b.application.WEALTH, cle => cle === `mcp:changement:${v.change_id}`) };
  /* Le changement est en place : l'IA l'apprend, même si son enregistrement reste à réparer. */
  assert.equal((await appliquer(panne, REGISTRE, v.change_id)).resultat, 'applique');
  assert.equal(b.ecrituresEtat().length, 1);
  assert.equal((await lireBrut(b, v.change_id)).statut, 'en_attente', 'enregistrement non écrit');
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'applique');
  assert.equal((await appliquer(b.application, REGISTRE, v.change_id)).resultat, 'deja_applique');
  assert.equal((await statut(b.apercu, v.change_id)).aReparer, undefined, 'l’enregistrement est réparé');

  /* Le Worker s'arrête juste après l'état (aucun marqueur final) : la
     tentative porte la révision que l'état a reçue → appliqué, journal complété. */
  const b2 = banc();
  const w = await b2.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const panne2 = { ...b2.application, WEALTH: kvQuiTombe(b2.application.WEALTH, cle => cle === `mcp:applique:${w.change_id}`) };
  await assert.rejects(appliquer(panne2, REGISTRE, w.change_id));
  assert.equal(b2.ecrituresEtat().length, 1);
  const t = JSON.parse(b2.kv.donnees.get(cleTentativeDe(b2, w.change_id)).valeur);
  assert.equal(t.revision, b2.revision());
  assert.equal((await statut(b2.apercu, w.change_id)).statut, 'applique');
  assert.ok(![...b2.kv.donnees.keys()].some(k => k.startsWith('mcp:journal:')));
  /* La page du propriétaire répare les métadonnées sans écrire l'état. */
  await pageValidation(b2, w.change_id);
  assert.ok([...b2.kv.donnees.keys()].some(k => k.startsWith('mcp:journal:')));
  assert.equal((await appliquer(b2.application, REGISTRE, w.change_id)).resultat, 'deja_applique');
  assert.equal(b2.ecrituresEtat().length, 1);
  assert.equal((await statut(b2.apercu, w.change_id)).sauvegarde, t.sauvegarde, 'la sauvegarde de la tentative est gardée');

  /* Même panne, puis l'app enregistre par-dessus : on ne sait plus → incertain,
     sans recalcul ni application ; la lignée reste bloquée. */
  const b3 = banc();
  const x = await b3.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const panne3 = { ...b3.application, WEALTH: kvQuiTombe(b3.application.WEALTH, cle => cle === `mcp:applique:${x.change_id}`) };
  await assert.rejects(appliquer(panne3, REGISTRE, x.change_id));
  const e3 = b3.kv.donnees.get(CLE);
  b3.kv.donnees.set(CLE, { valeur: e3.valeur, metadata: { revision: 'r1-00000000-0000-0000-0000-000000000001' } });
  assert.equal((await statut(b3.apercu, x.change_id)).statut, 'incertain');
  assert.equal((await appliquer(b3.application, REGISTRE, x.change_id)).resultat, 'incertain');
  await assert.rejects(recalculer(b3.application, REGISTRE, x.change_id), e => e.code === 'statut');
  assert.equal(b3.ecrituresEtat().length, 1);
  /* L'IA reçoit ce statut (le schéma de sortie le connaît). */
  const vue = await executerEcriture('get_change_status', { change_id: x.change_id }, b3.apercu, 'client-test');
  OUTILS_ECRITURE.find(o => o.nom === 'get_change_status').sortie.parse(vue);
  assert.equal(vue.statut, 'incertain');

  /* L'écriture de l'état échoue (réseau), état intact : un nouvel essai
     l'applique une fois, avec la même tentative (même instant, même
     sauvegarde) : la révision désigne le même corps. */
  const b4 = banc();
  const y = await b4.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const panne4 = { ...b4.application, WEALTH: kvQuiTombe(b4.application.WEALTH, cle => cle === CLE) };
  await assert.rejects(appliquer(panne4, REGISTRE, y.change_id));
  assert.equal(b4.ecrituresEtat().length, 0);
  assert.equal((await statut(b4.apercu, y.change_id)).statut, 'en_attente');
  const t4 = b4.kv.donnees.get(cleTentativeDe(b4, y.change_id)).valeur;
  await new Promise(r => setTimeout(r, 5));
  await valider(b4, y.change_id);
  assert.equal(b4.ecrituresEtat().length, 1);
  assert.equal(b4.kv.donnees.get(cleTentativeDe(b4, y.change_id)).valeur, t4, 'la tentative n’est jamais réécrite');
  /* La date d'enregistrement vient du changement (l'instant de son calcul) : même corps à chaque essai. */
  const ry = await lireBrut(b4, y.change_id);
  assert.equal(b4.etat().meta.savedAt, new Date(Math.max(ry.instantCalcul ?? ry.creeLe, Date.parse(etatStocke.meta.savedAt || '') + 1 || 0)).toISOString());

  /* Conflit constaté à l'écriture (l'app a enregistré entre-temps) : rien
     d'écrit, la tentative est écartée et ne bloque pas un recalcul. */
  const b5 = banc();
  const z = await b5.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const kv5 = b5.application.WEALTH;
  let lu5 = 0;
  const course = { ...kv5, getWithMetadata: async (cle, o) => {
    const r = await kv5.getWithMetadata(cle, o);
    /* Juste avant l'écriture (seconde lecture de l'état), l'app enregistre. */
    if (cle === CLE && ++lu5 === 2) {
      const e = b5.kv.donnees.get(CLE);
      b5.kv.donnees.set(CLE, { valeur: e.valeur, metadata: { revision: 'r1-00000000-0000-0000-0000-000000000005' } });
      return kv5.getWithMetadata(cle, o);
    }
    return r;
  } };
  assert.equal((await appliquer({ ...b5.application, WEALTH: course }, REGISTRE, z.change_id)).resultat, 'conflit');
  assert.equal(b5.ecrituresEtat().length, 0);
  assert.equal((await statut(b5.apercu, z.change_id)).statut, 'perime');
  const neuf = await recalculer(b5.application, REGISTRE, z.change_id);
  await valider(b5, neuf.id);
  assert.equal(b5.ecrituresEtat().length, 1);
});

test('limite KV d’une écriture par seconde et par clé : application directe, enchaînement, double clic, reprise', async () => {
  const b = banc(etatStocke, { uneEcritureParSeconde: true });
  /* Aperçu puis application aussitôt : l'enregistrement est réécrit dans la même seconde. */
  const a = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3100, apply_now: true });
  assert.equal(a.application, 'applique');
  /* Deux applications enchaînées : l'état est réécrit dans la même seconde. */
  const c = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3200, apply_now: true });
  assert.equal(c.application, 'applique', JSON.stringify(c));
  assert.equal(b.ecrituresEtat().length, 2);
  assert.ok(b.kv.refusees() > 0, 'la limite a bien joué');
  assert.equal(b.etat().comptes.find(x => x.id === 'c_courant').cash.find(p => p.affectation === 'courant').montant, 3200);
  for (const id of [a.change_id, c.change_id]) assert.equal((await statut(b.apercu, id)).statut, 'applique');
  /* Double clic : deux applications simultanées, une seule écriture de l'état. */
  const d = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3300 });
  const [r1, r2] = await Promise.all([1, 2].map(() => b.preparer('apply_change', { change_id: d.change_id })));
  assert.deepEqual([r1.application, r2.application].sort(), ['applique', 'deja_applique']);
  assert.equal(b.ecrituresEtat().length, 3);
  /* Reprise après une panne de l'écriture de l'état. */
  const e = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 3400 });
  const panne = { ...b.application, WEALTH: kvQuiTombe(b.application.WEALTH, cle => cle === CLE) };
  await assert.rejects(appliquer(panne, REGISTRE, e.change_id));
  assert.equal((await b.preparer('apply_change', { change_id: e.change_id })).application, 'applique');
  assert.equal(b.ecrituresEtat().length, 4);
  const journal = [...b.kv.donnees.keys()].filter(k => k.startsWith('mcp:journal:'));
  assert.equal(journal.length, 4);
});

test('annulation refusée si la liste sans identifiant a bougé, ou si une référence a été ajoutée depuis', async () => {
  const b = banc();
  /* La charge de rang 1 passe à 100. Puis, dans l'app, la charge 0 est retirée
     et une autre charge de 100 arrive au rang 1 : même rang, même montant,
     autre charge. L'annulation ne doit pas la toucher. */
  const m = await b.preparer('prepare_update_fixed_charge', { rang: 1, libelle_actuel: 'Assurance habitation', montant: 100, apply_now: true });
  assert.equal(m.application, 'applique');
  const e = b.etat();
  e.budget.fixedCharges.splice(0, 1);
  e.budget.fixedCharges.splice(1, 0, { label: 'Autre charge', amount: 100, period: 'mois', provider: '', shares: {} });
  b.kv.donnees.set(CLE, { valeur: JSON.stringify(e), metadata: { revision: 'r1-00000000-0000-0000-0000-0000000000a1' } });
  await assert.rejects(b.preparer('prepare_undo_change', { change_id: m.change_id }), x => x.code === 'conflit_annulation' && /liste modifiée/.test(x.message));
  /* Un compte créé, puis une position ajoutée dessus : défaire la création
     laisserait la position orpheline. */
  const c = await b.preparer('prepare_create_account', { type: 'cto', libelle: 'CTO fictif 2', etablissement_id: 'e_courtier', apply_now: true });
  const id = c.identifiants_crees[0].compte_id;
  assert.equal((await b.preparer('prepare_add_position', { nom: 'Action fictive 3', compte_id: id, quantite: 1, prix_de_revient_unitaire: 10, apply_now: true })).application, 'applique');
  await assert.rejects(b.preparer('prepare_undo_change', { change_id: c.change_id }), x => x.code === 'conflit_annulation' && x.message.includes(`compte ${id}`));
  assert.ok(b.etat().comptes.some(x => x.id === id), 'rien n’a été défait');
});

test('règles d’import et anciennes personnes : rien ne sort vers l’IA, ni dans les aperçus, ni dans les annulations', async () => {
  const b = banc();
  /* Renommer puis retirer une catégorie touche les règles d'import (clés = libellés bancaires). */
  const r = await b.preparer('prepare_rename_expense_category', { nom: 'Divers', nouveau_nom: 'Autres', apply_now: true });
  assert.equal(r.application, 'applique');
  const s = await b.preparer('prepare_delete_expense_category', { nom: 'Autres', apply_now: true });
  assert.equal(s.application, 'applique');
  for (const x of [r, s]) assert.ok(!JSON.stringify(x).includes(SENTINELLE) && !JSON.stringify(x).includes('PRLV'), JSON.stringify(x.changements));
  const u = await b.preparer('prepare_undo_change', { change_id: s.change_id });
  assert.ok(!JSON.stringify(u).includes(SENTINELLE) && !JSON.stringify(u).includes('PRLV'));
  /* Une personne retirée, puis l'annulation et la restauration : ni son nom ni son identifiant. */
  const objets = (await b.preparer('list_editable_objects', {})).objets;
  const alias = objets.personnes_du_partage[0].id;
  const add = await b.preparer('prepare_add_fixed_charge', { libelle: 'Box', montant: 30, parts: { [alias]: 15 }, apply_now: true });
  const p = await b.preparer('prepare_remove_household_member', { personne_id: alias, effacer_parts: false, apply_now: true });
  assert.equal(p.application, 'applique');
  const annul = await b.preparer('prepare_undo_change', { change_id: p.change_id });
  const sauv = (await b.preparer('list_backups', { limite: 1 })).sauvegardes[0].backup_id;
  const resto = await b.preparer('prepare_restore_backup', { backup_id: sauv });
  for (const x of [add, p, annul, resto]) {
    const t = JSON.stringify(x);
    assert.ok(!t.includes(SENTINELLE) && !/\bk1\b/.test(t) && !t.includes('PRLV'), t.slice(0, 400));
  }
  /* Les deux restent applicables. */
  assert.equal((await b.preparer('apply_change', { change_id: annul.change_id })).application, 'applique');
});

test('plus de 1 000 sauvegardes : la plus récente reste en tête de list_backups et se restaure', async () => {
  const { prefixeSauvegardes } = await import('../src/ecriture/changements.js');
  const b = banc();
  const prefixe = prefixeSauvegardes(b.application);
  const base = Date.parse('2026-09-01T00:00:00Z');
  for (let i = 0; i < 1005; i++) {
    const t = base + i * 60000;
    b.kv.donnees.set(`${prefixe}${String(9999999999999 - t).padStart(13, '0')}:ch_${String(i).padStart(24, '0')}`, { valeur: JSON.stringify(etatStocke), metadata: { at: t, changement: 'ch_x' } });
  }
  const v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1900, apply_now: true });
  assert.equal(v.application, 'applique');
  const l = await b.preparer('list_backups', { limite: 5 });
  assert.equal(l.sauvegardes[0].avant_changement, v.change_id);
  assert.equal(l.sauvegardes[1].prise_le, new Date(base + 1004 * 60000).toISOString(), 'puis la plus récente des anciennes');
  const r = await b.preparer('prepare_restore_backup', { backup_id: l.sauvegardes[0].backup_id, apply_now: true });
  assert.equal(r.application, 'applique');
});

test('plus de 20 opérations, même ajoutées une à une : confirmation renforcée', async () => {
  const b = banc();
  let v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 100 });
  for (let i = 1; i <= 20; i++) v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 100 + i, add_to_change: v.change_id });
  assert.equal(v.niveau, 'renforce');
});

test('compléter ou recalculer garde les identifiants déjà rendus à l’IA', async () => {
  const b = banc();
  const a = await b.preparer('prepare_create_account', { type: 'livret', libelle: 'Livret neuf', etablissement_id: 'e_banque', cash: [{ montant: 100, affectation: 'precaution' }] });
  const id = Object.values(a.identifiants_crees[0])[0];
  const c = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1700, add_to_change: a.change_id });
  assert.equal(Object.values(c.identifiants_crees[0])[0], id);
  /* Les données changent : le recalcul garde la même racine d'identifiants. */
  const autre = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1600 });
  await valider(b, autre.change_id);
  const neuf = await recalculer(b.application, REGISTRE, c.change_id);
  assert.equal(Object.values(neuf.crees[0])[0], id);
  await valider(b, neuf.id);
  assert.ok(b.etat().comptes.some(x => x.id === id));
});

test('mois et relevés inexistants, devise de vente hors liste : refusés', async () => {
  const b = banc();
  for (const mois of ['2026-13', '2026-00']) {
    await assert.rejects(b.preparer('prepare_set_month_expenses', { mois, montants: { Courses: 1 } }), e => e.code === 'arguments');
    await assert.rejects(b.preparer('prepare_clear_month_expenses', { mois }), e => e.code === 'arguments');
  }
  await assert.rejects(b.preparer('prepare_set_monthly_statement', { releve: '2026-00', montants: { c_courant: 10 } }), e => e.code === 'arguments');
  await assert.rejects(b.preparer('prepare_set_monthly_statement', { releve: '2026-05-32', montants: { c_courant: 10 } }), e => e.code === 'arguments');
  await assert.rejects(b.preparer('prepare_update_sale', { vente_id: 's1', devise_origine: 'XXX' }), e => e.code === 'arguments');
});

test('quota du jour : au-delà, l’aperçu est refusé sans rien écrire ; un refus ne compte pas', async () => {
  const { MAX_APERCUS_JOUR } = await import('../src/ecriture/changements.js');
  const { aujourdhuiParis } = await import('../src/fuseau.js');
  const b = banc();
  const cle = `mcp:quota:${aujourdhuiParis(Date.now())}`;
  await assert.rejects(b.preparer('prepare_set_cash_balance', { compte_id: 'c_inconnu', affectation: 'courant', montant: 1 }));
  assert.equal(b.kv.donnees.get(cle), undefined);
  await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  assert.equal(b.kv.donnees.get(cle).valeur, '1');
  await b.kv.put(cle, String(MAX_APERCUS_JOUR));
  const avant = b.kv.ecritures().length;
  await assert.rejects(b.preparer('prepare_set_monthly_spending_goal', { montant: 1900 }), e => e.code === 'quota');
  assert.equal(b.kv.ecritures().length, avant);
});

/* --- la relecture de contrôle ---------------------------------------------- */

/* Un partage dont les identifiants sont tirés des noms, comme dans l'app. */
function etatPartage() {
  const e = structuredClone(etatStocke);
  e.budget.contributors = [{ id: 'mariedupont', name: 'Marie Dupont' }, { id: 'paul', name: 'Paul' }];
  e.budget.fixedCharges = [
    { label: 'Loyer', amount: 900, period: 'monthly', provider: '', shares: { mariedupont: 300, paul: 300 } },
    { label: 'Assurance', amount: 30, period: 'monthly', provider: '', shares: {} },
    { label: 'Box', amount: 40, period: 'monthly', provider: '' },
  ];
  return JSON.parse(JSON.stringify(noyauPour(e).Store.state));
}
const fuit = (x, ...mots) => mots.filter(m => JSON.stringify(x).includes(m));

test('partage aux identifiants tirés des noms : rien ne sort vers l’IA, ni dans les clés, ni dans les messages', async () => {
  const b = banc(etatPartage());
  const objets = (await executerEcriture('list_editable_objects', {}, b.apercu, 'client-test')).objets;
  const [ma, pa] = objets.personnes_du_partage.map(p => p.id);
  assert.deepEqual(fuit(objets, 'mariedupont', 'Marie', 'paul'), []);
  /* Des parts sur une charge qui n'en avait pas : l'objet entier change. */
  const v1 = await b.preparer('prepare_update_fixed_charge', { rang: 2, libelle_actuel: 'Box', parts: { [ma]: 20 } });
  assert.deepEqual(fuit(v1, 'mariedupont', 'Marie', '⟦'), [], JSON.stringify(v1.changements));
  assert.ok(JSON.stringify(v1.changements).includes(ma));
  /* Deux charges non contiguës retirées : le tableau se compare en bloc. */
  const v2 = await b.preparer('prepare_batch', { operations: [
    { operation: 'remove_fixed_charge', arguments: { rang: 2, libelle_actuel: 'Box' } },
    { operation: 'remove_fixed_charge', arguments: { rang: 0, libelle_actuel: 'Loyer' } },
  ] });
  assert.deepEqual(fuit(v2, 'mariedupont', 'paul', 'Marie', '⟦'), [], JSON.stringify(v2.changements));
  /* Une part modifiée, appliquée, puis l'app la touche : l'annulation en conflit ne nomme personne. */
  const v3 = await b.preparer('prepare_update_fixed_charge', { rang: 0, libelle_actuel: 'Loyer', parts: { [ma]: 350, [pa]: 250 } });
  await valider(b, v3.change_id);
  const e = b.etat();
  e.budget.fixedCharges[0].shares.mariedupont = 400;
  b.kv.donnees.set(CLE, { valeur: JSON.stringify(e), metadata: { revision: 'r1-00000000-0000-0000-0000-0000000000aa' } });
  const err = await b.preparer('prepare_undo_change', { change_id: v3.change_id }).catch(x => x);
  assert.equal(err.code, 'conflit_annulation');
  assert.deepEqual(fuit(err.message, 'mariedupont', 'paul'), [], err.message);
});

test('un identifiant brut deviné d’un nom est refusé comme un alias inconnu, sans le confirmer', async () => {
  const b = banc(etatPartage());
  const refus = async args => (await b.preparer('prepare_remove_household_member', args).catch(e => e)).message;
  const brut = await refus({ personne_id: 'mariedupont' });
  const absent = await refus({ personne_id: 'jeanmartin' });
  const alias = await refus({ personne_id: 'pers_000000000000' });
  assert.equal(brut, absent);
  assert.equal(brut, alias);
  const parts = await b.preparer('prepare_add_fixed_charge', { libelle: 'x', montant: 10, parts: { mariedupont: 5 } }).catch(e => e);
  assert.equal(parts.code, 'reference');
  assert.deepEqual(fuit(parts.message, 'mariedupont'), []);
});

test('un texte qui imite un jeton de personne reste du texte : pas d’oracle d’alias', async () => {
  const b = banc(etatPartage());
  const objets = (await executerEcriture('list_editable_objects', {}, b.apercu, 'client-test')).objets;
  const essai = '⟦personne:mariedupont⟧ ⟦personne:paul⟧';
  const v = await b.preparer('prepare_set_monthly_statement', { releve: '2026-11', montants: { c_courant: 3000 }, commentaire: essai });
  const texte = JSON.stringify(v);
  for (const p of objets.personnes_du_partage) assert.ok(!texte.includes(p.id), 'aucun alias rendu pour un jeton forgé');
  assert.ok(texte.includes('⟦personne:mariedupont⟧'), 'le texte saisi revient tel quel');
  /* La page du propriétaire montre aussi le texte tel qu'il sera écrit. */
  const page = await pageValidation(b, v.change_id);
  assert.ok(!page.includes('Marie Dupont'));
});

test('deux validations simultanées (double clic, deux onglets) n’appliquent le changement qu’une fois', async () => {
  for (const decalage of [0, 1, 3]) {
    const b = banc();
    const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
    const lent = { ...b.application, WEALTH: { ...b.application.WEALTH, get: async (...a) => { await new Promise(r => setTimeout(r, decalage)); return b.application.WEALTH.get(...a); } } };
    const [r1, r2] = await Promise.all([appliquer(b.application, REGISTRE, v.change_id), appliquer(lent, REGISTRE, v.change_id)]);
    assert.deepEqual([r1.resultat, r2.resultat].sort(), ['applique', 'deja_applique'], `décalage ${decalage}`);
    assert.equal(b.etat().budget.fixedCharges.filter(c => c.label === 'Netflix').length, 1);
    assert.equal((await statut(b.apercu, v.change_id)).statut, 'applique');
    assert.equal(JSON.parse(b.kv.donnees.get(`mcp:applique:${v.change_id}`).valeur).etat, 'applique');
    /* Un renvoi du formulaire plus tard : rien de plus. */
    assert.equal((await appliquer(b.application, REGISTRE, v.change_id)).resultat, 'deja_applique');
    await assert.rejects(recalculer(b.application, REGISTRE, v.change_id), e => e.code === 'statut');
    assert.equal(b.etat().budget.fixedCharges.filter(c => c.label === 'Netflix').length, 1);
  }
});

test('un recalcul dont l’original a été appliqué ne s’applique pas', async () => {
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  /* Un enregistrement « périmé » (relu d'un cache) pendant que l'original s'applique ailleurs. */
  await b.kv.put(`mcp:changement:${v.change_id}`, JSON.stringify({ ...(await statut(b.apercu, v.change_id)), statut: 'perime' }));
  const neuf = await recalculer(b.application, REGISTRE, v.change_id);
  assert.equal(neuf.recalculeDe, v.change_id);
  await b.kv.put(`mcp:applique:${v.change_id}`, JSON.stringify({ etat: 'applique', at: Date.now(), revision: 'r1-x' }));
  assert.equal((await appliquer(b.application, REGISTRE, neuf.id)).resultat, 'perime');
  assert.deepEqual(b.ecrituresEtat(), []);
});

test('un changement commencé il y a plus d’une heure ne se complète plus ; un abandon ne compte pas dans le quota, même atteint', async () => {
  const b = banc();
  const v = await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800 });
  const rec = await statut(b.apercu, v.change_id);
  await b.kv.put(`mcp:changement:${v.change_id}`, JSON.stringify({ ...rec, instantCalcul: Date.now() - 61 * 60 * 1000 }));
  await assert.rejects(b.preparer('prepare_set_monthly_spending_goal', { montant: 1900, add_to_change: v.change_id }), e => e.code === 'ajout_impossible');
  const { aujourdhuiParis } = await import('../src/fuseau.js');
  const cle = `mcp:quota:${aujourdhuiParis(Date.now())}`;
  const { MAX_APERCUS_JOUR } = await import('../src/ecriture/changements.js');
  await b.kv.put(cle, String(MAX_APERCUS_JOUR));
  /* Le quota est atteint : l'aperçu déjà compté s'abandonne quand même, sans compter. */
  assert.equal((await executerEcriture('cancel_change', { change_id: v.change_id }, b.apercu, 'client-test')).statut, 'refuse');
  assert.equal(Number(b.kv.donnees.get(cle).valeur), MAX_APERCUS_JOUR);
  await assert.rejects(b.preparer('prepare_set_monthly_spending_goal', { montant: 1950 }), e => e.code === 'quota');
});

test('page du propriétaire : un changement en entier, en consultation seule', async () => {
  const b = banc();
  const long = 'début ' + 'x'.repeat(1200) + ' FIN-VISIBLE';
  const v = await b.preparer('prepare_set_monthly_statement', { releve: '2026-11', montants: { c_courant: 3000 }, commentaire: long });
  const page = await pageValidation(b, v.change_id);
  assert.ok(page.includes('FIN-VISIBLE'), 'la valeur est visible en entier');
  assert.match(page, /<details>/);
  /* Une quantité à six décimales s'affiche sans arrondi. */
  const q = await b.preparer('prepare_update_position', { position_id: 'p_or', quantite: 1.234567 });
  assert.ok((await pageValidation(b, q.change_id)).includes('1.234567'), 'pleine précision');
  /* Aucun bouton : la page ne fait rien appliquer. */
  assert.ok(!/<form/.test(page));
  await valider(b, v.change_id);
  assert.match(await pageValidation(b, v.change_id), /Appliquée le/);
});

/* --- troisième relecture : idempotence, reprise, annulation, niveaux ------- */

function kvQuiLitMal(kv, quand) {
  return { ...kv, get: async (cle, ...r) => { if (quand(cle)) throw new Error('lecture impossible simulée'); return kv.get(cle, ...r); } };
}
const netflix = b => b.etat().budget.fixedCharges.filter(c => /^Netflix/.test(c.label));

test('suspension posée pendant une application : rien n’est écrit, le changement reste en attente', async () => {
  /* Entre la sauvegarde et l'écriture. */
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  const kv = b.application.WEALTH;
  const env = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => { const x = await kv.put(cle, ...r); if (cle.includes(':backup:mcp:')) await suspendreEcritures(b.application, true); return x; } } };
  assert.equal((await appliquer(env, REGISTRE, v.change_id)).resultat, 'suspendu');
  assert.equal(b.ecrituresEtat().length, 0);
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'en_attente');
  /* Pendant la pause qui suit une écriture refusée (une écriture par seconde). */
  await suspendreEcritures(b.application, false);
  let refus = 0;
  const env2 = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => {
    if (cle === CLE && !refus++) { await suspendreEcritures(b.application, true); throw new Error('KV PUT failed: 429 Too Many Requests'); }
    return kv.put(cle, ...r);
  } } };
  assert.equal((await appliquer(env2, REGISTRE, v.change_id)).resultat, 'suspendu');
  assert.equal(b.ecrituresEtat().length, 0);
  assert.equal(netflix(b).length, 0);
  /* Reprise : le même changement s'applique, une fois. */
  await suspendreEcritures(b.application, false);
  await valider(b, v.change_id);
  assert.equal(netflix(b).length, 1);
});

test('une même clé pour deux demandes différentes : jamais de faux succès', async () => {
  for (let tour = 0; tour < 4; tour++) {
    const b = banc();
    const essai = libelle => b.preparer('prepare_add_fixed_charge', { libelle, montant: 13, idempotency_key: 'cle-partagee-1', apply_now: true }).then(v => ({ v }), e => ({ e }));
    const [a, c] = await Promise.all([essai('Netflix A'), essai('Netflix B')]);
    const libelles = netflix(b).map(x => x.label);
    assert.equal(libelles.length, 1, `une seule charge (tour ${tour})`);
    for (const [r, libelle] of [[a, 'Netflix A'], [c, 'Netflix B']]) {
      if (r.v && ['applique', 'deja_applique'].includes(r.v.application)) assert.deepEqual(libelles, [libelle], 'un succès annoncé est celui de la charge enregistrée');
      else assert.ok(['idempotence', 'indisponible'].includes(r.e?.code) || ['conflit', 'perime', 'incertain'].includes(r.v?.application), JSON.stringify(r.e?.message || r.v));
    }
  }
});

test('une clé réutilisée après expiration de ses enregistrements : nouvelle génération, nouveaux identifiants', async () => {
  const b = banc();
  const a = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix A', montant: 13, idempotency_key: 'cle-expiree-1', apply_now: true });
  assert.equal(a.application, 'applique');
  for (const k of [...b.kv.donnees.keys()]) if (k.startsWith('mcp:')) b.kv.donnees.delete(k);
  const c = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix B', montant: 15, idempotency_key: 'cle-expiree-1', apply_now: true });
  assert.equal(c.application, 'applique', JSON.stringify(c.motif));
  assert.notEqual(c.change_id, a.change_id, 'une génération, un identifiant');
  assert.notEqual(c.revision_apres, a.revision_apres, 'autre révision cible');
  assert.deepEqual(netflix(b).map(x => x.label), ['Netflix A', 'Netflix B']);
  /* Même cas avec des objets à identifiant : deux comptes distincts. */
  const d = await b.preparer('prepare_create_account', { type: 'livret', libelle: 'Livret clé 1', etablissement_id: 'e_banque', idempotency_key: 'cle-expiree-2', apply_now: true });
  for (const k of [...b.kv.donnees.keys()]) if (k.startsWith('mcp:')) b.kv.donnees.delete(k);
  const f = await b.preparer('prepare_create_account', { type: 'livret', libelle: 'Livret clé 2', etablissement_id: 'e_banque', idempotency_key: 'cle-expiree-2', apply_now: true });
  assert.equal(f.application, 'applique');
  assert.notEqual(d.identifiants_crees[0].compte_id, f.identifiants_crees[0].compte_id);
  assert.equal(b.etat().comptes.filter(x => /^Livret clé/.test(x.libelle)).length, 2);
});

test('apply_now exige une clé ; une panne après l’écriture rend l’identifiant et une issue incertaine', async () => {
  const b = banc();
  await assert.rejects(executerEcriture('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, apply_now: true }, b.application, 'client-test'), e => e.code === 'arguments');
  await assert.rejects(executerEcriture('prepare_undo_change', { change_id: 'ch_00112233445566778899aabb', apply_now: true }, b.application, 'client-test'), e => e.code === 'arguments');
  assert.equal(b.ecrituresEtat().length, 0);
  /* Annotations MCP : un prepare_* sans clé n'est pas idempotent. */
  const s = creerServeur(b.application, ['longward.lecture', 'longward.ecriture'], 'client-test');
  assert.equal(s._registeredTools.prepare_add_fixed_charge.annotations.idempotentHint, false);
  assert.equal(s._registeredTools.apply_change.annotations.idempotentHint, true);
  assert.equal(s._registeredTools.cancel_change.annotations.destructiveHint, false);
  /* L'état est écrit, puis tout s'arrête : l'erreur porte le change_id. */
  const kv = b.application.WEALTH;
  const env = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => { if (cle.startsWith('mcp:applique:')) throw new Error('panne simulée'); return kv.put(cle, ...r); } } };
  const e = await executerEcriture('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-panne-1', apply_now: true }, env, 'client-test').catch(x => x);
  assert.equal(e.code, 'incertain');
  const id = /ch_[0-9a-f]{24}/.exec(e.message)?.[0];
  assert.ok(id, e.message);
  assert.equal(netflix(b).length, 1);
  assert.equal((await executerEcriture('get_change_status', { change_id: id }, b.apercu, 'client-test')).statut, 'applique');
  /* Le même appel rejoué : rien de plus. */
  const r = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-panne-1', apply_now: true });
  assert.equal(r.application, 'deja_applique');
  assert.equal(netflix(b).length, 1);
});

test('rejouer le retrait d’une personne, seul ou dans un lot, ne dépend pas de l’état actuel', async () => {
  const b = banc();
  const alias = (await executerEcriture('list_editable_objects', {}, b.apercu, 'client-test')).objets.personnes_du_partage[0].id;
  const args = { personne_id: alias, idempotency_key: 'cle-retrait-1', apply_now: true };
  assert.equal((await b.preparer('prepare_remove_household_member', args)).application, 'applique');
  const r = await b.preparer('prepare_remove_household_member', args);
  assert.equal(r.rejoue, true);
  assert.equal(r.application, 'deja_applique');
  /* Dans un lot. */
  const b2 = banc();
  const lot = { operations: [{ operation: 'remove_household_member', arguments: { personne_id: alias } }, { operation: 'set_monthly_spending_goal', arguments: { montant: 1750 } }], idempotency_key: 'cle-retrait-2', apply_now: true };
  assert.equal((await b2.preparer('prepare_batch', lot)).application, 'applique');
  const r2 = await b2.preparer('prepare_batch', lot);
  assert.deepEqual([r2.rejoue, r2.application], [true, 'deja_applique']);
  assert.equal(b2.ecrituresEtat().length, 1);
});

test('une lecture KV impossible n’est jamais prise pour une absence', async () => {
  /* Application interrompue après l'écriture, puis l'app enregistre : incertain. */
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  await assert.rejects(appliquer({ ...b.application, WEALTH: kvQuiTombe(b.application.WEALTH, cle => cle === `mcp:applique:${v.change_id}`) }, REGISTRE, v.change_id));
  const e = b.kv.donnees.get(CLE);
  b.kv.donnees.set(CLE, { valeur: e.valeur, metadata: { revision: 'r1-00000000-0000-0000-0000-0000000000b7' } });
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'incertain');
  /* La tentative devient illisible : l'appel échoue, il ne repasse pas « en attente » ni « périmé ». */
  const malLu = { ...b.application, WEALTH: kvQuiLitMal(b.application.WEALTH, cle => cle.startsWith('mcp:tentative:')) };
  await assert.rejects(statut(malLu, v.change_id), x => x.code === 'indisponible');
  await assert.rejects(appliquer(malLu, REGISTRE, v.change_id), x => x.code === 'indisponible');
  assert.equal(lireBrut(b, v.change_id).statut, 'en_attente', 'enregistrement intact');
  assert.equal((await statut(b.apercu, v.change_id)).statut, 'incertain');
  /* Le contrôle de lignée illisible : pas de refus définitif, pas de message technique. */
  const b2 = banc();
  const w = await b2.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  const malLu2 = { ...b2.application, WEALTH: kvQuiLitMal(b2.application.WEALTH, cle => cle.startsWith('mcp:lignee')) };
  const err = await appliquer(malLu2, REGISTRE, w.change_id).catch(x => x);
  assert.equal(err.code, 'indisponible');
  assert.ok(!/simulée/.test(err.message));
  assert.equal((await statut(b2.apercu, w.change_id)).statut, 'en_attente');
  await valider(b2, w.change_id);
});

test('lignée : une branche écartée ne garde pas la réservation ; une branche en place bloque les autres', async () => {
  const b = banc();
  const a = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  const kv = b.application.WEALTH;
  const reservation = () => b.kv.donnees.get([...b.kv.donnees.keys()].find(k => k.startsWith('mcp:lignee-reserve:')))?.valeur;
  /* A réserve la lignée, pose sa tentative, puis l'app enregistre juste avant l'écriture : A est écartée. */
  const course = { ...kv, put: async (cle, ...r) => {
    const x = await kv.put(cle, ...r);
    if (cle.startsWith(`mcp:tentative:${a.change_id}:`)) { const e = b.kv.donnees.get(CLE); b.kv.donnees.set(CLE, { valeur: e.valeur, metadata: { revision: 'r1-00000000-0000-0000-0000-0000000000c1' } }); }
    return x;
  } };
  assert.equal((await appliquer({ ...b.application, WEALTH: course }, REGISTRE, a.change_id)).resultat, 'conflit');
  assert.equal(reservation(), a.change_id);
  assert.equal(netflix(b).length, 0);
  /* Deux recalculs concurrents de A : B et C, deux branches de la même lignée. */
  const brutA = b.kv.donnees.get(`mcp:changement:${a.change_id}`);
  const bRec = await recalculer(b.application, REGISTRE, a.change_id);
  b.kv.donnees.set(`mcp:changement:${a.change_id}`, brutA);
  const cRec = await recalculer(b.application, REGISTRE, a.change_id);
  assert.notEqual(bRec.id, cRec.id);
  /* B écrit l'état puis s'arrête avant la finalisation : la réservation passe de A (écartée) à B. */
  await assert.rejects(appliquer({ ...b.application, WEALTH: kvQuiTombe(kv, cle => cle === `mcp:applique:${bRec.id}`) }, REGISTRE, bRec.id));
  assert.equal(netflix(b).length, 1);
  assert.equal(reservation(), bRec.id);
  assert.ok(![...b.kv.donnees.keys()].some(k => k.startsWith('mcp:lignee:')), 'la lignée appliquée n’est pas encore écrite');
  /* C ne s'applique pas, et ne se recalcule pas : B est en place. */
  const rc = await appliquer(b.application, REGISTRE, cRec.id);
  assert.equal(rc.resultat, 'perime');
  assert.match(rc.rec.motif, /Une autre version de ce changement/);
  await assert.rejects(recalculer(b.application, REGISTRE, cRec.id), e => e.code === 'deja_applique');
  assert.equal(netflix(b).length, 1);
  assert.equal(b.ecrituresEtat().length, 1);
});

test('rejouer une application déjà faite complète journal, lignée et lien d’annulation', async () => {
  for (const panne of ['mcp:journal:', 'mcp:lignee:']) {
    const b = banc();
    const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
    const r = await appliquer({ ...b.application, WEALTH: kvQuiTombe(b.application.WEALTH, cle => cle.startsWith(panne)) }, REGISTRE, v.change_id);
    assert.equal(r.resultat, 'applique');
    assert.ok(![...b.kv.donnees.keys()].some(k => k.startsWith(panne)), panne);
    assert.equal((await b.preparer('apply_change', { change_id: v.change_id })).application, 'deja_applique');
    assert.ok([...b.kv.donnees.keys()].some(k => k.startsWith(panne)), `${panne} complété`);
    assert.equal(b.ecrituresEtat().length, 1);
  }
  /* Le lien d'annulation sur le changement défait. */
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-lien-1', apply_now: true });
  const u = await b.preparer('prepare_undo_change', { change_id: v.change_id });
  const r = await appliquer({ ...b.application, WEALTH: kvQuiTombe(b.application.WEALTH, cle => cle === `mcp:changement:${v.change_id}`) }, REGISTRE, u.change_id);
  assert.equal(r.resultat, 'applique');
  assert.equal((await statut(b.apercu, v.change_id)).annulePar, undefined);
  assert.equal((await b.preparer('apply_change', { change_id: u.change_id })).application, 'deja_applique');
  assert.equal((await statut(b.apercu, v.change_id)).annulePar, u.change_id);
});

test('annuler la création d’une catégorie ou son renommage ne sort aucune dépense des totaux', async () => {
  const b = banc();
  const c = await b.preparer('prepare_add_expense_category', { nom: 'Loisirs fictifs', idempotency_key: 'cle-cat-1', apply_now: true });
  await b.preparer('prepare_set_month_expenses', { mois: '2026-11', montants: { 'Loisirs fictifs': 42 }, idempotency_key: 'cle-cat-2', apply_now: true });
  const total = vueApp(b.etat()).depenses['2026-11'];
  const err = await b.preparer('prepare_undo_change', { change_id: c.change_id }).catch(e => e);
  assert.equal(err.code, 'conflit_annulation', err.message);
  assert.match(err.message, /Loisirs fictifs/);
  assert.equal(vueApp(b.etat()).depenses['2026-11'], total);
  /* Renommer, saisir sous le nouveau nom, puis annuler le renommage : refusé. */
  const r = await b.preparer('prepare_rename_expense_category', { nom: 'Restaurants', nouveau_nom: 'Sorties', idempotency_key: 'cle-cat-3', apply_now: true });
  await b.preparer('prepare_set_month_expenses', { mois: '2026-10', montants: { Sorties: 30 }, idempotency_key: 'cle-cat-4', apply_now: true });
  const total2 = vueApp(b.etat()).depenses['2026-10'];
  assert.equal((await b.preparer('prepare_undo_change', { change_id: r.change_id }).catch(e => e)).code, 'conflit_annulation');
  assert.equal(vueApp(b.etat()).depenses['2026-10'], total2);
});

test('annuler la suppression de plusieurs éléments sans identifiant : totale, partielle, non contiguë', async () => {
  const depart = structuredClone(etatStocke);
  depart.budget.income = [{ label: 'Salaire', amount: 3500 }, { label: 'Prime annuelle', amount: 2400, period: 'an' }, { label: 'Loyer perçu', amount: 600 }];
  for (const rangs of [[2, 1, 0], [1, 0], [2, 0], [1]]) {
    const b = banc(depart);
    const avant = b.etat().budget.income;
    const v = await b.preparer('prepare_batch', { operations: rangs.map(rang => ({ operation: 'remove_income', arguments: { rang, libelle_actuel: avant[rang].label } })), idempotency_key: `cle-rev-${rangs.join('-')}`, apply_now: true });
    assert.equal(v.application, 'applique');
    const u = await b.preparer('prepare_undo_change', { change_id: v.change_id, idempotency_key: `cle-ann-${rangs.join('-')}`, apply_now: true });
    assert.equal(u.application, 'applique', JSON.stringify(rangs));
    assert.deepEqual(b.etat().budget.income, avant, `rangs ${rangs}`);
  }
});

test('les ancres de tableau ne se copient qu’une fois : une grosse restauration reste petite', async () => {
  const depart = structuredClone(etatStocke);
  depart.budget.fixedCharges = Array.from({ length: 300 }, (_, i) => ({ label: `Charge fictive ${i}`, amount: 10 + i, period: 'monthly', provider: '' }));
  const b = banc(depart);
  await b.preparer('prepare_set_monthly_spending_goal', { montant: 1800, idempotency_key: 'cle-gros-1', apply_now: true });
  /* L'app modifie les 300 montants. */
  const e = b.etat();
  e.budget.fixedCharges.forEach(c => { c.amount += 1; });
  b.kv.donnees.set(CLE, { valeur: JSON.stringify(e), metadata: { revision: 'r1-00000000-0000-0000-0000-0000000000d1' } });
  const sauvegarde = (await executerEcriture('list_backups', {}, b.apercu, 'client-test')).sauvegardes[0].backup_id;
  const r = await b.preparer('prepare_restore_backup', { backup_id: sauvegarde, idempotency_key: 'cle-gros-2', apply_now: true });
  assert.equal(r.application, 'applique');
  const taille = b.kv.donnees.get(`mcp:changement:${r.change_id}`).valeur.length;
  const etat = JSON.stringify(depart.budget.fixedCharges).length;
  assert.ok(taille < 12 * etat, `enregistrement de ${taille} octets pour un tableau de ${etat}`);
  assert.equal(lireBrut(b, r.change_id).entrees.filter(x => x.tableau && 'apres' in x.tableau).length, 1, 'une seule copie du tableau');
  assert.equal((await b.preparer('prepare_undo_change', { change_id: r.change_id, idempotency_key: 'cle-gros-3', apply_now: true })).application, 'applique');
  assert.deepEqual(b.etat().budget.fixedCharges.map(c => c.amount), e.budget.fixedCharges.map(c => c.amount));
});

test('page du propriétaire : un compte supprimé s’y lit en entier, notes, numéro et parts compris', async () => {
  const depart = structuredClone(etatStocke);
  Object.assign(depart.comptes.find(c => c.id === 'c_vieux'), { cash: [{ montant: 0, affectation: 'precaution', saisiLe: '2022-12-31' }], lignes: [{ id: 'l_vx', libelle: 'Ligne close', valeur: 0, detail: { a: [1, 2], b: 'imbriqué' } }] });
  const b = banc(depart);
  const v = await b.preparer('prepare_delete_account', { compte_id: 'c_vieux' });
  assert.ok(!JSON.stringify(v).includes(SENTINELLE), 'l’IA ne voit rien de privé');
  const page = await pageValidation(b, v.change_id);
  assert.ok(page.includes(`${SENTINELLE}-notes-c_vieux`), 'les notes');
  assert.ok(page.includes(`${SENTINELLE}-numero-c_vieux`), 'le numéro');
  assert.match(page, /affectation/, 'les parts de cash, objet par objet');
  assert.match(page, /imbriqué/, 'les valeurs imbriquées');
  assert.ok(!page.includes('(1 élément)') && !page.includes('éléments)'));
});

test('le niveau suit les effets : une donnée effacée rend le changement renforcé', async () => {
  const b = banc();
  /* « remplacer » sans montant ne vide pas un mois en silence. */
  await assert.rejects(b.preparer('prepare_set_month_expenses', { mois: '2026-01', montants: {}, mode: 'remplacer', note: 'x' }), e => e.code === 'valeur');
  const remplace = await b.preparer('prepare_set_month_expenses', { mois: '2026-01', montants: { Courses: 100 }, mode: 'remplacer' });
  assert.equal(remplace.niveau, 'renforce', 'les autres catégories du mois sont vidées');
  const complete = await b.preparer('prepare_set_month_expenses', { mois: '2026-01', montants: { Courses: 101 } });
  assert.equal(complete.niveau, 'simple');
  /* Remplacer en gardant toutes les catégories du mois reste un remplacement. */
  const memes = await b.preparer('prepare_set_month_expenses', { mois: '2026-02', montants: { Courses: 421, Restaurants: 91 }, mode: 'remplacer' });
  assert.equal(memes.niveau, 'renforce');
  /* Annuler une création retire ce qu'elle avait créé. */
  const c = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-niv-1', apply_now: true });
  assert.equal(c.niveau, 'simple');
  assert.equal((await b.preparer('prepare_undo_change', { change_id: c.change_id })).niveau, 'renforce');
  /* Un réglage d'affichage n'en est pas un. */
  assert.equal((await b.preparer('prepare_set_reminders', { action: 'taire_rappel', rappel: 'releve' })).niveau, 'simple');
});

test('ventes en devise : dates et montants d’origine contrôlés, pas de change sur une vente en devise de base', async () => {
  const depart = structuredClone(etatStocke);
  depart.sales.push({ id: 's_usd', date: '2026-03-02', name: 'Titre fictif US', qty: 0, price: 0, gross: 1000, realised: 100, declaree: true, currency: 'USD', grossOriginal: 1100, fxSell: 1.1, fxDate: '2026-03-02', fxSource: 'saisi' });
  const b = banc(depart);
  for (const args of [{ change_date: '2026-02-31' }, { montant_origine: -10 }, { montant_origine: 2e12 }, { devise_origine: '', change: 1.2 }, { devise_origine: 'EUR', montant_origine: 1000 }]) {
    await assert.rejects(b.preparer('prepare_update_sale', { vente_id: 's_usd', ...args }), e => e.code === 'valeur', JSON.stringify(args));
  }
  assert.equal((await b.preparer('prepare_update_sale', { vente_id: 's_usd', change: 1.12, change_date: '2026-03-03' })).statut, 'en_attente');
  await assert.rejects(b.preparer('prepare_sell_position', { position_id: 'p_or', date: '2026-12-01', quantite: 1, prix_unitaire: 100, change_date: '2026-02-30' }), e => e.code === 'valeur');
  await assert.rejects(b.preparer('prepare_sell_position', { position_id: 'p_or', date: '2026-12-01', quantite: 1, prix_unitaire: 100, change: -1 }), e => e.code === 'valeur');
  /* Une ligne en devise de base se vend sans change, ni date ni source de change. */
  for (const x of [{ change: 2 }, { change: 1 }, { change_date: '2026-01-01' }, { change_source: 'saisi' }]) {
    await assert.rejects(b.preparer('prepare_sell_position', { position_id: 'p_etf', date: '2026-01-01', quantite: 40, prix_unitaire: 95.5, destination: { compte_id: 'c_pea', affectation: 'investir' }, ...x }),
      e => e.code === 'valeur', JSON.stringify(x));
  }
  const vente = await b.preparer('prepare_sell_position', { position_id: 'p_etf', date: '2026-01-01', quantite: 40, prix_unitaire: 95.5, destination: { compte_id: 'c_pea', affectation: 'investir' }, apply_now: true });
  assert.equal(vente.application, 'applique');
  const s = b.etat().sales.find(x => x.name === 'ETF Monde fictif');
  assert.deepEqual([s.gross, s.fxSell], [3820, 1]);
});

test('un ancien change_id ne désigne jamais une demande faite plus tard sous la même clé', async () => {
  const b = banc();
  const a = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix A', montant: 13, idempotency_key: 'cle-generation-1', apply_now: true });
  assert.equal(a.application, 'applique');
  for (const k of [...b.kv.donnees.keys()]) if (k.startsWith('mcp:')) b.kv.donnees.delete(k);
  const c = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix B', montant: 15, idempotency_key: 'cle-generation-1' });
  assert.equal(c.statut, 'en_attente');
  assert.notEqual(c.change_id, a.change_id);
  /* L'ancien identifiant n'applique rien : B reste en attente. */
  await b.preparer('apply_change', { change_id: a.change_id }).then(v => assert.notEqual(v.application, 'applique'), () => {});
  assert.deepEqual(netflix(b).map(x => x.label), ['Netflix A']);
  assert.equal((await statut(b.apercu, c.change_id)).statut, 'en_attente');
  /* La même demande, rejouée sous sa clé, rend B. */
  const r = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix B', montant: 15, idempotency_key: 'cle-generation-1' });
  assert.equal(r.change_id, c.change_id);
});

test('rotation de la clé des cookies : rejouer une demande appliquée la retrouve, sans doublon', async () => {
  const b = banc();
  const args = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-rotation-1', apply_now: true };
  const a = await b.preparer('prepare_add_fixed_charge', args);
  assert.equal(a.application, 'applique');
  const env = { ...b.application, CLE_COOKIE: 'autre-cle-cookie-fictive-0123456789abcdefghijklmnopqrstuv' };
  const v = await executerEcriture('prepare_add_fixed_charge', args, env, 'client-test');
  assert.equal(v.change_id, a.change_id);
  assert.equal(v.application, 'deja_applique');
  assert.equal(netflix(b).length, 1);
});

test('un complément ne part que de l’état de son aperçu : une modification intervenue depuis le fait refuser', async () => {
  const courant = b => b.etat().comptes.find(c => c.id === 'c_courant').cash.find(p => p.affectation === 'courant').montant;
  for (const applyNow of [false, true]) {
    const b = banc();
    const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 100 });
    await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 200, apply_now: true });
    await assert.rejects(b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, add_to_change: v.change_id, ...(applyNow ? { apply_now: true } : {}) }),
      e => e.code === 'ajout_impossible', `apply_now ${applyNow}`);
    assert.equal(courant(b), 200, 'la modification intervenue reste');
    assert.equal(netflix(b).length, 0);
  }
  /* Sans modification intermédiaire, le complément s'applique avec l'aperçu. */
  const b = banc();
  const v = await b.preparer('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 100 });
  const c = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, add_to_change: v.change_id, apply_now: true });
  assert.equal(c.application, 'applique');
  assert.deepEqual([courant(b), netflix(b).length], [100, 1]);
});

test('finalisation : un marqueur d’une autre génération ne donne ni succès, ni journal, ni lignée', async () => {
  const autre = { etat: 'applique', at: Date.now(), revisionAvant: 'r1-fictif', revision: 'r1-00000000-0000-0000-0000-autregenerat' };
  const traces = b => [...b.kv.donnees.keys()].filter(k => k.startsWith('mcp:journal:') || k.startsWith('mcp:lignee:'));
  /* Posé par un autre essai entre l'écriture de l'état et la finalisation. */
  {
    const b = banc();
    const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
    const kv = b.application.WEALTH;
    const env = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => { const x = await kv.put(cle, ...r); if (cle === CLE) await kv.put(`mcp:applique:${v.change_id}`, JSON.stringify(autre)); return x; } } };
    const r = await appliquer(env, REGISTRE, v.change_id);
    assert.equal(r.resultat, 'incertain');
    assert.deepEqual(traces(b), []);
    assert.equal((await statut(b.apercu, v.change_id)).statut, 'incertain');
  }
  /* Retrouvé après un échec d'écriture du marqueur. */
  {
    const b = banc();
    const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
    const kv = b.application.WEALTH;
    const env = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => {
      if (cle.startsWith('mcp:applique:')) { await kv.put(cle, JSON.stringify(autre)); throw new Error('KV PUT failed: 500 Internal Server Error'); }
      return kv.put(cle, ...r);
    } } };
    const r = await appliquer(env, REGISTRE, v.change_id);
    assert.equal(r.resultat, 'incertain');
    assert.deepEqual(traces(b), []);
  }
});

test('suspension avant toute écriture : la tentative est écartée, une modification de l’app ensuite ne rend rien incertain', async () => {
  const suspendAuPoseDeTentative = b => {
    const kv = b.application.WEALTH;
    return { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => { const x = await kv.put(cle, ...r); if (cle.startsWith('mcp:tentative:')) await suspendreEcritures(b.application, true); return x; } } };
  };
  for (const abandon of [false, true]) {
    const b = banc();
    const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
    assert.equal((await appliquer(suspendAuPoseDeTentative(b), REGISTRE, v.change_id)).resultat, 'suspendu');
    assert.equal(b.ecrituresEtat().length, 0);
    await suspendreEcritures(b.application, false);
    if (abandon) assert.equal((await b.preparer('cancel_change', { change_id: v.change_id })).statut, 'refuse');
    /* L'app enregistre ensuite. */
    const e = b.etat();
    e.budget.monthlyTarget = 1300;
    b.kv.donnees.set(CLE, { valeur: JSON.stringify(e), metadata: { revision: 'r1-11111111-2222-3333-4444-555555555555' } });
    assert.equal((await statut(b.apercu, v.change_id)).statut, abandon ? 'refuse' : 'en_attente');
  }
  /* Reprise sans modification : une nouvelle tentative, une application. */
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  assert.equal((await appliquer(suspendAuPoseDeTentative(b), REGISTRE, v.change_id)).resultat, 'suspendu');
  await suspendreEcritures(b.application, false);
  await valider(b, v.change_id);
  assert.equal(netflix(b).length, 1);
});

test('déplacer des titres : le compte quitté et celui qui les reçoit figurent dans les effets', async () => {
  const b = banc();
  const v = await b.preparer('prepare_update_position', { position_id: 'p_etf', compte_id: 'c_cto' });
  assert.deepEqual(v.effets.comptes.map(c => c.id).sort(), ['c_cto', 'c_pea']);
  const pea = v.effets.comptes.find(c => c.id === 'c_pea');
  assert.ok(pea.valeur.apres < pea.valeur.avant, JSON.stringify(pea));
  /* Plusieurs comptes de départ. */
  const depart = structuredClone(etatStocke);
  depart.comptes.push({ ...structuredClone(depart.comptes.find(c => c.id === 'c_cto')), id: 'c_cto2', libelle: 'CTO fictif 2', cash: [] });
  const b2 = banc(depart);
  const r = await b2.preparer('prepare_reclassify_positions', { position_ids: ['p_etf', 'p_or'], compte_id: 'c_cto2' });
  assert.deepEqual(r.effets.comptes.map(c => c.id).sort(), ['c_cto', 'c_cto2', 'c_pea']);
});

test('la page des autorisations lit toutes les pages de droits OAuth, pour l’affichage et la révocation', async () => {
  const { pagesProprietaire } = await import('../src/validation.js');
  const { sceller } = await import('../src/connexion.js');
  const b = banc();
  const conf = { origine: 'https://' + HOTE, cleCookie: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz',
    issuer: 'https://equipe-fictive.cloudflareaccess.com/cdn-cgi/access/sso/oidc/client-fictif' };
  const maintenant = Math.floor(Date.now() / 1000);
  const cookie = await sceller(conf.cleCookie, '__Host-lw-session', { v: 1, e: maintenant + 3600, a: maintenant, n: 'n'.repeat(22) });
  const droits = [
    { id: 'g_page1', clientId: 'cl1', metadata: { client: 'Client fictif page 1' }, scope: ['longward.read'], createdAt: maintenant },
    { id: 'g_page2', clientId: 'cl2', metadata: { client: 'Client fictif page 2' }, scope: ['longward.read'], createdAt: maintenant },
  ];
  const revoques = [];
  const fournisseur = {
    listUserGrants: async (u, o = {}) => (o.cursor === 'page-2' ? { items: droits.slice(1) } : { items: droits.slice(0, 1), cursor: 'page-2' }),
    revokeGrant: async id => { revoques.push(id); },
  };
  const env = { ...b.application, OAUTH_PROVIDER: fournisseur };
  const entete = { Cookie: `__Host-lw-session=${cookie}` };
  const html = await (await pagesProprietaire(new Request(`https://${HOTE}/autorisations`, { headers: entete }), env, conf)).text();
  assert.ok(html.includes('Client fictif page 1') && html.includes('Client fictif page 2'));
  /* Le formulaire de révocation du droit de la deuxième page. */
  const form = html.split('<form').find(f => f.includes('value="g_page2"'));
  const jeton = /name="jeton" value="([^"]+)"/.exec(form)[1];
  const corps = new URLSearchParams({ jeton, action: 'revoquer', grant: 'g_page2' }).toString();
  const r = await pagesProprietaire(new Request(`https://${HOTE}/autorisations`, { method: 'POST', body: corps,
    headers: { ...entete, 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://' + HOTE, 'Sec-Fetch-Site': 'same-origin' } }), env, conf);
  assert.equal(r.status, 200);
  assert.deepEqual(revoques, ['g_page2']);
});

test('un renvoi d’idempotence sans changement lisible : jamais de seconde application ; une préparation interrompue se reprend', async () => {
  const b = banc();
  const args = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-renvoi-1', apply_now: true };
  const a = await b.preparer('prepare_add_fixed_charge', args);
  assert.equal(a.application, 'applique');
  /* L'enregistrement momentanément illisible ; renvoi, marqueur et état en place. */
  const rec = b.kv.donnees.get(`mcp:changement:${a.change_id}`);
  b.kv.donnees.delete(`mcp:changement:${a.change_id}`);
  await assert.rejects(b.preparer('prepare_add_fixed_charge', args), e => e.code === 'indisponible');
  assert.equal(netflix(b).length, 1);
  /* Sans marqueur lisible non plus : l'état a bougé depuis la préparation. */
  const m = b.kv.donnees.get(`mcp:applique:${a.change_id}`);
  b.kv.donnees.delete(`mcp:applique:${a.change_id}`);
  await assert.rejects(b.preparer('prepare_add_fixed_charge', args), e => e.code === 'indisponible');
  assert.equal(netflix(b).length, 1);
  /* De nouveau lisible : le rejeu rend le changement appliqué. */
  b.kv.donnees.set(`mcp:changement:${a.change_id}`, rec);
  b.kv.donnees.set(`mcp:applique:${a.change_id}`, m);
  const r = await b.preparer('prepare_add_fixed_charge', args);
  assert.deepEqual([r.change_id, r.application], [a.change_id, 'deja_applique']);
  assert.equal(netflix(b).length, 1);
  /* Abandonné, expiré ou remplacé, puis illisible : rien ne le ressuscite. */
  for (const devenir of ['abandon', 'expire', 'remplace']) {
    const b3 = banc();
    const args3 = { libelle: 'Netflix', montant: 13, idempotency_key: `cle-renvoi-${devenir}` };
    const p = await b3.preparer('prepare_add_fixed_charge', args3);
    if (devenir === 'abandon') await b3.preparer('cancel_change', { change_id: p.change_id });
    if (devenir === 'expire') { const x = lireBrut(b3, p.change_id); x.expireLe = Date.now() - 1000; b3.kv.donnees.set(`mcp:changement:${p.change_id}`, { valeur: JSON.stringify(x), metadata: null }); }
    if (devenir === 'remplace') await b3.preparer('prepare_set_reminders', { action: 'taire_rappel', rappel: 'releve', add_to_change: p.change_id });
    b3.kv.donnees.delete(`mcp:changement:${p.change_id}`);
    await assert.rejects(b3.preparer('prepare_add_fixed_charge', { ...args3, apply_now: true }), e => e.code === 'indisponible', devenir);
    assert.equal(netflix(b3).length, 0, devenir);
  }
  /* Panne entre l'écriture du changement et celle de son renvoi : l'aperçu
     reste orphelin (jamais appliqué), un nouvel essai prépare une nouvelle
     génération, appliquée une fois. */
  const b2 = banc();
  const args2 = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-renvoi-2' };
  const p = await b2.preparer('prepare_add_fixed_charge', args2);
  for (const k of [...b2.kv.donnees.keys()]) if (k.startsWith('mcp:idem:')) b2.kv.donnees.delete(k);
  const q = await b2.preparer('prepare_add_fixed_charge', { ...args2, apply_now: true });
  assert.notEqual(q.change_id, p.change_id);
  assert.equal(q.application, 'applique');
  assert.equal(netflix(b2).length, 1);
  assert.equal((await statut(b2.apercu, p.change_id)).statut, 'en_attente');
});

test('après la fin de conservation, la même demande sur le même état reçoit un autre identifiant : l’ancien n’applique rien', async () => {
  for (const abandon of [true, false]) {
    const b = banc();
    const args = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-meme-demande' };
    const a = await b.preparer('prepare_add_fixed_charge', args);
    if (abandon) await b.preparer('cancel_change', { change_id: a.change_id });
    for (const k of [...b.kv.donnees.keys()]) if (k.startsWith('mcp:')) b.kv.donnees.delete(k);
    const c = await b.preparer('prepare_add_fixed_charge', args);
    assert.notEqual(c.change_id, a.change_id, `abandon ${abandon}`);
    await b.preparer('apply_change', { change_id: a.change_id }).then(v => assert.notEqual(v.application, 'applique'), () => {});
    assert.equal(netflix(b).length, 0);
    assert.equal((await statut(b.apercu, c.change_id)).statut, 'en_attente');
  }
});

test('le changement et son renvoi d’idempotence partagent une échéance fixée à la préparation, qu’un rejeu ne prolonge pas', async () => {
  const b = banc();
  const args = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-echeance-1', apply_now: true };
  const a = await b.preparer('prepare_add_fixed_charge', args);
  const echeances = () => {
    const puts = b.kv.journal.filter(o => o.op === 'put' && (o.cle.startsWith('mcp:idem:') || o.cle === `mcp:changement:${a.change_id}`));
    return { n: puts.length, valeurs: [...new Set(puts.map(o => o.options?.expiration))] };
  };
  const e1 = echeances();
  assert.ok(e1.n >= 3, 'renvoi, aperçu, application');
  assert.equal(e1.valeurs.length, 1);
  assert.ok(Number.isInteger(e1.valeurs[0]) && e1.valeurs[0] > Date.now() / 1000 + 89 * 24 * 3600);
  /* Un rejeu, puis une réparation de l'enregistrement, gardent l'échéance. */
  const brut = JSON.parse(b.kv.donnees.get(`mcp:changement:${a.change_id}`).valeur);
  b.kv.donnees.set(`mcp:changement:${a.change_id}`, { valeur: JSON.stringify({ ...brut, statut: 'en_attente' }), metadata: null });
  assert.equal((await b.preparer('prepare_add_fixed_charge', args)).application, 'deja_applique');
  assert.deepEqual(echeances().valeurs, e1.valeurs);
  /* À dix secondes de la fin de conservation, la réparation ne réécrit plus
     l'enregistrement (KV exige une minute) : rien n'est prolongé. */
  const proche = Math.floor(Date.now() / 1000) + 10;
  b.kv.donnees.set(`mcp:changement:${a.change_id}`, { valeur: JSON.stringify({ ...brut, statut: 'en_attente', finConservation: proche }), metadata: null });
  const avant = echeances().n;
  assert.equal((await b.preparer('prepare_add_fixed_charge', args)).application, 'deja_applique');
  assert.equal(echeances().n, avant, 'aucune réécriture');
  assert.equal(JSON.parse(b.kv.donnees.get(`mcp:changement:${a.change_id}`).valeur).finConservation, proche);
});

/* La page /autorisations, ouverte par l'utilisateur. */
async function pageAutorisationsDe(env, { methode = 'GET', champs = null } = {}) {
  const { pagesProprietaire } = await import('../src/validation.js');
  const { sceller } = await import('../src/connexion.js');
  const conf = { origine: 'https://' + HOTE, cleCookie: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz',
    issuer: 'https://equipe-fictive.cloudflareaccess.com/cdn-cgi/access/sso/oidc/client-fictif' };
  const maintenant = Math.floor(Date.now() / 1000);
  const cookie = await sceller(conf.cleCookie, '__Host-lw-session', { v: 1, e: maintenant + 3600, a: maintenant, n: 'n'.repeat(22) });
  const entete = { Cookie: `__Host-lw-session=${cookie}` };
  const req = methode === 'GET' ? new Request(`https://${HOTE}/autorisations`, { headers: entete })
    : new Request(`https://${HOTE}/autorisations`, { method: 'POST', body: new URLSearchParams(champs).toString(),
      headers: { ...entete, 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://' + HOTE, 'Sec-Fetch-Site': 'same-origin' } });
  const r = await pagesProprietaire(req, env, conf);
  return { status: r.status, html: await r.text() };
}
const champsDuFormulaire = (html, valeur) => {
  const form = html.split('<form').find(f => f.includes(`value="${valeur}"`));
  return Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]));
};

test('page des autorisations : un journal illisible ou incomplet ne la prive ni de la suspension ni de la révocation', async () => {
  const fournisseur = {
    listUserGrants: async () => ({ items: [{ id: 'g_un', clientId: 'cl1', metadata: { client: 'Client fictif' }, scope: ['longward.read'], createdAt: 1767225600 }] }),
    revokeGrant: async () => {},
  };
  /* Un changement inscrit au journal dont l'enregistrement relu n'est pas
     (encore) appliqué : pas de date. */
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  b.kv.donnees.set(`mcp:journal:0000000000001:${v.change_id}`, { valeur: '', metadata: { id: v.change_id } });
  const p1 = await pageAutorisationsDe({ ...b.application, OAUTH_PROVIDER: fournisseur });
  assert.equal(p1.status, 200);
  assert.ok(p1.html.includes('value="suspendre"') && p1.html.includes('value="g_un"'));
  /* La liste du journal elle-même illisible. */
  const kv = b.application.WEALTH;
  const env = { ...b.application, OAUTH_PROVIDER: fournisseur,
    WEALTH: { ...kv, list: async o => { if (o?.prefix === 'mcp:journal:') throw new Error('KV LIST failed: 503'); return kv.list(o); } } };
  /* Une date hors plage et des résumés mal formés. */
  const w = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix 2', montant: 14 });
  const brutW = lireBrut(b, w.change_id);
  b.kv.donnees.set(`mcp:changement:${w.change_id}`, { valeur: JSON.stringify({ ...brutW, resumes: 'pas une liste' }), metadata: null });
  b.kv.donnees.set(`mcp:applique:${w.change_id}`, { valeur: JSON.stringify({ etat: 'applique', at: 1e20, revisionAvant: brutW.revisionBase, revision: brutW.revisionCible }), metadata: null });
  b.kv.donnees.set(`mcp:journal:0000000000002:${w.change_id}`, { valeur: '', metadata: { id: w.change_id } });
  const p3 = await pageAutorisationsDe({ ...b.application, OAUTH_PROVIDER: fournisseur });
  assert.equal(p3.status, 200);
  assert.ok(p3.html.includes('value="suspendre"') && p3.html.includes('value="g_un"'));
  const p2 = await pageAutorisationsDe(env);
  assert.equal(p2.status, 200);
  assert.ok(p2.html.includes('momentanément illisible'));
  assert.ok(p2.html.includes('value="suspendre"') && p2.html.includes('value="g_un"'));
  /* Suspension puis révocation réussies : la page qui suit s'affiche. */
  const s = await pageAutorisationsDe(env, { methode: 'POST', champs: champsDuFormulaire(p2.html, 'suspendre') });
  assert.equal(s.status, 200);
  assert.ok(s.html.includes('value="reprendre"'));
  const r = await pageAutorisationsDe(env, { methode: 'POST', champs: champsDuFormulaire(s.html, 'g_un') });
  assert.equal(r.status, 200);
});

test('list_backups dit si le changement de chaque sauvegarde a été appliqué', async () => {
  const b = banc();
  const v = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13 });
  const kv = b.application.WEALTH;
  const env = { ...b.application, WEALTH: { ...kv, put: async (cle, ...r) => { const x = await kv.put(cle, ...r); if (cle.includes(':backup:mcp:')) await suspendreEcritures(b.application, true); return x; } } };
  assert.equal((await appliquer(env, REGISTRE, v.change_id)).resultat, 'suspendu');
  await suspendreEcritures(b.application, false);
  await b.preparer('cancel_change', { change_id: v.change_id });
  const w = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix 2', montant: 14, apply_now: true });
  const l = await b.preparer('list_backups', { limite: 30 });
  const parChangement = Object.fromEntries(l.sauvegardes.map(s => [s.avant_changement, s.statut_changement]));
  assert.deepEqual(parChangement, { [v.change_id]: 'refuse', [w.change_id]: 'applique' });
  assert.equal(l.sauvegardes[0].avant_changement, w.change_id, 'la plus récente d’abord');
  /* Deux changements appliqués, A puis B ; l'enregistrement de B illisible :
     son marqueur dit encore « applique ». Marqueur illisible aussi : statut
     inconnu, et la consigne de l'outil dit de relire avant de restaurer. */
  const x = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix 3', montant: 15, apply_now: true });
  b.kv.donnees.delete(`mcp:changement:${x.change_id}`);
  const l2 = await b.preparer('list_backups', { limite: 30 });
  assert.deepEqual(l2.sauvegardes.slice(0, 2).map(s => [s.avant_changement, s.statut_changement]), [[x.change_id, 'applique'], [w.change_id, 'applique']]);
  b.kv.donnees.delete(`mcp:applique:${x.change_id}`);
  const l3 = await b.preparer('list_backups', { limite: 30 });
  assert.equal(l3.sauvegardes[0].statut_changement, null);
  assert.match(OUTILS_ECRITURE.find(o => o.nom === 'list_backups').description, /inconnu \(null\) ou « incertain ».*relis/);
});

test('complément interrompu avant le remplacement de son origine : le rejeu le répare, l’origine ne s’applique plus', async () => {
  const b = banc();
  const a = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix A', montant: 13 });
  const args = { libelle: 'Netflix B', montant: 15, add_to_change: a.change_id, idempotency_key: 'cle-complement-1' };
  const kv = b.application.WEALTH;
  const env = { ...b.application, WEALTH: { ...kv, put: async (cle, valeur, ...r) => {
    if (cle === `mcp:changement:${a.change_id}` && String(valeur).includes('"statut":"remplace"')) throw new Error('KV PUT failed: 500 Internal Server Error');
    return kv.put(cle, valeur, ...r);
  } } };
  await assert.rejects(executerEcriture('prepare_add_fixed_charge', args, env, 'client-test'));
  assert.equal((await statut(b.apercu, a.change_id)).statut, 'en_attente', 'la panne a laissé l’origine en attente');
  /* Le rejeu rend le complément et remplace l'origine. */
  const c = await b.preparer('prepare_add_fixed_charge', args);
  assert.equal(c.statut, 'en_attente');
  assert.equal((await statut(b.apercu, a.change_id)).statut, 'remplace');
  await b.preparer('apply_change', { change_id: a.change_id }).then(v => assert.notEqual(v.application, 'applique'), () => {});
  assert.equal(netflix(b).length, 0);
  await valider(b, c.change_id);
  assert.deepEqual(netflix(b).map(x => x.label).sort(), ['Netflix A', 'Netflix B']);
  /* Sans rejeu, l'application du complément fait le même remplacement ;
     une décision déjà prise sur l'origine n'est jamais écrasée. */
  const b2 = banc();
  const a2 = await b2.preparer('prepare_add_fixed_charge', { libelle: 'Netflix A', montant: 13 });
  const kv2 = b2.application.WEALTH;
  const env2 = { ...b2.application, WEALTH: { ...kv2, put: async (cle, valeur, ...r) => {
    if (cle === `mcp:changement:${a2.change_id}` && String(valeur).includes('"statut":"remplace"')) throw new Error('KV PUT failed: 500 Internal Server Error');
    return kv2.put(cle, valeur, ...r);
  } } };
  await assert.rejects(executerEcriture('prepare_add_fixed_charge', { libelle: 'Netflix B', montant: 15, add_to_change: a2.change_id }, env2, 'client-test'));
  const orphelin = [...b2.kv.donnees.keys()].filter(k => k.startsWith('mcp:changement:')).map(k => JSON.parse(b2.kv.donnees.get(k).valeur)).find(r => r.complete === a2.change_id);
  await b2.preparer('cancel_change', { change_id: a2.change_id });
  assert.equal((await appliquer(b2.application, REGISTRE, orphelin.id)).resultat, 'applique');
  assert.equal((await statut(b2.apercu, a2.change_id)).statut, 'refuse', 'l’abandon de l’origine reste');
});

test('une relecture absente du renvoi juste écrit ne condamne pas le changement', async () => {
  const b = banc();
  const kv = b.application.WEALTH;
  let pieger = false;
  const env = { ...b.application, WEALTH: { ...kv,
    put: async (cle, ...r) => { const x = await kv.put(cle, ...r); if (cle.startsWith('mcp:idem:')) pieger = true; return x; },
    get: async (cle, ...r) => { if (pieger && cle.startsWith('mcp:idem:')) { pieger = false; return null; } return kv.get(cle, ...r); },
  } };
  const args = { libelle: 'Netflix', montant: 13, idempotency_key: 'cle-relecture-1' };
  await assert.rejects(executerEcriture('prepare_add_fixed_charge', args, env, 'client-test'), e => e.code === 'indisponible');
  /* Le rejeu le retrouve, en attente, et l'applique une fois. */
  const v = await b.preparer('prepare_add_fixed_charge', { ...args, apply_now: true });
  assert.equal(v.application, 'applique');
  assert.equal(netflix(b).length, 1);
});

test('list_backups : une lecture du changement qui échoue laisse le marqueur dire « applique »', async () => {
  const b = banc();
  const x = await b.preparer('prepare_add_fixed_charge', { libelle: 'Netflix', montant: 13, apply_now: true });
  const kv = b.application.WEALTH;
  const env = { ...b.application, WEALTH: { ...kv, get: async (cle, ...r) => { if (cle === `mcp:changement:${x.change_id}`) throw new Error('KV GET failed: 503'); return kv.get(cle, ...r); } } };
  const l = await executerEcriture('list_backups', { limite: 30 }, env, 'client-test');
  assert.deepEqual(l.sauvegardes.map(s => [s.avant_changement, s.statut_changement]), [[x.change_id, 'applique']]);
  /* Clé absente, même résultat. */
  b.kv.donnees.delete(`mcp:changement:${x.change_id}`);
  assert.equal((await b.preparer('list_backups', { limite: 30 })).sauvegardes[0].statut_changement, 'applique');
});
