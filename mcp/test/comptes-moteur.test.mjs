/* Le mode comptes vu de l'interieur : le protocole D1 face a celui de l'app,
   les issues incertaines, les reservations du jour, la purge. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as espree from 'espree';
import { instance, A, B, REV_A, REV_B, etatStocke, supabase, champ } from './aide/banc-comptes.mjs';
import { ouvrirComptes, kvCompte, purger, SQL_ETAT_APP, CLE_ETAT_COMPTE, LOT_PURGE, prefixeCompte, prefixeGeneration } from '../src/comptes.js';
import { ABUS } from '../src/connexion-comptes.js';
import { lireEtat, ecrireEtat, ErreurEtat, MAX_OCTETS_D1 } from '../src/etat.js';
import { ErreurGarde, gardeOAuth, gardeEtat } from '../src/gardes.js';
import { cartePersonnes } from '../src/ecriture/masque.js';
import { executerEcriture } from '../src/outils-ecriture.js';
import { CLE_SUSPENSION } from '../src/ecriture/changements.js';
import { fauxKV } from './aide/kv.mjs';

const source = fs.readFileSync(new URL('../../_worker.js', import.meta.url), 'utf8');
const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', range: true });
function extraire(nom) {
  for (const n of ast.body) {
    const d = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
    if (d?.type === 'FunctionDeclaration' && d.id.name === nom) return source.slice(...d.range);
    if (d?.type === 'VariableDeclaration' && d.declarations.some(x => x.id.name === nom)) return source.slice(...d.range);
  }
  return '';
}
const app = vm.runInNewContext(
  ['json', 'dateDeCorps', 'versionDeSchema', 'jetonRevision', 'octets', 'refusDeConflit', 'MAX_OCTETS_D1', 'SCHEMA_VERSION_SQL', 'SQL_ETAT',
   'sauvegardesPurgeesA', 'lireEtatD1', 'ecrireEtatD1', 'ABUS'].map(extraire).join('\n')
  + '\n({ SQL_ETAT, MAX_OCTETS_D1, ecrireEtatD1, lireEtatD1, ABUS: typeof ABUS === "undefined" ? null : ABUS })',
  { crypto, TextEncoder, JSON, Uint8Array, Response, URLSearchParams, Date });

const REGLAGES = { hote: 'longward-beta-mcp.exemple.workers.dev', cleCookie: 'cle-cookie-fictive-0123456789abcdefghijklmnopqrstuvwxyz', urlApp: 'https://app.exemple.test/', quotaCompte: 20, quotaTous: 40 };
/* Deux comptes inscrits, et leurs environnements, sans passer par les pages. */
async function moteur(quotas = {}, options) {
  const i = instance(options);
  const comptes = ouvrirComptes({ kv: i.kv, db: i.d1 }, { ...REGLAGES, ...quotas });
  for (const c of [A, B]) await comptes.inscrire(c.id, c.email);
  const g = Object.fromEntries(await Promise.all([A, B].map(async c => [c.id, (await comptes.acces(c.id)).generation])));
  let n = 0;
  return {
    ...i, comptes, g,
    ecriture: c => comptes.envEcriture(c.id, g[c.id]),
    solde: (c, plus = {}, client = 'client-test') => executerEcriture('prepare_set_cash_balance',
      { compte_id: 'c_courant', affectation: 'courant', montant: 1000 + ++n, ...plus }, comptes.envEcriture(c.id, g[c.id]), client),
    /* Le prefixe des cles KV d'un compte, sous sa generation. */
    prefixe: c => prefixeGeneration(c.id, g[c.id]),
    places: () => i.lire('SELECT COUNT(*) AS n FROM mcp_reservations')[0].n,
  };
}
const code = c => e => { assert.equal(e.code, c, e.stack); return true; };
const N1 = 'r1-cccccccc-0000-4000-8000-000000000001';
const N2 = 'r1-cccccccc-0000-4000-8000-000000000002';

/* --- le protocole de l'app ------------------------------------------------------ */

test('les requetes, la limite et les freins sont ceux du worker de l app', () => {
  const plat = s => s.replace(/\s+/g, ' ').trim();
  for (const k of Object.keys(SQL_ETAT_APP)) assert.equal(plat(SQL_ETAT_APP[k]), plat(app.SQL_ETAT[k]), k);
  assert.equal(MAX_OCTETS_D1, app.MAX_OCTETS_D1);
  /* L'app d'un seul proprietaire n'a pas de freins : les valeurs sont alors
     celles que l'app publique porte, sur les memes compteurs. */
  const freins = { mailParAdresse: { plafond: 3, fenetre: 900 }, mailParIp: { plafond: 12, fenetre: 3600 }, essaisParAdresse: { plafond: 10, fenetre: 900 } };
  assert.equal(JSON.stringify(ABUS), JSON.stringify(app.ABUS ?? freins));
});

