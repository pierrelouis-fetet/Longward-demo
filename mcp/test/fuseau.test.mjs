/* L'heure de Paris dans un Worker en UTC : DateParis, sous n'importe quel
   fuseau de processus, doit donner exactement ce que la Date native donne
   sous TZ=Europe/Paris (le navigateur du proprietaire). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const enfant = fileURLToPath(new URL('./aide/fuseau-enfant.mjs', import.meta.url));
const lancer = (variante, tz) => JSON.parse(execFileSync(process.execPath, [enfant, variante], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));

test('le processus enfant respecte TZ', () => {
  const decalage = tz => Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(new Date(Date.UTC(2026,0,15)).getTimezoneOffset()))'], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));
  assert.equal(decalage('UTC'), 0);
  assert.equal(decalage('Europe/Paris'), -60);
  assert.equal(decalage('America/Los_Angeles'), 480);
});

const reference = lancer('natif', 'Europe/Paris');

for (const tz of ['UTC', 'Europe/Paris', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata']) {
  test(`DateParis sous TZ=${tz} = Date native sous Europe/Paris`, () => {
    const obtenu = lancer('paris', tz);
    assert.equal(obtenu.length, reference.length);
    const ecarts = obtenu.filter(([nom, v], i) => JSON.stringify(v) !== JSON.stringify(reference[i][1]) || nom !== reference[i][0])
      .map(([nom, v]) => `${nom} : ${JSON.stringify(v)} au lieu de ${JSON.stringify(reference.find(x => x[0] === nom)?.[1])}`);
    assert.deepEqual(ecarts, []);
  });
}

test('le cout de DateParis reste petit', async () => {
  const { DateParis } = await import('../src/fuseau.js');
  const debut = performance.now();
  let s = 0;
  for (let i = 0; i < 20000; i++) {
    const d = new DateParis(2026, i % 12, 1 + (i % 28), 12);
    s += d.getFullYear() + d.getMonth() + d.getDate();
  }
  const ms = performance.now() - debut;
  assert.ok(s > 0);
  assert.ok(ms < 1000, `20 000 dates en ${ms.toFixed(0)} ms`);
});
