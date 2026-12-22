/* Le controle qui precede tout deploiement de la beta : le modele livre est
   refuse, une configuration remplie passe, et chaque ecart est nomme. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifier, lireJsonc } from '../scripts/verifier-beta.mjs';

const lire = f => lireJsonc(readFileSync(new URL(f, import.meta.url), 'utf8'));
const modele = lire('../wrangler.beta.jsonc');
const voisin = lire('../wrangler.jsonc');
const BASE = '11111111-2222-4333-8444-555555555555';
const app = { name: 'longward-beta', d1_databases: [{ binding: 'DB', database_id: BASE }] };
function remplie(changer = () => {}) {
  const c = structuredClone(modele);
  c.account_id = 'a'.repeat(32);
  c.kv_namespaces.forEach(n => { n.id = 'b'.repeat(32); });
  c.d1_databases[0].database_id = BASE;
  Object.assign(c.vars, { URL_MCP: 'https://longward-beta-mcp.exemple.workers.dev/mcp', URL_APP: 'https://app.exemple.test/',
    SUPABASE_URL: 'https://projet-fictif.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fictive0123456789' });
  changer(c);
  return c;
}

test('le modele livre est refuse, une configuration remplie passe', () => {
  assert.ok(verifier(modele, voisin, app).length > 0);
  assert.deepEqual(verifier(remplie(), voisin, app), []);
});

test('depuis l arbre d un seul proprietaire, rien ne se deploie, meme avec la bonne base', () => {
  const proprietaire = { ...app, name: 'longward' };
  assert.deepEqual(verifier(remplie(), voisin, proprietaire), ['cet arbre n\'est pas celui de l\'app beta (../wrangler.json)']);
  assert.ok(verifier(remplie(), voisin, {}).length > 0);
});

test('l arbre qui execute la suite est reconnu pour ce qu il est', () => {
  const ici = lire('../../wrangler.json');
  const p = verifier(remplie(), voisin, ici);
  assert.equal(p.some(x => x.startsWith('cet arbre n\'est pas')), ici.name !== 'longward-beta');
  assert.ok(p.some(x => x.startsWith('DB n\'est pas')), 'une base fictive n est celle d aucun arbre');
});

const ecarts = {
  'nom du Worker du proprietaire': c => { c.name = voisin.name; },
  'namespace KV du proprietaire': c => c.kv_namespaces.forEach(n => { n.id = voisin.kv_namespaces[0].id; }),
  'deux namespaces differents': c => { c.kv_namespaces[1].id = 'c'.repeat(32); },
  'adresse du proprietaire': c => { c.vars.URL_MCP = voisin.vars.URL_MCP; },
  'autre base D1': c => { c.d1_databases[0].database_id = '99999999-2222-4333-8444-555555555555'; },
  'sans compte Cloudflare': c => { delete c.account_id; },
  'sans mode comptes': c => { delete c.vars.UTILISATEURS; },
  'cle d etat historique, meme vide': c => { c.vars.ETAT_CLE = ''; },
  'secret en clair': c => { c.vars.CLE_COOKIE = 'x'; },
  'valeur oubliee': c => { c.vars.URL_APP = 'https://<adresse>/'; },
  'sans purge planifiee': c => { delete c.triggers; },
  'purge une fois par jour': c => { c.triggers.crons = ['17 3 * * *']; },
  'purge planifiee deux fois': c => { c.triggers.crons.push('47 * * * *'); },
  'cle secrete de Supabase a la place de la publiable': c => { c.vars.SUPABASE_PUBLISHABLE_KEY = 'sb_secret_fictive0123456789'; },
  'cle d administration de Supabase': c => { c.vars.SUPABASE_SERVICE_ROLE_KEY = 'x'; },
  'adresses de previsualisation': c => { c.preview_urls = true; },
};
for (const [nom, changer] of Object.entries(ecarts)) {
  test('refuse : ' + nom, () => { assert.ok(verifier(remplie(changer), voisin, app).length > 0); });
}