test('app et connecteur : une revision remplacee ne se remplace pas, dans les deux sens', async () => {
  const m = await moteur();
  const envApp = { DB: m.d1 };
  const corps = x => ({ ...structuredClone(etatStocke), marque: x });
  await ecrireEtat(m.ecriture(A), JSON.stringify(corps('mcp')), REV_A, N1);
  const tard = await app.ecrireEtatD1(envApp, A.id, JSON.stringify(corps('app')), corps('app'), new URLSearchParams({ base: REV_A }));
  assert.equal(tard.status, 409);
  const ok = await app.ecrireEtatD1(envApp, A.id, JSON.stringify(corps('app')), corps('app'), new URLSearchParams({ base: N1 }));
  assert.equal(ok.status, 200);
  await assert.rejects(ecrireEtat(m.ecriture(A), JSON.stringify(corps('mcp2')), N1, N2), code('conflit'));
  assert.equal((await lireEtat(m.ecriture(A))).etat.marque, 'app');
});

test('la copie d avant une migration se pose dans le meme lot', async () => {
  const m = await moteur();
  const neuf = { ...structuredClone(etatStocke), schemaVersion: (Number(etatStocke.schemaVersion) || 0) + 1 };
  m.d1.panne(/UPDATE portfolios/);
  await assert.rejects(ecrireEtat(m.ecriture(A), JSON.stringify(neuf), REV_A, N1));
  assert.deepEqual(m.lire('SELECT * FROM portfolio_backups'), [], 'lot annule en entier');
  assert.equal(m.d1.ligne(A.id).revision, REV_A);
});

test('l ecriture refuse un compte sans acces, meme ouvert avant la coupure', async () => {
  const texte = JSON.stringify(etatStocke);
  for (const geste of [m => m.sql('UPDATE mcp_comptes SET coupe_le = 1 WHERE id = ?', A.id), m => m.sql('UPDATE mcp_comptes SET a_purger_le = 1 WHERE id = ?', A.id),
    m => m.sql('UPDATE mcp_comptes SET generation = ? WHERE id = ?', 'f'.repeat(32), A.id)]) {
    const m = await moteur();
    const env = m.ecriture(A);
    geste(m);
    await assert.rejects(ecrireEtat(env, texte, REV_A, N1), e => e instanceof ErreurEtat && code('acces')(e));
    assert.equal(m.d1.ligne(A.id).revision, REV_A);
    await assert.rejects(m.solde(A), code('acces'));
  }
});

test('lecture seule : ni ecriture d etat, ni reservation, ni cle d etat dans KV', async () => {
  const m = await moteur();
  for (const env of [m.comptes.envLecture(A.id, m.g[A.id]), m.comptes.envPage(A.id, m.g[A.id])]) {
    assert.equal(env.ETAT_D1.ecrire, undefined);
    assert.equal(env.RESERVATIONS, undefined);
    assert.throws(() => env.WEALTH.get(CLE_ETAT_COMPTE), ErreurGarde);
    assert.throws(() => env.WEALTH.get(['mcp:changement:x', CLE_ETAT_COMPTE]), ErreurGarde);
    assert.throws(() => env.WEALTH.put(CLE_ETAT_COMPTE, 'x'), ErreurGarde);
    assert.throws(() => env.WEALTH.put(`${CLE_ETAT_COMPTE}:vue:${REV_A}`, 'x'), ErreurGarde);
  }
  for (const id of [undefined, '', 'proprietaire', A.id.toUpperCase(), A.id + ':x']) assert.throws(() => m.comptes.envLecture(id, m.g[A.id]), ErreurGarde, String(id));
  for (const g of [undefined, '', 'x', m.g[A.id].toUpperCase()]) for (const env of ['envLecture', 'envEcriture', 'envPage']) assert.throws(() => m.comptes[env](A.id, g), ErreurGarde, `${env} ${g}`);
});

test('les gardes refusent une lecture groupee, meme derriere une cle permise', () => {
  const kv = fauxKV();
  const etat = gardeEtat(kv, 'state:default', 'application');
  const oauth = gardeOAuth(kv);
  for (const [garde, permise] of [[etat, 'mcp:changement:x'], [oauth, 'grant:x:y']]) {
    for (const cle of [[permise], [permise, 'state:default'], { toString: () => permise }, undefined, null]) {
      for (const geste of ['get', 'getWithMetadata', 'put', 'delete']) assert.throws(() => garde[geste](cle, 'x'), ErreurGarde, `${geste} ${String(cle)}`);
    }
  }
  assert.throws(() => oauth.list({ prefix: ['grant:x:'] }), ErreurGarde);
  assert.deepEqual(kv.journal, []);
});

