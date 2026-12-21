/* La lecture de l'etat est celle du worker de l'app : memes revisions (jeton
   r1-, date, empreinte) sur un meme faux KV. Les fonctions du worker sont
   extraites de _worker.js tel qu'il est dans le depot, pas recopiees. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as espree from 'espree';
import { lireEtat, ecrireEtat, cleEtat, revisionDe, empreinteAncienne, ErreurEtat, MAX_OCTETS, PROTO_ETAT, cleVue, cleSuite, cleRev, DUREE_RELAIS, assurerRelais } from '../src/etat.js';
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
  ['json', 'dateDeCorps', 'versionDeSchema', 'jetonRevision', 'empreinteAncienne', 'refusDeConflit',
   'SAUTS_RELAIS', 'CACHE_RELAIS', 'cleVue', 'cleSuite', 'cleRev', 'suivreRelais', 'rattraperConnu', 'lireEtatKV', 'ecrireEtatKV', 'keyFor'].map(extraire).join('\n')
  + '\n({ dateDeCorps, empreinteAncienne, lireEtatKV, ecrireEtatKV, keyFor, cleVue, cleSuite, cleRev })',
  { crypto, TextEncoder, JSON, Uint8Array, Response, URLSearchParams, Date });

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

/* LE RELAIS, de bout en bout : le connecteur ecrit, et le worker de l'app,
   dont le lieu ne voit encore que l'ancienne version, le lit. Le faux KV
   « perime » rend l'etat d'avant l'ecriture et tait les vues, comme un cache
   KV qui garde une valeur et une absence. */
const B0 = JSON.stringify({ positions: [], monthly: [], meta: { savedAt: '2026-12-21T10:00:00.000Z' }, x: 0 });
const B1 = JSON.stringify({ positions: [], monthly: [], meta: { savedAt: '2026-12-21T10:05:00.000Z' }, x: 1 });
const B2 = JSON.stringify({ positions: [], monthly: [], meta: { savedAt: '2026-12-21T10:06:00.000Z' }, x: 2 });
const R0 = 'r1-00000000-0000-4000-8000-000000000000';
const R1 = 'r1-11111111-1111-4111-8111-111111111111';
const R2 = 'r1-22222222-2222-4222-8222-222222222222';
const C = 'state:default';
const B0META = { revision: R0 };
function perime(kv, { vues = false, muettes = [] } = {}) {
  const avant = { value: B0, metadata: B0META };
  const muette = cle => (!vues && cle.startsWith(C + ':vue:')) || muettes.includes(cle);
  return { ...kv,
    getWithMetadata: async (cle, o) => (cle === C ? { ...avant }
      : muette(cle) ? { value: null, metadata: null } : kv.getWithMetadata(cle, o)),
    put: (...a) => kv.put(...a) };
}
const ecrirePourApp = (kv, base, corps) => worker.ecrireEtatKV({ WEALTH: kv }, C, corps, JSON.parse(corps), new URLSearchParams('proto=2&base=' + base));

test('relais : le connecteur laisse la suite, la vue et sa revision apres l etat, pour un jour', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  assert.deepEqual(kv.ecritures().map(o => o.cle), [C, cleSuite(C, R0), cleVue(C, R0), cleRev(C, R1)]);
  for (const o of kv.ecritures().slice(1)) {
    assert.equal(o.options.expirationTtl, DUREE_RELAIS);
    assert.equal(o.options.metadata.revision, R1);
    assert.equal(kv.donnees.get(o.cle).valeur, B1);
  }
  assert.equal(kv.donnees.get(cleRev(C, R1)).metadata.base, R0);
  assert.equal(cleVue(C, R0), worker.cleVue(C, R0));
  assert.equal(cleSuite(C, R0), worker.cleSuite(C, R0));
  assert.equal(cleRev(C, R1), worker.cleRev(C, R1));
});

test('relais : le worker de l app et le connecteur suivent les memes vues', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B2, R1, R2);
  const vieux = perime(kv, { vues: true });
  const a = await worker.lireEtatKV({ WEALTH: vieux }, C);
  const b = await lireEtat({ WEALTH: vieux, ETAT_CLE: C });
  assert.equal(a.revision, R2);
  assert.equal(b.revision, R2);
  assert.equal(a.texte, B2);
  assert.equal(b.texte, B2);
});

