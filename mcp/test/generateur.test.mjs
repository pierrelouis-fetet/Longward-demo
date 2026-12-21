/* Le generateur du noyau refuse un code du store qui appellerait une partie
   absente du Worker (synchronisation, cours de bourse) sans la garde typeof
   qui la rend facultative, et accepte les gardes reelles de l'app. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlerTexte, construire } from '../scripts/construire-noyau.mjs';

const refuse = async (code, motif) => assert.rejects(controlerTexte(code), e => motif.test(e.message), code);
const accepte = code => assert.doesNotReject(controlerTexte(code), code);

test('gardes acceptees', async () => {
  await accepte(`if (typeof CloudSync !== 'undefined') CloudSync.push();`);
  await accepte(`typeof CloudSync === 'undefined' ? 0 : CloudSync.push();`);
  await accepte(`typeof Quotes !== 'undefined' && Quotes.refresh();`);
  await accepte(`typeof Quotes === 'undefined' || Quotes.refresh();`);
  await accepte(`function f() { if (typeof CloudSync === 'undefined') return; CloudSync.push(); }`);
  await accepte(`function f() { if (typeof CloudSync === 'undefined') throw new Error('x'); CloudSync.push(); }`);
  await accepte(`const dispo = () => typeof Quotes !== 'undefined'; if (dispo()) Quotes.refresh();`);
  await accepte(`function dispo() { return typeof Quotes === 'function' || typeof Quotes === 'object'; } dispo() && Quotes.get();`);
  await accepte(`const v = typeof SEED_VERSION !== 'undefined' ? SEED_VERSION : 0;`);
  await accepte(`if (!(typeof CloudSync === 'undefined')) CloudSync.push();`);
});

test('gardes dans la mauvaise branche refusees', async () => {
  const sans = /sans garde typeof/;
  await refuse(`CloudSync.push();`, sans);
  await refuse(`if (typeof CloudSync === 'undefined') CloudSync.push();`, sans);
  await refuse(`if (typeof CloudSync !== 'undefined') {} else CloudSync.push();`, sans);
  await refuse(`typeof CloudSync !== 'undefined' ? 0 : CloudSync.push();`, sans);
  await refuse(`typeof Quotes === 'undefined' && Quotes.refresh();`, sans);
  await refuse(`typeof Quotes !== 'undefined' || Quotes.refresh();`, sans);
  await refuse(`function f() { if (typeof CloudSync !== 'undefined') return; CloudSync.push(); }`, sans);
  await refuse(`function f() { CloudSync.push(); if (typeof CloudSync === 'undefined') return; }`, sans);
  await refuse(`const dispo = () => typeof Quotes === 'undefined'; if (dispo()) Quotes.refresh();`, sans);
  await refuse(`const dispo = () => true; if (dispo()) Quotes.refresh();`, sans);
  await refuse(`function g() { return g(); } if (g()) Quotes.refresh();`, sans);
  await refuse(`if (typeof Quotes !== 'undefined') {} Quotes.refresh();`, sans);
});

test('gardiens resolus par la portee : masquage, reaffectation, gardien non appele', async () => {
  const sans = /sans garde typeof/;
  /* Un gardien local qui porte le nom d'un vrai gardien ne garde rien. */
  await refuse(`const dispo = () => typeof Quotes !== 'undefined'; function f() { const dispo = () => true; if (dispo()) Quotes.refresh(); }`, sans);
  /* Le vrai gardien, appele depuis une fonction qui ne le masque pas, garde. */
  await accepte(`const dispo = () => typeof Quotes !== 'undefined'; function f() { if (dispo()) Quotes.refresh(); }`);
  /* Une variable reaffectee n'est plus un gardien. */
  await refuse(`let ok = typeof Quotes !== 'undefined'; ok = true; if (ok) Quotes.refresh();`, sans);
  await accepte(`const ok = typeof Quotes !== 'undefined'; if (ok) Quotes.refresh();`);
  /* Une fonction gardienne non appelee (sa valeur est toujours vraie). */
  await refuse(`const dispo = () => typeof Quotes !== 'undefined'; if (dispo) Quotes.refresh();`, sans);
  await refuse(`function dispo() { return typeof Quotes !== 'undefined'; } if (dispo) Quotes.refresh();`, sans);
  /* Une fonction reaffectee ; un parametre ne garde rien. */
  await refuse(`let dispo = () => typeof Quotes !== 'undefined'; dispo = () => true; if (dispo()) Quotes.refresh();`, sans);
  await refuse(`function dispo() { return typeof Quotes !== 'undefined'; } dispo = () => true; if (dispo()) Quotes.refresh();`, sans);
  await refuse(`const dispo = x => x; if (dispo(typeof Quotes !== 'undefined')) Quotes.refresh();`, sans);
  await accepte(`const dispo = x => typeof Quotes !== 'undefined' && !!x; if (dispo(1)) Quotes.refresh();`);
  /* Un gardien asynchrone ou generateur rend un objet toujours vrai. */
  await refuse(`async function dispo() { return typeof Quotes !== 'undefined'; } if (dispo()) Quotes.refresh();`, sans);
  await refuse(`const dispo = async () => typeof Quotes !== 'undefined'; if (dispo()) Quotes.refresh();`, sans);
  await refuse(`function* dispo() { return typeof Quotes !== 'undefined'; } if (dispo()) Quotes.refresh();`, sans);
  /* Une declaration de fonction placee apres le retour anticipe est remontee :
     elle peut s'appeler avant lui. Une expression de fonction, non. */
  await refuse(`function f() { g(); if (typeof Quotes === 'undefined') return; function g() { Quotes.refresh(); } }`, sans);
  await accepte(`function f() { if (typeof Quotes === 'undefined') return; const g = () => Quotes.refresh(); g(); }`);
  /* typeof d'une variable locale qui masque le nom global. */
  await refuse(`function f(Quotes) { if (typeof Quotes !== 'undefined') {} } if (typeof Quotes2 !== 'undefined') Quotes.refresh();`, /sans garde typeof|noms libres/);
  await refuse(`function f() { let Quotes; const ok = typeof Quotes !== 'undefined'; return ok; } const ok2 = (() => { let Quotes = 1; return typeof Quotes !== 'undefined'; })(); if (ok2) Quotes.refresh();`, sans);
});