test('l enveloppe KV : prefixe ajoute, retire, et reste de la reponse intact', async () => {
  const kv = fauxKV();
  const [g, h] = ['1'.repeat(32), '2'.repeat(32)];
  const a = kvCompte(kv, A.id, g);
  const b = kvCompte(kv, B.id, g);
  for (let n = 0; n < 3; n++) await a.put(`mcp:journal:${n}`, 'x', { metadata: { n } });
  await b.put('mcp:journal:0', 'voisin');
  const l = await a.list({ prefix: 'mcp:journal:', limit: 2 });
  assert.deepEqual(l.keys.map(k => [k.name, k.metadata.n]), [['mcp:journal:0', 0], ['mcp:journal:1', 1]]);
  assert.equal(l.list_complete, false);
  const suite = await a.list({ prefix: 'mcp:journal:', limit: 2, cursor: l.cursor });
  assert.deepEqual(suite.keys.map(k => k.name), ['mcp:journal:2']);
  assert.equal(await b.get('mcp:journal:0'), 'voisin');
  /* Une autre generation du meme compte n'y voit rien. */
  assert.equal(await kvCompte(kv, A.id, h).get('mcp:journal:0'), null);
  assert.deepEqual((await kvCompte(kv, A.id, h).list({ prefix: 'mcp:' })).keys, []);
  await assert.rejects(a.list({}), ErreurGarde);
  await assert.rejects(a.get(['mcp:journal:0']), ErreurGarde);
  const menteur = kvCompte({ list: async () => ({ keys: [{ name: prefixeCompte(B.id) + 'x' }], list_complete: true }) }, A.id, g);
  await assert.rejects(menteur.list({ prefix: 'x' }), ErreurGarde);
});

test('la meme personne n a pas le meme alias dans deux comptes, et garde le sien en mode historique', async () => {
  const m = await moteur();
  const alias = async env => JSON.stringify([...Object.entries(await cartePersonnes(env, ['p1']))].map(([, v]) => (v instanceof Map ? [...v] : v)));
  const base = { CLE_COOKIE: REGLAGES.cleCookie };
  assert.notEqual(await alias(m.ecriture(A)), await alias(m.ecriture(B)));
  assert.notEqual(await alias(m.ecriture(A)), await alias(base));
  assert.equal(await alias(m.ecriture(A)), await alias(m.comptes.envLecture(A.id, m.g[A.id])));
});

/* --- les issues incertaines -------------------------------------------------------- */

const LOT = /UPDATE portfolios/;
test('reponse perdue apres l ecriture : le changement est en place, une fois', async () => {
  const m = await moteur();
  m.d1.perdreReponse(LOT);
  const v = await m.solde(A, { apply_now: true, idempotency_key: 'perdue-0001' });
  assert.equal(v.application, 'applique');
  assert.equal(m.d1.journal.filter(o => LOT.test(o.sql)).length, 1);
});

test('panne avant l ecriture : un second essai, sous la meme revision', async () => {
  const m = await moteur();
  m.d1.panne(LOT);
  const v = await m.solde(A, { apply_now: true, idempotency_key: 'panne-0001' });
  assert.equal(v.application, 'applique');
});

test('apres un essai d issue inconnue, un refus ne prouve rien : incertain, tentative gardee', async () => {
  for (const geste of [m => m.sql('UPDATE portfolios SET revision = ? WHERE owner_id = ?', N2, A.id), m => m.sql('UPDATE mcp_comptes SET coupe_le = 1 WHERE id = ?', A.id)]) {
    const m = await moteur();
    const v = await m.solde(A);
    m.d1.panne(LOT);
    /* Le geste d'un tiers, pendant la pause qui separe les deux essais. */
    const attente = setTimeout(() => geste(m), 300);
    await assert.rejects(executerEcriture('apply_change', { change_id: v.change_id }, m.ecriture(A), 'client-test'), e => {
      clearTimeout(attente);
      code('incertain')(e);
      return true;
    });
    assert.equal(m.cles(`${m.prefixe(A)}mcp:tentative:`).length, 1);
    const rec = JSON.parse(m.kv.donnees.get(`${m.prefixe(A)}mcp:changement:${v.change_id}`).valeur);
    assert.equal(rec.tentativeEcartee, undefined);
    assert.notEqual(rec.statut, 'perime');
  }
});

test('un conflit au premier essai est certain : le changement se perime', async () => {
  const m = await moteur();
  const v = await m.solde(A);
  m.sql('UPDATE portfolios SET revision = ? WHERE owner_id = ?', N2, A.id);
  const r = await executerEcriture('apply_change', { change_id: v.change_id }, m.ecriture(A), 'client-test');
  assert.equal(r.application, 'conflit');
});

/* --- les reservations -------------------------------------------------------------- */

test('demandes simultanees : jamais au-dela du plafond du compte, ni de celui de l instance', async () => {
  const m = await moteur({ quotaCompte: 3, quotaTous: 5 });
  const essais = c => Array.from({ length: 6 }, () => m.solde(c).then(() => 'ok', e => e.code));
  const r = await Promise.all([...essais(A), ...essais(B)]);
  assert.equal(r.filter(x => x === 'ok').length, 5);
  assert.ok(r.filter(x => x !== 'ok').every(x => x === 'quota'));
  assert.equal(m.places(), 5);
  assert.ok(m.lire('SELECT owner_id, COUNT(*) AS n FROM mcp_reservations GROUP BY owner_id').every(x => x.n <= 3));
});

