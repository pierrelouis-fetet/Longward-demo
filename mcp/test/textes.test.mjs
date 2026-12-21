import { test } from 'node:test';
import assert from 'node:assert/strict';
import { _TEXTES, LANGUES, CLES, langueDe, texteDe } from '../src/textes.js';

test('memes cles en francais et en anglais, aucune vide', () => {
  assert.deepEqual(LANGUES.sort(), ['en', 'fr']);
  for (const l of LANGUES) {
    assert.deepEqual(Object.keys(_TEXTES[l]).sort(), [...CLES].sort(), l);
    for (const k of CLES) assert.ok(String(_TEXTES[l][k]).trim(), `${l}.${k}`);
  }
});

test('memes variables dans les deux langues', () => {
  const vars = t => [...String(t).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  for (const k of CLES) assert.deepEqual(vars(_TEXTES.en[k]), vars(_TEXTES.fr[k]), k);
});

test('langue du navigateur, francais par defaut', () => {
  const r = h => new Request('https://x.test/', { headers: h ? { 'Accept-Language': h } : {} });
  assert.equal(langueDe(r()), 'fr');
  assert.equal(langueDe(r('en-US,en;q=0.9')), 'en');
  assert.equal(langueDe(r('fr-FR,fr;q=0.9,en;q=0.8')), 'fr');
  assert.equal(langueDe(r('de-DE')), 'fr');
});

test('texteDe rend du texte brut : l echappement HTML se fait a la page (connexion.js)', () => {
  const k = CLES.find(c => /\{\w+\}/.test(_TEXTES.fr[c]));
  const v = /\{(\w+)\}/.exec(_TEXTES.fr[k])[1];
  assert.ok(texteDe('fr', k, { [v]: '<b>' }).includes('<b>'));
  assert.equal(texteDe('xx', 'accueil'), _TEXTES.fr.accueil);
});
