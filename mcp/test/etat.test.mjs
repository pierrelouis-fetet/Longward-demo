/* La lecture de l'etat est celle du worker de l'app : memes revisions (jeton
   r1-, date, empreinte) sur un meme faux KV. Les fonctions du worker sont
   extraites de _worker.js tel qu'il est dans le depot, pas recopiees. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as espree from 'espree';
import { lireEtat, cleEtat, revisionDe, empreinteAncienne, ErreurEtat, MAX_OCTETS, PROTO_ETAT } from '../src/etat.js';
import { gardeEtat, gardeOAuth, ErreurGarde } from '../src/index.js';
import { fauxKV } from './aide/kv.mjs';

const source = fs.readFileSync(fileURLToPath(new URL('../../_worker.js', import.meta.url)), 'utf8');
const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', range: true });
function extraire(nom) {
  for (const n of ast.body) {
    const d = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
    if (d?.type === 'FunctionDeclaration' && d.id.name === nom) return source.slice(...d.range);
    if (d?.type === 'VariableDeclaration' && d.declarations.some(x => x.id.name === nom)) return source.slice(...d.range);
  }
  throw new Error(`${nom} introuvable dans _worker.js`);
}
const worker = vm.runInNewContext(
  ['dateDeCorps', 'empreinteAncienne', 'lireEtatKV', 'keyFor'].map(extraire).join('\n')
  + '\n({ dateDeCorps, empreinteAncienne, lireEtatKV, keyFor })',
  { crypto, TextEncoder, JSON, Uint8Array });

const cas = {
  'avec jeton': { valeur: JSON.stringify({ meta: { savedAt: '2026-12-01T10:00:00.000Z' }, x: 1 }), metadata: { revision: 'r1-abc' } },
  'sans jeton, avec date': { valeur: JSON.stringify({ meta: { savedAt: '2026-12-01T10:00:00.000Z' }, x: 2 }) },
  'sans jeton ni date': { valeur: JSON.stringify({ x: 3 }) },
  'metadonnees sans revision': { valeur: JSON.stringify({ x: 4, accents: 'éàü €' }), metadata: { autre: 1 } },
};

for (const [nom, c] of Object.entries(cas)) {
  test(`meme revision que le worker : ${nom}`, async () => {
    const kv = fauxKV({ 'state:default': c });
    const a = await worker.lireEtatKV({ WEALTH: kv }, 'state:default');
    const b = await lireEtat({ WEALTH: kv, ETAT_CLE: 'state:default' });
    assert.equal(b.revision, a.revision);
    assert.equal(b.texte, a.texte);
    assert.equal(await empreinteAncienne(c.valeur), await worker.empreinteAncienne(c.valeur));
    assert.equal(await revisionDe(c.valeur, c.metadata), a.revision);
    assert.deepEqual(kv.ecritures(), []);
  });
}

test('la cle de l app (keyFor) est acceptee, telle quelle', () => {
  for (const email of [undefined, 'quelqu.un+test@exemple.fr']) {
    const cle = worker.keyFor(email);
    assert.equal(cleEtat({ ETAT_CLE: cle }), cle);
  }
});

test('cle absente ou invalide : refus, sans repli sur state:default', () => {
  for (const ETAT_CLE of [undefined, '', 'default', 'state:', 'state:a:backup:v1', 'state:a b', 'token:x', 42]) {
    assert.throws(() => cleEtat({ ETAT_CLE }), e => e instanceof ErreurEtat && e.code === 'configuration', String(ETAT_CLE));
  }
});

test('etat absent, illisible, trop gros ou mal forme : erreur nommee', async () => {
  const essais = [
    [{}, 'absent'],
    [{ 'state:default': { valeur: '' } }, 'absent'],
    [{ 'state:default': { valeur: '{pas du json' } }, 'illisible'],
    [{ 'state:default': { valeur: '[1,2]' } }, 'format'],
    [{ 'state:default': { valeur: 'null' } }, 'format'],
    [{ 'state:default': { valeur: JSON.stringify({ x: 'é'.repeat(MAX_OCTETS / 2 + 1) }) } }, 'volume'],
  ];
  for (const [initial, code] of essais) {
    await assert.rejects(lireEtat({ WEALTH: fauxKV(initial), ETAT_CLE: 'state:default' }), e => e instanceof ErreurEtat && e.code === code, code);
  }
});

test('la lecture demande du texte et un cache court, jamais une ecriture', async () => {
  const kv = fauxKV({ 'state:default': cas['avec jeton'] });
  await lireEtat({ WEALTH: kv, ETAT_CLE: 'state:default' });
  const lecture = kv.journal.find(o => o.op === 'getWithMetadata');
  assert.equal(lecture.cle, 'state:default');
  assert.equal(lecture.options.type, 'text');
  assert.ok(lecture.options.cacheTtl >= 30);
  assert.deepEqual(kv.ecritures(), []);
});

test('le protocole d etat du connecteur est celui du worker', () => {
  const proto = vm.runInNewContext(extraire('PROTO_ETAT') + '\nPROTO_ETAT', {});
  assert.equal(PROTO_ETAT, proto);
});

test('gardes KV : l etat ne s ecrit pas, et la bibliotheque OAuth ne touche que ses cles', async () => {
  const kv = fauxKV({ 'state:default': { valeur: '{}' }, 'state:autre': { valeur: '{}' } });
  const etat = gardeEtat(kv, 'state:default');
  const oauth = gardeOAuth(kv);
  const refus = [
    () => etat.put('state:default', '{}'), () => etat.delete('state:default'), () => etat.list({ prefix: 'state:' }),
    () => etat.get('state:autre'), () => etat.getWithMetadata('state:autre'),
    () => oauth.put('state:default', '{}'), () => oauth.delete('state:default'), () => oauth.get('state:default'),
    () => oauth.getWithMetadata('backup:x'), () => oauth.list({}), () => oauth.list({ prefix: 'state:' }),
    () => oauth.put('client:https://pirate.example', '{}'), () => oauth.put('client-assertion-jti:x', '1'),
  ];
  for (const [i, f] of refus.entries()) assert.throws(f, e => e instanceof ErreurGarde, `essai ${i}`);
  assert.ok(await etat.get('state:default'));
  await oauth.put('grant:x', '1');
  assert.deepEqual(kv.ecritures().map(o => o.cle), ['grant:x']);
});