test('un refus de calcul ne prend pas de place ; une base muette refuse', async () => {
  const m = await moteur();
  await assert.rejects(m.solde(A, { compte_id: 'c_inexistant' }));
  assert.equal(m.places(), 0);
  m.d1.panne(/AS tous/);
  await assert.rejects(m.solde(A), code('quota_temporaire'));
  m.d1.panne(/INSERT INTO mcp_reservations/); m.d1.panne(/INSERT INTO mcp_reservations/);
  await assert.rejects(m.solde(A), code('quota_temporaire'));
  assert.deepEqual(m.cles(`${m.prefixe(A)}mcp:changement:`), []);
});

test('la derniere place, reponse perdue deux fois : la meme demande la retrouve, plafonds atteints, meme le lendemain', async () => {
  const m = await moteur({ quotaCompte: 1, quotaTous: 1 });
  const demande = { montant: 777, idempotency_key: 'derniere-0001' };
  m.d1.perdreReponse(/INSERT INTO mcp_reservations/); m.d1.perdreReponse(/INSERT INTO mcp_reservations/);
  await assert.rejects(m.solde(A, demande), code('quota_temporaire'));
  assert.equal(m.places(), 1);
  await assert.rejects(m.solde(A), code('quota'));
  /* Une autre demande sous la meme cle ne reprend pas la place. */
  await assert.rejects(m.solde(A, { ...demande, montant: 778 }), code('idempotence'));
  /* Le meme mot, chez un autre client, n'est pas la meme cle. */
  await assert.rejects(m.solde(A, demande, 'autre-client'), code('quota'));
  m.sql("UPDATE mcp_reservations SET jour = '2020-01-01', jour_utc = '2020-01-01'");
  await m.solde(B, { idempotency_key: 'voisin-0001' });
  const v = await m.solde(A, demande);
  assert.ok(v.change_id);
  assert.equal(m.places(), 2, 'aucune place de plus');
});

test('une place ne paie qu un changement, meme quand son renvoi manque ou n est pas visible', async () => {
  const m = await moteur({ quotaCompte: 2 });
  const demande = { montant: 777, idempotency_key: 'renvoi-0001' };
  const v = await m.solde(A, demande);
  const renvoi = m.cles(`${m.prefixe(A)}mcp:idem:`)[0];
  const changement = `${m.prefixe(A)}mcp:changement:${v.change_id}`;
  /* Le renvoi disparait (jamais ecrit, ou pas encore visible) : le meme
     changement revient, et le renvoi se repose. */
  m.kv.donnees.delete(renvoi);
  assert.equal((await m.solde(A, demande)).change_id, v.change_id);
  assert.equal(JSON.parse(m.kv.donnees.get(renvoi).valeur).id, v.change_id);
  /* Le changement lui-meme n'est pas visible : refus passager, rien de neuf. */
  const garde = m.kv.donnees.get(changement);
  m.kv.donnees.delete(renvoi); m.kv.donnees.delete(changement);
  await assert.rejects(m.solde(A, demande), code('indisponible'));
  assert.deepEqual(m.cles(`${m.prefixe(A)}mcp:changement:`), []);
  m.kv.donnees.set(changement, garde);
  /* Applique entre-temps, il revient applique, et ne s'applique pas deux fois. */
  await executerEcriture('apply_change', { change_id: v.change_id }, m.ecriture(A), 'client-test');
  const encore = await m.solde(A, { ...demande, apply_now: true });
  assert.equal(encore.change_id, v.change_id);
  assert.equal(m.d1.journal.filter(o => LOT.test(o.sql)).length, 1);
  assert.equal(m.places(), 1);
});

test('essais simultanes sous une meme cle : une place, un seul changement en vigueur', async () => {
  const m = await moteur();
  const demande = { montant: 777, idempotency_key: 'simultane-0001' };
  /* La confirmation tarde : tous les essais ont pris la place et enregistre
     leur changement quand le premier la recoit. */
  m.d1.retard(/SET changement/, 30);
  const r = await Promise.all(Array.from({ length: 4 }, () => m.solde(A, demande)));
  assert.equal(new Set(r.map(x => x.change_id)).size, 1);
  assert.equal(m.places(), 1);
  const vivants = m.cles(`${m.prefixe(A)}mcp:changement:`).map(k => JSON.parse(m.kv.donnees.get(k).valeur)).filter(x => x.statut === 'en_attente');
  assert.deepEqual(vivants.map(x => x.id), [r[0].change_id]);
  assert.ok(m.cles(`${m.prefixe(A)}mcp:changement:`).length > 1, 'la course a bien eu lieu');
});

test('confirmation perdue ou impossible : le changement se retrouve, ou se refait sous la meme place', async () => {
  const m = await moteur({ quotaCompte: 1 });
  const demande = { montant: 777, idempotency_key: 'confirme-0001' };
  const C = /SET changement/;
  m.d1.perdreReponse(C);
  const v = await m.solde(A, demande);
  assert.equal((await m.solde(A, demande)).change_id, v.change_id);
  const n = await moteur({ quotaCompte: 1 });
  n.d1.panne(C); n.d1.panne(C);
  await assert.rejects(n.solde(A, demande), code('quota_temporaire'));
  assert.deepEqual(n.cles(`${n.prefixe(A)}mcp:idem:`), []);
  assert.ok((await n.solde(A, demande)).change_id);
  assert.equal(n.places(), 1);
});