test('relais : un lieu qui ne voit que l ancienne version refuse l ecriture de l app, et joint la suite', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  const r = await ecrirePourApp(perime(kv), R0, B0.replace('"x":0', '"x":9'));
  assert.equal(r.status, 409);
  const d = await r.json();
  assert.equal(d.remoteRevision, R1);
  assert.deepEqual(d.suite, { texte: B1, revision: R1 });
  assert.equal(kv.donnees.get(C).valeur, B1, 'la version du connecteur reste en place');
  assert.equal(kv.donnees.get(C).metadata.revision, R1);
});

test('relais : la vue visible, le refus joint aussi la version du connecteur', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  const d = await (await ecrirePourApp(perime(kv, { vues: true }), R0, B0)).json();
  assert.equal(d.remoteRevision, R1);
  assert.deepEqual(d.suite, { texte: B1, revision: R1 });
});

test('relais : l app qui a pris la version jointe ecrit dessus, meme si son lieu voit encore l ancienne', async () => {
  for (const vues of [true, false]) {
    const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
    await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
    await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B2, R1, R2);
    const B3 = B2.replace('"x":2', '"x":3');
    const r = await ecrirePourApp(perime(kv, { vues }), R2, B3);
    assert.equal(r.status, 200, `vues ${vues ? 'visibles' : 'muettes'}`);
    assert.equal(kv.donnees.get(C).valeur, B3);
  }
});

test('relais : la lecture d un appareil qui a deja la version du connecteur la lui rend, vues muettes', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B2, R1, R2);
  const vieux = perime(kv);
  assert.equal((await worker.lireEtatKV({ WEALTH: vieux }, C)).revision, R0, 'sans rien dire, le lieu rend ce qu il voit');
  for (const connu of [R1, R2]) {
    const e = await worker.lireEtatKV({ WEALTH: vieux }, C, connu);
    assert.equal(e.revision, connu, `qui a ${connu} le retrouve`);
    assert.equal(e.texte, connu === R1 ? B1 : B2);
  }
  const autre = await worker.lireEtatKV({ WEALTH: vieux }, C, 'r1-99999999-9999-4999-8999-999999999999');
  assert.equal(autre.revision, R0, 'une revision inconnue ne change rien');
});

test('relais : en retard sur le connecteur, l appareil n est pas pris pour en avance', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B2, R1, R2);
  const r = await ecrirePourApp(kv, R1, B0);
  assert.equal(r.status, 409, 'la base R1 est remplacee');
  assert.equal((await r.json()).remoteRevision, R2, 'par la derniere version, que ce lieu voit');
  assert.equal(kv.donnees.get(C).valeur, B2);
});

test('relais : la suite jointe va jusqu a la derniere version, meme quand la vue de la base est muette', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B2, R1, R2);
  const d = await (await ecrirePourApp(perime(kv, { vues: true, muettes: [cleVue(C, R0)] }), R0, B0)).json();
  assert.deepEqual(d.suite, { texte: B2, revision: R2 });
});

test('relais : manquant, il se repose tant que l etat porte la revision ; present ou depasse, rien', async () => {
  const kv = fauxKV({ [C]: { valeur: B1, metadata: { revision: R1 } } });
  const env = { WEALTH: kv, ETAT_CLE: C };
  assert.equal(await assurerRelais(env, R0, R1), 'pose');
  assert.deepEqual(kv.ecritures().map(o => o.cle), [cleSuite(C, R0), cleVue(C, R0), cleRev(C, R1)]);
  assert.equal(await assurerRelais(env, R0, R1), 'present');
  assert.equal(kv.ecritures().length, 3);
  const kv2 = fauxKV({ [C]: { valeur: B2, metadata: { revision: R2 } } });
  assert.equal(await assurerRelais({ WEALTH: kv2, ETAT_CLE: C }, R0, R1), 'depasse');
  assert.deepEqual(kv2.ecritures(), []);
  const kv3 = fauxKV({ [C]: { valeur: B1, metadata: { revision: R1 } } });
  assert.equal(await assurerRelais({ ETAT_CLE: C, WEALTH: { ...kv3, put: async () => { throw new Error('KV en panne'); } } }, R0, R1), 'incomplet');
  /* Un lieu qui ne voit encore que la base n'a pas le corps : il ne renonce
     pas, il le dit. */
  const kv4 = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  assert.equal(await assurerRelais({ WEALTH: kv4, ETAT_CLE: C }, R0, R1), 'incomplet');
  assert.deepEqual(kv4.ecritures(), []);
});

