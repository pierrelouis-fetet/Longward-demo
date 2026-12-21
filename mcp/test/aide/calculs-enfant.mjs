/* Calcule les sorties de tous les outils de lecture sur les jeux fictifs,
   avec un noyau donne (variante horloge native ou DateParis), et les ecrit en
   JSON. Lance par calculs.test.mjs avec differentes valeurs de TZ. */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { _DEFINITIONS } from '../../src/outils-lecture.js';
import { preparerNoyau } from '../../src/calculs.js';
import { jeuxFictifs } from '../donnees/jeux.mjs';

const [, , cheminNoyau] = process.argv;
/* 'reference' : les fichiers de l'app charges tels quels (aide/reference-vm.mjs). */
const { creerNoyau } = cheminNoyau === 'reference'
  ? { creerNoyau: (await import('./reference-vm.mjs')).creerNoyauReference }
  : await import(pathToFileURL(path.resolve(cheminNoyau)).href);
const graine = () => ({ meta: {}, targets: {}, strategy: {}, accountInfo: {}, now: {}, monthly: [], positions: [], budget: { expenses: [] }, accountTypes: [], accounts: [] });

const ARGS = { get_budget: [{}, { annee: '2025' }], get_history: [{}, { periode: '1y' }, { periode: 'ytd' }], get_sales: [{}, { periode: 'ytd' }],
  get_categories: [{}, { annee: '2025' }], get_loans: [{}], get_monthly_notes: [{}, { annee: '2026' }], get_accounts: [{}, { inclure_clotures: true }], get_positions: [{}, { compte: 'c_pea' }] };

const sortie = { today: null, jeux: {} };
for (const [nom, etat] of Object.entries(jeuxFictifs())) {
  const resultats = {};
  for (const def of _DEFINITIONS) {
    for (const args of ARGS[def.nom] || [{}]) {
      const N = preparerNoyau(creerNoyau(graine()), structuredClone(etat));
      sortie.today = N.todayISO();
      try { resultats[def.nom + JSON.stringify(args)] = def.calculer(N, args); }
      catch (e) { resultats[def.nom + JSON.stringify(args)] = 'ERREUR ' + e.message; }
    }
  }
  sortie.jeux[nom] = resultats;
}
process.stdout.write(JSON.stringify(sortie));