test('une confirmation en retard ne s attache pas a la place d une autre demande', async () => {
  const m = await moteur();
  const place = m.ecriture(A).RESERVATIONS;
  await place.prendre('cle', 'demande-1');
  /* Perimee, la place est effacee par le passage horaire, puis reprise sous
     la meme cle par une autre demande. */
  m.sql("UPDATE mcp_reservations SET jour_utc = '2000-01-01', jour = '2000-01-01'");
  await purger({ kv: m.kv, kvOAuth: m.kv, db: m.d1 });
  await assert.rejects(place.confirmer('cle', 'demande-1', 'ch_1'), code('quota_temporaire'), 'place disparue');
  await place.prendre('cle', 'demande-2');
  await assert.rejects(place.confirmer('cle', 'demande-1', 'ch_1'), code('idempotence'));
  assert.equal(await place.verifier('cle', 'demande-2'), null, 'la place reste libre');
  assert.equal(await place.confirmer('cle', 'demande-2', 'ch_2'), 'ch_2');
  await assert.rejects(place.confirmer('cle', 'demande-1', 'ch_1'), code('idempotence'));
  /* Et un compte coupe ne confirme rien. */
  await place.prendre('autre', 'demande-3');
  m.sql('UPDATE mcp_comptes SET coupe_le = unixepoch() WHERE id = ?', A.id);
  await assert.rejects(place.confirmer('autre', 'demande-3', 'ch_3'), code('acces'));
  assert.equal(m.d1.db.prepare("SELECT changement FROM mcp_reservations WHERE id = 'autre'").get().changement, null);
});

test('apres une purge, une ancienne place ne sert plus, mais compte encore', async () => {
  const m = await moteur({ quotaCompte: 2 });
  const demande = { montant: 777, idempotency_key: 'ancienne-0001' };
  await m.solde(A, demande);
  m.sql('DELETE FROM mcp_comptes WHERE id = ?', A.id);
  await m.comptes.inscrire(A.id, A.email);
  const g = (await m.comptes.acces(A.id)).generation;
  assert.notEqual(g, m.g[A.id]);
  const neuf = x => executerEcriture('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', ...x }, m.comptes.envEcriture(A.id, g), 'client-test');
  assert.ok((await neuf(demande)).change_id);
  assert.equal(m.places(), 2, 'une place de plus, pas l ancienne');
  await assert.rejects(neuf({ montant: 1 }), code('quota'), 'les deux comptent');
  /* Au plafond, l'ancienne place n'ouvre rien a la meme demande. */
  const n = await moteur({ quotaCompte: 1 });
  await n.solde(A, demande);
  n.sql('DELETE FROM mcp_comptes WHERE id = ?', A.id);
  await n.comptes.inscrire(A.id, A.email);
  const h = (await n.comptes.acces(A.id)).generation;
  await assert.rejects(executerEcriture('prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', ...demande }, n.comptes.envEcriture(A.id, h), 'client-test'), code('quota'));
});

test('supprimer un compte ne rend pas ses places au total du jour', async () => {
  const m = await moteur({ quotaTous: 1 });
  await m.solde(A);
  m.sql('DELETE FROM users WHERE id = ?', A.id);
  await assert.rejects(m.solde(B), code('quota'));
});

test('un etat produit trop gros se refuse avant toute reservation', async () => {
  const octets = x => new TextEncoder().encode(JSON.stringify(x)).length;
  const rempli = marge => {
    const e = { ...structuredClone(etatStocke), remplissage: '' };
    e.remplissage = 'x'.repeat(MAX_OCTETS_D1 - marge - octets(e));
    return e;
  };
  const m = await moteur({}, { comptes: [[A, REV_A, rempli(3)], [B, REV_B, rempli(4000)]] });
  await assert.rejects(m.solde(A, { montant: 1234567890.12 }), code('volume'));
  assert.equal(m.places(), 0);
  const v = await m.solde(B, { apply_now: true, idempotency_key: 'gros-0001' });
  assert.equal(v.application, 'applique');
});

test('l ecriture mesure ce qu elle ecrit : la date d enregistrement compte', async () => {
  const sansDate = structuredClone(etatStocke);
  delete sansDate.meta.savedAt;
  const vide = { ...sansDate, remplissage: '' };
  const octets = x => new TextEncoder().encode(JSON.stringify(x)).length;
  const m = await moteur({}, { comptes: [[A, REV_A, { ...vide, remplissage: 'x'.repeat(MAX_OCTETS_D1 - 10 - octets(vide)) }], [B, REV_B]] });
  await assert.rejects(m.solde(A, { montant: 1 }), code('volume'));
  assert.equal(m.places(), 0);
});

/* --- la purge ----------------------------------------------------------------------- */

