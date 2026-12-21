/* La matrice de couverture est a jour, et chaque geste de l'app qui
   enregistre des donnees a un statut. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { genererMatrice } from '../scripts/matrice.mjs';

test('chaque geste de l’app qui enregistre est couvert, composé, exclu ou d’interface', async () => {
  const { gestes, aClasser } = await genererMatrice();
  assert.ok(gestes.length > 50, `trop peu de gestes trouvés (${gestes.length}) : la lecture de l'app a changé`);
  assert.deepEqual(aClasser.map(g => `${g.fichier}:${g.nom}`), [], 'classer ces gestes dans scripts/matrice.mjs (GESTES)');
});

test('MATRICE.md est à jour (npm run matrice)', async () => {
  const { md } = await genererMatrice();
  const fichier = fs.readFileSync(new URL('../MATRICE.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(fichier, md, 'relancer npm run matrice');
});
