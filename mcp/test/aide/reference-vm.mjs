/* Le noyau de REFERENCE : les fichiers de l'app charges tels quels, comme le
   navigateur les charge, en scripts classiques qui partagent une portee
   globale (un contexte vm), sans rien du generateur : ni assemblage dans une
   fonction, ni horloge de Paris, ni extraction des emprunts, ni analyse des
   gardes. Le differentiel compare le noyau genere a celui-ci.

   Trois ecarts avec la page, voulus et seuls :
   - `seed.js` n'est pas charge (il peut contenir des donnees personnelles
     dans une instance privee) ; la graine du
     connecteur tient sa place sous les deux noms que le store lit au
     chargement, SEED et SEED_ACCOUNTS ;
   - `parties.js` n'est pas charge (il lit `location`) ; `partieChargee`, la
     seule fonction que les parties appellent, est fournie vide ;
   - le navigateur annonce le francais, la langue du noyau (le generateur fixe
     currentLang a 'fr') : sans choix enregistre, la demonstration suit la
     langue du navigateur, et l'instance privee ouvre en francais de toute
     facon.

   L'horloge est celle du processus : le test lance ce chargeur sous
   TZ=Europe/Paris, le fuseau du navigateur du proprietaire. */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOMS_EXPOSES } from '../../scripts/construire-noyau.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FICHIERS = [
  'assets/i18n-1-socle.js', 'assets/i18n-2-anglais.js', 'assets/i18n-3-anglais-fin.js', 'assets/seed-budget.js',
  'assets/store-01-socle.js', 'assets/store-02-bases-calcul-nommees.js', 'assets/store-03-calculs-1.js',
  'assets/store-04-calculs-2.js', 'assets/store-05-analyses.js', 'assets/store-06-controles-coherence.js',
  'assets/store-07-societes.js', 'assets/store-08-import.js', 'assets/insights.js',
];
const scripts = FICHIERS.map(f => new vm.Script(fs.readFileSync(path.join(RACINE, f), 'utf8'), { filename: f }));

export function creerNoyauReference(graine) {
  const ctx = { console, structuredClone, partieChargee() {}, navigator: { language: 'fr-FR', languages: ['fr-FR'] } };
  ctx.window = ctx;
  vm.createContext(ctx);
  ctx.__graine = graine;
  vm.runInContext('var SEED = __graine; var SEED_ACCOUNTS = (__graine && __graine.accounts) || [];', ctx);
  for (const s of scripts) s.runInContext(ctx);
  const N = {};
  /* Pour les comparaisons avec les gestionnaires de l'app
     (test/gestionnaires.test.mjs) : du code, tire tel quel des fichiers de
     l'app, s'execute dans la meme portee. Non enumerable : le differentiel
     ne le voit pas. */
  Object.defineProperty(N, '__executer', { value: code => vm.runInContext(code, ctx) });
  for (const nom of NOMS_EXPOSES) {
    Object.defineProperty(N, nom, { enumerable: true, get: () => vm.runInContext(nom, ctx) });
  }
  return N;
}
