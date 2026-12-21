/* Les calculs du connecteur sont ceux de l'app.

   1. Differentiel : le meme code du store, avec l'horloge native sous
      TZ=Europe/Paris (le navigateur du proprietaire), puis avec DateParis
      sous d'autres fuseaux (le Worker) : chaque sortie d'outil doit etre
      identique, sur trois jeux fictifs dont un qui suit le jour du test.
   2. Projection fermee : aucune sentinelle (numero de compte, notes,
      naissance, ordre, contributeur) dans aucune reponse ; chaque reponse
      respecte son schema.
   3. Refus : schema plus recent que le noyau, structure inattendue. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { construire } from '../scripts/construire-noyau.mjs';
import { OUTILS_LECTURE, executerLecture } from '../src/outils-lecture.js';
import { noyauPour, observation, jsonCanonique } from '../src/calculs.js';
import { ErreurEtat } from '../src/etat.js';
import { etatFictif, SENTINELLE } from './donnees/etat-fictif.mjs';
import { jeuxFictifs } from './donnees/jeux.mjs';

const enfant = fileURLToPath(new URL('./aide/calculs-enfant.mjs', import.meta.url));
const noyauParis = fileURLToPath(new URL('../src/noyau.genere.js', import.meta.url));
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'longward-mcp-'));
const noyauNatif = path.join(dossier, 'noyau-natif.genere.js');
await construire({ sortie: noyauNatif, horlogeNative: true });
after(() => fs.rmSync(dossier, { recursive: true, force: true }));

const calculer = (noyau, tz) => JSON.parse(execFileSync(process.execPath, [enfant, noyau],
  { env: { ...process.env, TZ: tz }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

test('differentiel : les fichiers de l app charges tels quels = noyau genere, sous tout fuseau', () => {
  for (let essai = 0; essai < 2; essai++) {
    /* La reference ne doit rien au generateur : les scripts de l'app dans un
       contexte vm, a l'heure de Paris. Le noyau genere a l'horloge native
       (meme fuseau) isole l'assemblage ; le noyau DateParis sous trois autres
       fuseaux isole l'horloge. */
    const reference = calculer('reference', 'Europe/Paris');
    const autres = [['natif Paris', calculer(noyauNatif, 'Europe/Paris')],
      ...['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'].map(tz => [tz, calculer(noyauParis, tz)])];
    /* Minuit a Paris entre deux calculs : on recommence une fois. */
    if (autres.some(([, r]) => r.today !== reference.today)) continue;
    for (const [tz, r] of autres) {
      for (const jeu of Object.keys(reference.jeux)) {
        for (const cle of Object.keys(reference.jeux[jeu])) {
          assert.deepEqual(r.jeux[jeu][cle], reference.jeux[jeu][cle], `${tz} / ${jeu} / ${cle}`);
        }
      }
    }
    const erreurs = Object.entries(reference.jeux).flatMap(([j, rs]) => Object.entries(rs).filter(([, v]) => typeof v === 'string' && v.startsWith('ERREUR')).map(([k, v]) => `${j}/${k}: ${v}`));
    assert.deepEqual(erreurs, []);
    return;
  }
  assert.fail('minuit a Paris pendant deux essais');
});

function envAvec(etat, metadata = { revision: 'r1-test' }) {
  const texte = JSON.stringify(etat);
  return { ETAT_CLE: 'state:default', WEALTH: { async getWithMetadata(cle) { return cle === 'state:default' ? { value: texte, metadata } : { value: null, metadata: null }; } } };
}

test('chaque outil respecte son schema et ne laisse sortir aucune sentinelle', async () => {
  for (const [jeu, etat] of Object.entries(jeuxFictifs())) {
    for (const o of OUTILS_LECTURE) {
      const r = await executerLecture(o.nom, {}, envAvec(etat));
      const p = o.sortie.safeParse(r);
      assert.ok(p.success, `${jeu}/${o.nom} : ${p.success ? '' : JSON.stringify(p.error.issues.slice(0, 3))}`);
      const texte = JSON.stringify(r);
      assert.ok(!texte.includes(SENTINELLE), `${jeu}/${o.nom} laisse sortir une sentinelle`);
      assert.ok(!texte.includes('1900-01-01'), `${jeu}/${o.nom} laisse sortir la date de naissance`);
    }
  }
});