const vieillir = i => i.sql('UPDATE mcp_comptes SET purge_vide_le = purge_vide_le - 3600 WHERE purge_vide_le IS NOT NULL');
const inscrits = i => i.lire('SELECT id FROM mcp_comptes ORDER BY id').map(x => x.id);
const restes = (i, c) => [`u:${c.id}:`, `grant:${c.id}:`, `token:${c.id}:`].flatMap(i.cles);

test('compte supprime : tout s efface, le voisin reste, la ligne part apres deux passages vides espaces', async () => {
  const i = instance();
  const a = await i.connecter(A);
  await i.connecter(B);
  await i.outil(a.access_token, 'prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 4321, apply_now: true, idempotency_key: 'purge-0001' });
  const voisin = restes(i, B).length;
  i.sql('DELETE FROM users WHERE id = ?', A.id);
  assert.ok(i.lire('SELECT a_purger_le AS x FROM mcp_comptes WHERE id = ?', A.id)[0].x, 'marque par le declencheur');
  assert.ok(restes(i, A).length > 5);
  await i.planifier();
  assert.deepEqual(restes(i, A), []);
  await i.planifier();
  await i.planifier();
  assert.deepEqual(inscrits(i), [A.id, B.id], 'deux passages trop rapproches ne closent rien');
  /* Une cle que la liste n'avait pas encore montree. */
  i.kv.donnees.set(`u:${A.id}:mcp:journal:tardif`, { valeur: 'x', metadata: null });
  vieillir(i);
  await i.planifier();
  assert.deepEqual(restes(i, A), []);
  await i.planifier();
  assert.equal(inscrits(i).length, 2, 'le delai repart');
  vieillir(i);
  await i.planifier();
  await i.planifier();
  assert.deepEqual(inscrits(i), [B.id]);
  assert.equal(restes(i, B).length, voisin);
});

test('compte rouvert sous le meme identifiant : il attend la purge, puis repart de zero', async () => {
  const i = instance();
  const ancien = await i.connecter(A);
  const change = await i.outil(ancien.access_token, 'prepare_set_cash_balance', { compte_id: 'c_courant', affectation: 'courant', montant: 4321, apply_now: true, idempotency_key: 'rouvert-0001' });
  assert.equal(change.application, 'applique');
  const session = await i.session(A);
  i.kv.donnees.set(prefixeGeneration(A.id, i.lire('SELECT generation AS g FROM mcp_comptes')[0].g) + CLE_SUSPENSION, { valeur: '1:x', metadata: null });
  i.sql('DELETE FROM users WHERE id = ?', A.id);
  i.d1.compte(A.id, A.email, JSON.stringify(etatStocke), REV_A);
  const attente = await i.jusquauConsentement(A);
  assert.equal(attente.r.status, 403);
  assert.match(attente.html, /en cours d’effacement/);
  assert.equal((await i.rpc(ancien.access_token, 'tools/list')).statut, 401);
  const toutGarde = new Map(i.kv.donnees);
  for (let n = 0; n < 4; n++) { await i.planifier(); vieillir(i); }
  assert.deepEqual(inscrits(i), []);
  i.sql('DELETE FROM auth_throttle');
  const neuf = await i.connecter(A);
  assert.equal((await i.rpc(neuf.access_token, 'tools/list')).statut, 200);
  /* Meme si une cle avait survecu a la purge, ou reapparaissait : l'ancien
     jeton porte une autre generation, et les anciens changements,
     sauvegardes et suspension restent sous la leur. */
  assert.ok([...toutGarde.keys()].some(k => k.includes(':backup:mcp:')) && [...toutGarde.keys()].some(k => k.endsWith(CLE_SUSPENSION)));
  for (const [k, v] of toutGarde) if (!i.kv.donnees.has(k)) i.kv.donnees.set(k, v);
  assert.equal((await i.rpc(ancien.access_token, 'tools/list')).statut, 401);
  assert.deepEqual((await i.outil(neuf.access_token, 'list_backups')).sauvegardes, []);
  assert.deepEqual((await i.outil(neuf.access_token, 'list_changes')).changements, []);
  assert.ok((await i.outil(neuf.access_token, 'get_change_status', { change_id: change.change_id })).erreur);
  assert.match((await i.outil(neuf.access_token, 'get_sync_status')).ecritures, /^Ouvertes/);
  assert.equal((await i.page('/autorisations', session)).r.status, 302);
  /* Une nouvelle session ne voit et ne revoque que l'autorisation de sa
     generation. */
  const grants = i.cles(`grant:${A.id}:`).map(k => k.split(':').pop());
  assert.equal(grants.length, 2);
  const bocal = await i.session(A);
  const { html } = await i.page('/autorisations', bocal);
  const vus = [...html.matchAll(/name="grant" value="([^"]+)"/g)].map(x => x[1]);
  assert.equal(vus.length, 1);
  assert.ok(grants.includes(vus[0]));
  const revoquer = html.split('<form').find(f => f.includes('value="revoquer"')).match(/name="jeton" value="([^"]+)"/)[1];
  const r = await i.poster('/autorisations', { action: 'revoquer', grant: vus[0], jeton: revoquer }, bocal);
  assert.equal(r.status, 200);
  assert.doesNotMatch(await r.text(), /name="grant"/);
  assert.equal((await i.rpc(neuf.access_token, 'tools/list')).statut, 401);
  assert.deepEqual(i.cles(`grant:${A.id}:`).map(k => k.split(':').pop()), grants.filter(g => g !== vus[0]));
});