test('relais : une suite manquee arrete le relais avant rev:, que la finalisation repose', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  let rate = false;
  const env = { ETAT_CLE: C, WEALTH: { ...kv, put: async (cle, ...r) => {
    if (cle === cleSuite(C, R0) && !rate) { rate = true; throw new Error('KV en panne'); }
    return kv.put(cle, ...r);
  } } };
  assert.equal(await ecrireEtat(env, B1, R0, R1), R1);
  assert.deepEqual(kv.ecritures().map(o => o.cle), [C], 'ni vue ni rev: apres une suite manquee');
  assert.equal(await assurerRelais(env, R0, R1), 'pose');
  for (const c of [cleSuite(C, R0), cleVue(C, R0), cleRev(C, R1)]) assert.equal(kv.donnees.get(c)?.metadata?.revision, R1, c);
});

test('relais : sans ecriture du connecteur, rien ne change pour l app', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  const r = await ecrirePourApp(kv, R0, B1);
  assert.equal(r.status, 200);
  assert.deepEqual(kv.ecritures().map(o => o.cle), [C], 'l app n ecrit pas de relais');
  const ancien = await ecrirePourApp(kv, R0, B2);
  assert.equal(ancien.status, 409);
  assert.equal((await ancien.json()).suite, undefined, 'un refus ordinaire ne joint rien');
});

test('relais : le connecteur refuse d ecrire sur une base qui a deja une suite', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  await ecrireEtat({ WEALTH: kv, ETAT_CLE: C }, B1, R0, R1);
  const n = kv.ecritures().length;
  await assert.rejects(ecrireEtat({ WEALTH: perime(kv), ETAT_CLE: C }, B2, R0, R2), e => e instanceof ErreurEtat && e.code === 'conflit');
  assert.equal(kv.ecritures().length, n, 'rien n est ecrit');
});

test('relais : un relais qui ne s ecrit pas n annule pas l ecriture faite', async () => {
  const kv = fauxKV({ [C]: { valeur: B0, metadata: B0META } });
  const env = { ETAT_CLE: C, WEALTH: { ...kv, put: async (cle, ...r) => { if (cle !== C) throw new Error('KV en panne'); return kv.put(cle, ...r); } } };
  assert.equal(await ecrireEtat(env, B1, R0, R1), R1);
  assert.equal(kv.donnees.get(C).valeur, B1);
  assert.equal(kv.donnees.get(cleVue(C, R0)), undefined, 'sans relais');
});

test('gardes KV : la vue se lit partout, la suite et l ecriture du relais seulement a l application', async () => {
  const kv = fauxKV({ [C]: { valeur: B0 }, [cleVue(C, R0)]: { valeur: B1, metadata: { revision: R1 } }, [cleSuite(C, R0)]: { valeur: B1, metadata: { revision: R1 } } });
  for (const mode of ['lecture', 'apercu', 'application']) {
    const g = gardeEtat(kv, C, mode);
    assert.ok((await g.getWithMetadata(cleVue(C, R0))).value, mode);
    assert.throws(() => g.getWithMetadata('state:autre:vue:' + R0), e => e instanceof ErreurGarde, mode);
    assert.throws(() => g.getWithMetadata(C + ':vue:'), e => e instanceof ErreurGarde, mode);
    if (mode === 'application') {
      assert.ok((await g.getWithMetadata(cleSuite(C, R0))).value);
      await g.getWithMetadata(cleRev(C, R1));
      await g.put(cleVue(C, R1), B2);
      await g.put(cleSuite(C, R1), B2);
      await g.put(cleRev(C, R2), B2);
    } else {
      assert.throws(() => g.getWithMetadata(cleSuite(C, R0)), e => e instanceof ErreurGarde, mode);
      assert.throws(() => g.getWithMetadata(cleRev(C, R1)), e => e instanceof ErreurGarde, mode);
      assert.throws(() => g.put(cleVue(C, R1), B2), e => e instanceof ErreurGarde, mode);
      assert.throws(() => g.put(cleSuite(C, R1), B2), e => e instanceof ErreurGarde, mode);
      assert.throws(() => g.put(cleRev(C, R2), B2), e => e instanceof ErreurGarde, mode);
    }
    assert.throws(() => g.delete(cleVue(C, R0)), e => e instanceof ErreurGarde, mode);
  }
});