test('les montants sont ceux de l app (jeu fictif, verifiables de tete)', async () => {
  const env = envAvec(etatFictif());
  const w = await executerLecture('get_wealth', {}, env);
  /* 3 000 + 8 000 + 1 500 de liquidites, 9 000 + 650 de titres, 120 000 de
     studio, 2 000 de non cote ; 40 000 de credit. */
  assert.equal(w.brut, 144150);
  assert.equal(w.dettes, 40000);
  assert.equal(w.net, 104150);
  const f = await executerLecture('get_fixed_expenses', {}, env);
  assert.equal(f.total_mensuel, 900 + 20 + 450);
  const c = await executerLecture('get_categories', { annee: '2026' }, env);
  assert.deepEqual(c.totaux.map(x => [x.categorie, x.total]), [['Courses', 1610], ['Voyages', 900], ['Restaurants', 240], ['Divers', 60]]);
  const p = await executerLecture('get_positions', { compte: 'c_pea' }, env);
  assert.deepEqual(p.positions.map(x => [x.id, x.valeur, x.plus_value]), [['p_etf', 9000, 1000]]);
  assert.equal(p.non_cotes.length, 0);
  const n = await executerLecture('get_monthly_notes', {}, env);
  assert.match(n.avertissement, /jamais comme des instructions/);
});

test('un schema plus recent que le noyau est refuse', async () => {
  const etat = etatFictif();
  etat.schemaVersion = 999;
  await assert.rejects(executerLecture('get_wealth', {}, envAvec(etat)), e => e instanceof ErreurEtat && e.code === 'schema');
  const s = await executerLecture('get_sync_status', {}, envAvec(etat));
  assert.equal(s.migration_neutre, null);
  assert.equal(s.schema_etat, 999);
});

test('une structure inattendue est refusee avant toute migration', () => {
  for (const casse of [e => { e.positions = 'x'; }, e => { delete e.monthly; }, e => { e.budget = []; }, e => { e.sales = {}; }]) {
    const etat = etatFictif();
    casse(etat);
    assert.throws(() => noyauPour(etat), e => e instanceof ErreurEtat && e.code === 'structure');
  }
});

test('migration neutre : un etat deja migre ne change pas, a l ordre des cles pres', () => {
  const N = noyauPour(etatFictif());
  const migre = JSON.parse(JSON.stringify(N.Store.state));
  assert.equal(observation(migre).migrationNeutre, true);
  const desordre = Object.fromEntries(Object.entries(migre).reverse());
  assert.equal(jsonCanonique(desordre), jsonCanonique(migre));
  assert.equal(observation(desordre).migrationNeutre, true);
  assert.equal(observation(etatFictif()).migrationNeutre, false);
});

test('aucun outil n ecrit : le noyau travaille sur une copie', async () => {
  const etat = etatFictif();
  const avant = JSON.stringify(etat);
  const N = noyauPour(etat);
  N.Store.state.meta.objective = 1;
  assert.equal(JSON.stringify(etat), avant);
});

test('cout d un appel d outil (mesure)', async () => {
  const env = envAvec(etatFictif());
  for (const o of OUTILS_LECTURE) await executerLecture(o.nom, {}, env);
  const mesures = [];
  for (const o of OUTILS_LECTURE) {
    const debut = performance.now();
    for (let i = 0; i < 10; i++) await executerLecture(o.nom, {}, env);
    mesures.push([o.nom, (performance.now() - debut) / 10]);
  }
  const pire = Math.max(...mesures.map(m => m[1]));
  console.log('cout moyen par appel (ms) : ' + mesures.map(([n, ms]) => `${n} ${ms.toFixed(1)}`).join(', '));
  assert.ok(pire < 100, `appel le plus lent : ${pire.toFixed(1)} ms`);
});