test('un appel admis puis retarde ne lit rien d un compte coupe, supprime ou recree', async () => {
  const cas = {
    coupe: [i => i.sql('UPDATE mcp_comptes SET coupe_le = unixepoch()')],
    supprime: [i => i.sql('DELETE FROM users WHERE id = ?', A.id)],
    recree: [i => i.sql('DELETE FROM users WHERE id = ?', A.id), i => i.d1.compte(A.id, A.email, JSON.stringify(etatStocke), REV_B)],
    reinscrit: [i => i.sql('DELETE FROM mcp_comptes'), i => i.sql('INSERT INTO mcp_comptes (id, generation, inscrit_le) VALUES (?, ?, unixepoch())', A.id, 'e'.repeat(32))],
  };
  for (const [nom, gestes] of Object.entries(cas)) {
    const i = instance();
    const j = await i.connecter(A);
    /* L'acces de l'appel est lu, puis sa lecture du patrimoine attend. */
    i.d1.retard(/SELECT body, revision FROM portfolios/, 40);
    const appel = i.outil(j.access_token, 'get_wealth');
    await new Promise(r => setTimeout(r, 15));
    for (const g of gestes) g(i);
    const r = await appel;
    assert.match(r.erreur || JSON.stringify(r).slice(0, 80), /n’a plus accès/, nom);
  }
});

test('identifiant reattribue : l ancien est a purger, le nouveau n herite d aucun acces', async () => {
  const i = instance();
  const j = await i.connecter(A);
  const neuf = 'cccccccc-3333-4333-8333-cccccccccccc';
  i.sql('UPDATE users SET id = ? WHERE id = ?', neuf, A.id);
  assert.equal((await i.rpc(j.access_token, 'tools/list')).statut, 401);
  assert.equal(i.d1.ligne(neuf).revision, REV_A, 'le patrimoine suit, par la cascade de l app');
  await i.planifier();
  assert.deepEqual(restes(i, A), []);
});

test('coupure et purge : la reinitialisation rouvre, le retrait definitif ferme', async () => {
  for (const definitif of [false, true]) {
    const i = instance();
    await i.connecter(A);
    i.sql(`UPDATE mcp_comptes SET a_purger_le = unixepoch()${definitif ? ', coupe_le = unixepoch()' : ''} WHERE id = ?`, A.id);
    for (let n = 0; n < 4; n++) { await i.planifier(); vieillir(i); }
    assert.deepEqual(restes(i, A), []);
    const c = await i.jusquauConsentement(A);
    assert.equal(c.r.status, definitif ? 403 : 200);
    if (definitif) assert.ok(i.lire('SELECT purgee_le AS x FROM mcp_comptes')[0].x);
  }
});

test('deux purges qui se chevauchent : celle qui a perdu la main ne conclut pas', async () => {
  const i = instance();
  await i.connecter(A);
  i.sql('DELETE FROM users WHERE id = ?', A.id);
  await i.planifier();
  await i.planifier();
  vieillir(i);
  const lancer = kv => purger({ kv, kvOAuth: kv, db: i.d1 });
  /* La premiere, prete a clore, s'arrete au milieu de sa lecture ; une cle
     reapparait, que la seconde trouve et efface. */
  let reprendre;
  const attente = new Promise(r => { reprendre = r; });
  let arretee;
  const enPause = new Promise(r => { arretee = r; });
  const lent = { ...i.kv, async list(o) { const l = await i.kv.list(o); if (o.prefix === prefixeCompte(A.id)) { arretee(); await attente; } return l; } };
  const premiere = lancer(lent);
  await enPause;
  i.kv.donnees.set(prefixeCompte(A.id) + 'tardive', { valeur: 'x', metadata: null });
  await lancer(i.kv);
  reprendre();
  await premiere;
  assert.deepEqual(i.lire('SELECT purge_vide_le AS vide, purgee_le AS purgee FROM mcp_comptes WHERE id = ?', A.id), [{ vide: null, purgee: null }]);
  /* Lancees ensemble, une seule prend le compte. */
  const avant = i.lire('SELECT purge_passages AS n FROM mcp_comptes')[0].n;
  await Promise.all([lancer(i.kv), lancer(i.kv)]);
  assert.equal(i.lire('SELECT purge_passages AS n FROM mcp_comptes')[0].n, avant + 1);
  /* Une conclusion en retard ne touche pas un compte reinscrit. */
  i.d1.compte(A.id, A.email, JSON.stringify(etatStocke), REV_A);
  let suite;
  const barriere = new Promise(r => { suite = r; });
  let la;
  const vu = new Promise(r => { la = r; });
  const tard = lancer({ ...i.kv, async list(o) { const l = await i.kv.list(o); if (o.prefix === prefixeCompte(A.id)) { la(); await barriere; } return l; } });
  await vu;
  i.sql('DELETE FROM mcp_comptes');
  i.sql("INSERT INTO mcp_comptes (id, generation, inscrit_le) VALUES (?, ?, unixepoch())", A.id, 'd'.repeat(32));
  suite();
  await tard;
  assert.deepEqual(i.lire('SELECT generation AS g, purge_vide_le AS vide, purgee_le AS purgee FROM mcp_comptes'), [{ g: 'd'.repeat(32), vide: null, purgee: null }]);
});