test('le noyau ne contient ni la graine reelle ni les declarations privees des fichiers empruntes', async () => {
  const a = await construire({ ecrire: false });
  for (const interdit of ['SEED_BUDGET', 'SEED_MONTHLY', 'SEED_POSITIONS', 'SEED_ACCOUNT_INFO']) {
    assert.ok(!new RegExp('\\b' + interdit + '\\b').test(a.texte), interdit);
  }
  /* Seuls les noms listes sont empruntes (les facultatifs quand le fichier
     les declare) : aucune autre declaration de seed-budget.js ou
     d'insights.js n'entre. */
  const fs = await import('node:fs');
  const espree = await import('espree');
  const racine = new URL('../../', import.meta.url);
  for (const [f, obligatoires, facultatifs = []] of (await import('../scripts/construire-noyau.mjs')).EMPRUNTS) {
    const noms = [...obligatoires, ...facultatifs];
    const ast = espree.parse(fs.readFileSync(new URL(f, racine), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
    for (const n of ast.body) {
      const declares = n.type === 'VariableDeclaration' ? n.declarations.map(d => d.id.name) : n.id ? [n.id.name] : [];
      for (const nom of declares) {
        if (noms.includes(nom)) continue;
        assert.ok(!new RegExp('(?:const|let|var|function)\\s+' + nom + '\\b').test(a.texte.split('---- emprunte a ' + f)[1]?.split('/* ----')[0] || ''), `${f} : ${nom}`);
      }
    }
  }
});

test('noms libres et parties exclues refuses', async () => {
  await refuse(`fetch('https://exemple.test');`, /noms libres sans definition : fetch/);
  await refuse(`localStorage.getItem('x');`, /noms libres sans definition : localStorage/);
  await refuse(`document.title = 'x';`, /noms libres sans definition : document/);
  await assert.rejects(controlerTexte(`Ecritures.sauver();`, new Set(['Ecritures'])), /partie exclue/);
});

test('le noyau reel se construit, de facon reproductible', async () => {
  const a = await construire({ ecrire: false });
  const b = await construire({ ecrire: false });
  assert.equal(a.texte, b.texte);
  assert.match(a.texte, /const Date = DateParis;/);
  assert.equal(a.parties.length, 7);
  assert.match(a.versionSources, /^[0-9a-f]{16}$/);
  const n = await construire({ ecrire: false, horlogeNative: true });
  assert.ok(!n.texte.includes('const Date = DateParis;'));
});