/* Les gestes de l'hebergeur se copient depuis le README : ils se jouent ici
   tels qu'ils y sont ecrits. */
test('les commandes SQL du README font ce qu elles disent', () => {
  const i = instance();
  const md = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const [suspendre, lever, reinitialiser, retirer, lister] = [...md.matchAll(/--command "([^"]+)"/g)].map(m => m[1].replace('<adresse>', A.email));
  const jouer = sql => i.d1.db.prepare(sql).run().changes;
  const etat = () => i.lire('SELECT coupe_le IS NOT NULL AS coupe, a_purger_le IS NOT NULL AS purge FROM mcp_comptes');
  assert.equal(jouer(reinitialiser), 0, 'jamais connecte : rien a effacer');
  assert.equal(jouer(suspendre), 1);
  assert.deepEqual(etat(), [{ coupe: 1, purge: 0 }]);
  const generation = i.lire('SELECT generation AS g FROM mcp_comptes')[0].g;
  assert.equal(jouer(lever), 1);
  assert.deepEqual(etat(), [{ coupe: 0, purge: 0 }]);
  assert.equal(i.lire('SELECT generation AS g FROM mcp_comptes')[0].g, generation, 'une suspension garde la generation');
  assert.equal(jouer(reinitialiser), 1);
  assert.deepEqual(etat(), [{ coupe: 0, purge: 1 }]);
  assert.deepEqual(i.lire(lister), []);
  i.sql('UPDATE mcp_comptes SET a_purger_le = a_purger_le - 8 * 86400');
  assert.equal(i.lire(lister)[0].id, A.id);
  i.sql('DELETE FROM mcp_comptes');
  assert.equal(jouer(retirer), 1, 'meme jamais connecte');
  assert.deepEqual(etat(), [{ coupe: 1, purge: 1 }]);
  assert.equal(jouer(lever), 0, 'un retrait ne se leve pas comme une suspension');
  i.sql('UPDATE mcp_comptes SET purgee_le = 5, a_purger_le = 4, coupe_le = 3');
  jouer(retirer);
  assert.deepEqual(i.lire('SELECT purgee_le AS p, a_purger_le AS a, coupe_le AS c FROM mcp_comptes'), [{ p: 5, a: 4, c: 3 }], 'rejoue sur un retrait termine');
});

test('un gros compte ne retient pas les autres, une panne se reprend, le retard se dit', async () => {
  const i = instance();
  await i.connecter(A);
  await i.connecter(B);
  for (let n = 0; n < LOT_PURGE * 3; n++) i.kv.donnees.set(`u:${A.id}:mcp:journal:${String(n).padStart(4, '0')}`, { valeur: 'x', metadata: null });
  i.sql('DELETE FROM users');
  const total = () => i.kv.ecritures().filter(o => o.op === 'delete').length;
  const avant = total();
  await i.planifier();
  assert.ok(total() - avant <= LOT_PURGE, 'budget du passage');
  assert.deepEqual(restes(i, B), [], 'le petit compte est deja vide');
  assert.ok(restes(i, A).length > 0);
  const { delete: effacer } = i.kv;
  i.kv.delete = async () => { throw new Error('KV en panne'); };
  await i.planifier();
  assert.equal(inscrits(i).length, 2);
  i.sql('UPDATE mcp_comptes SET a_purger_le = unixepoch() - 8 * 86400 WHERE id = ?', A.id);
  const lignes = [];
  const log = console.log;
  console.log = x => lignes.push(String(x));
  try {
    /* Une panne qui dure dit aussi son retard. */
    await i.planifier();
    assert.ok(lignes.some(l => l.includes('purge_en_retard')) && lignes.some(l => l.includes('echec')), lignes.join('\n'));
    lignes.length = 0;
    i.kv.delete = effacer;
    for (let n = 0; n < 8; n++) await i.planifier();
  } finally { console.log = log; i.kv.delete = effacer; }
  assert.deepEqual(restes(i, A), []);
  assert.ok(lignes.some(l => l.includes('purge_en_retard')));
  assert.ok(!lignes.some(l => l.includes(A.id)));
});

test('sans rien a purger : quatre requetes, aucune cle lue ; le mode historique ne purge rien', async () => {
  const i = instance();
  await i.planifier();
  assert.ok(i.d1.journal.length <= 4);
  assert.deepEqual(i.kv.journal, []);
  delete i.env.UTILISATEURS;
  await i.planifier();
  assert.ok(i.d1.journal.length <= 4);
});
