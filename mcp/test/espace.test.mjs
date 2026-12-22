/* L'espace qui se cree quand une personne branche son IA avant d'avoir ouvert
   l'app : ce qu'il contient, quand il se cree, et quand il ne se cree pas.
   Tout est fictif ; ce qui vient de `assets/seed.js` ne s'affiche jamais, meme
   dans un echec : une instance privee y garde de vraies donnees. */
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { A, B, REV_A, REV_B, CLAUDE, CHATGPT, URL_APP, Bocal, etatStocke, instance, supabase } from './aide/banc-comptes.mjs';
import { CREE_PAR_CONNECTEUR, texteEtatVierge } from '../src/etat-vierge.js';
import { jsonCanonique, nouveauNoyau, noyauPour, observation } from '../src/calculs.js';
import { MARQUEUR_VIERGE } from './aide/vierge.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/* La graine de cet arbre, dans un contexte a part. */
function graineDeLArbre() {
  const ctx = { structuredClone, currentLang: () => 'fr' };
  vm.createContext(ctx);
  for (const f of ['assets/seed-budget.js', 'assets/seed.js']) vm.runInContext(fs.readFileSync(path.join(RACINE, f), 'utf8'), ctx);
  return JSON.parse(vm.runInContext('JSON.stringify({ vierge: blankState(), strategie: SEED_STRATEGY })', ctx));
}
/* L'empreinte de la strategie de la demo publiee, figee ici : une reference qui
   ne doit rien a ce que le connecteur porte. */
const STRATEGIE_PUBLIEE = '1c01be93849377f3424bfa93a4bf828543222f0b519a6d3a42d3df0e28df42eb';
const copie = x => JSON.parse(JSON.stringify(x));
/* Les comptes que la personne a poses : l'app ajoute d'elle-meme les especes. */
const poses = e => e.comptes.filter(c => c.id !== 'especes');
const somme = e => e.comptes.flatMap(c => [...c.cash.map(x => x.montant), ...c.lignes.map(x => x.valeur)]).reduce((a, b) => a + b, 0);
const chaines = x => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(chaines) : []);

/* --- ce qu'il contient ----------------------------------------------------- */

test('l espace vierge est celui que l app de cet arbre poserait, aux ecarts voulus pres', () => {
  const { vierge } = graineDeLArbre();
  const N = nouveauNoyau();
  N.Store.state = vierge;
  N.Store.migrate();
  const app = copie(N.Store.state);
  const ici = JSON.parse(texteEtatVierge());
  /* Les ecarts voulus, chacun controle plus bas. */
  for (const e of [app, ici]) {
    for (const k of ['strategy', 'accountTypes']) { assert.ok(e[k] !== undefined, k); e[k] = null; }
    e.budget.categories = null;
    for (const k of ['projScenario', 'savedAt', 'creePar', 'aVerifier']) delete e.meta[k];
  }
  assert.deepEqual(Object.keys(ici).sort(), Object.keys(app).sort());
  for (const k of Object.keys(app)) assert.ok(jsonCanonique(ici[k]) === jsonCanonique(app[k]), `« ${k} » differe de l espace vierge de l app`);
});

test('ses ecarts voulus : la strategie publiee, les types, le scenario et les categories', () => {
  const { strategie } = graineDeLArbre();
  const ici = JSON.parse(texteEtatVierge());
  assert.ok(jsonCanonique(Object.keys(ici.strategy).sort()) === jsonCanonique(Object.keys(strategie).sort()), 'memes rubriques de strategie');
  for (const m of ici.strategy.models) assert.deepEqual(Object.keys(m).sort(), ['lines', 'name', 'note']);
  assert.equal(ici.meta.projScenario, 'dynamique');
  assert.deepEqual(ici.accountTypes.map(t => t.id).slice(0, 6), ['banque', 'cto', 'crypto', 'levier', 'pe', 'crowdfunding']);
  assert.ok(ici.budget.categories.includes('Courses') && !ici.budget.categories.includes('Groceries'));
  const en = JSON.parse(texteEtatVierge({ langue: 'en' }));
  assert.ok(en.budget.categories.includes('Groceries') && !en.budget.categories.includes('Courses'));
  assert.ok(createHash('sha256').update(jsonCanonique(ici.strategy)).digest('hex') === STRATEGIE_PUBLIEE, 'la strategie n est pas celle de la demo publiee');
  /* Aucun texte d'une strategie propre a cet arbre dans ce qui se deploie.
     Un libelle du code commun (« Compte courant ») n'en est pas un. */
  const publies = new Set(chaines(ici.strategy));
  const commun = fs.readdirSync(path.join(RACINE, 'assets')).filter(f => /^store-.*\.js$/.test(f))
    .map(f => fs.readFileSync(path.join(RACINE, 'assets', f), 'utf8')).join('\n');
  const propres = chaines(strategie).filter(x => x.length >= 12 && !publies.has(x) && !commun.includes(x));
  const deploye = [...fs.readdirSync(path.join(RACINE, 'mcp/src'), { recursive: true })].filter(f => f.endsWith('.js'))
    .map(f => fs.readFileSync(path.join(RACINE, 'mcp/src', f), 'utf8')).join('\n');
  assert.equal(propres.filter(x => deploye.includes(x)).length, 0, 'un texte de la strategie de cet arbre est dans le connecteur');
});

test('il est vide, a jour de format, et marque', () => {
  const instant = Date.parse('2026-12-31T23:30:00Z');
  const e = JSON.parse(texteEtatVierge({ instant }));
  assert.equal(e.meta.creePar, CREE_PAR_CONNECTEUR);
  assert.equal(CREE_PAR_CONNECTEUR, MARQUEUR_VIERGE, 'le marqueur que lit l app');
  assert.equal(e.meta.savedAt, new Date(instant).toISOString());
  assert.equal(e.monthly[0].date, '2027-01-01', 'l annee de Paris');
  assert.deepEqual([poses(e), somme(e)], [[], 0]);
  for (const k of ['etabs', 'accounts', 'positions', 'sales', 'purchases']) assert.deepEqual(e[k], [], k);
  for (const k of ['income', 'fixedCharges', 'contributors', 'apports', 'supplements', 'toReview']) assert.deepEqual(e.budget[k], [], k);
  assert.ok([...e.monthly, ...e.budget.expenses].every(m => Object.keys(m.v).length === 0));
  assert.equal(e.seedVersion, undefined);
  assert.equal(noyauPour(e).patrimoine().net, 0);
  const o = observation(JSON.parse(texteEtatVierge()));
  assert.equal(o.schemaEtat, o.schemaConnecteur);
  assert.equal(o.migrationNeutre, true, 'l app n a rien a y changer en le chargeant');
});

/* --- quand il se cree -------------------------------------------------------- */

const comptes = i => ({
  users: i.lire('SELECT id, email FROM users ORDER BY id'), portefeuilles: i.lire('SELECT owner_id, revision FROM portfolios ORDER BY owner_id'),
  inscrits: i.lire('SELECT id FROM mcp_comptes ORDER BY id').map(x => x.id),
});
const etatDe = (i, qui) => JSON.parse(i.d1.ligne(qui.id).body);

test('une IA branchee avant l app : l espace se cree, et l IA peut le remplir', async () => {
  const i = instance({ comptes: [[B, REV_B]] });
  const c = await i.jusquauConsentement(A);
  assert.equal(c.r.status, 200);
  assert.match(c.html, /Ton espace Longward vient d’être créé, vide/);
  const { body, revision } = i.d1.ligne(A.id);
  assert.match(revision, /^r1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(JSON.parse(body).meta.creePar, CREE_PAR_CONNECTEUR);
  assert.deepEqual(comptes(i).users, [{ id: A.id, email: A.email }, { id: B.id, email: B.email }]);
  assert.deepEqual(comptes(i).inscrits, [A.id]);
  /* La deuxieme IA trouve le meme espace, et ne le refait pas. */
  const jeton = (await i.connecter(A, { client: CHATGPT })).access_token;
  assert.equal(i.d1.ligne(A.id).revision, revision);
  assert.doesNotMatch((await i.jusquauConsentement(A)).html, /vient d’être créé/);
  const vide = await i.outil(jeton, 'get_wealth');
  assert.equal(vide.erreur, undefined, vide.erreur);
  assert.equal(vide.avertissement_demonstration, undefined);
  const r = await i.outil(jeton, 'prepare_create_account', { type: 'courant', libelle: 'Compte fictif', nouvel_etablissement: 'Banque fictive',
    cash: [{ montant: 1234, affectation: 'courant' }], apply_now: true, idempotency_key: 'premier-compte' });
  assert.equal(r.application, 'applique', JSON.stringify(r));
  assert.ok(!JSON.stringify(r).includes('creePar'), 'le marqueur ne s affiche pas');
  const apres = etatDe(i, A);
  assert.deepEqual([poses(apres).length, somme(apres)], [1, 1234]);
  assert.equal('creePar' in apres.meta, false, 'une ecriture retire le marqueur');
  /* Remettre le vide est une decision : le marqueur ne revient pas. */
  const { sauvegardes } = await i.outil(jeton, 'list_backups');
  const retour = await i.outil(jeton, 'prepare_restore_backup', { backup_id: sauvegardes[0].backup_id, apply_now: true, idempotency_key: 'retour-au-vide' });
  assert.equal(retour.application, 'applique', JSON.stringify(retour));
  assert.ok(!JSON.stringify(retour).includes('creePar'));
  assert.deepEqual(poses(etatDe(i, A)), []);
  assert.equal('creePar' in etatDe(i, A).meta, false);
});

/* Ce que le tuto promet : des documents envoyes a l'IA, tout l'espace rempli.
   Les comptes d'abord, puis ce qui se rattache a leurs identifiants. */
test('tout l espace se remplit en deux changements', async () => {
  const i = instance({ comptes: [] });
  const jeton = (await i.connecter(A)).access_token;
  const lot = async (cle, operations) => {
    const r = await i.outil(jeton, 'prepare_batch', { operations: operations.map(([operation, args]) => ({ operation, arguments: args })), apply_now: true, idempotency_key: cle });
    assert.equal(r.application, 'applique', JSON.stringify(r).slice(0, 600));
  };
  await lot('remplir-comptes', [
    ['create_account', { type: 'courant', libelle: 'Compte fictif', nouvel_etablissement: 'Banque fictive', cash: [{ montant: 1500, affectation: 'courant' }] }],
    ['create_account', { type: 'livret', libelle: 'Livret fictif', nouvel_etablissement: 'banque fictive ', cash: [{ montant: 8000, affectation: 'precaution' }] }],
    ['create_account', { type: 'cto', libelle: 'Titres fictifs', nouvel_etablissement: 'Courtier fictif', cash: [{ montant: 500, affectation: 'investir' }] }],
    ['add_income', { libelle: 'Salaire fictif', montant: 2400 }],
    ['add_fixed_charge', { libelle: 'Loyer fictif', montant: 700 }],
    ['set_month_expenses', { mois: '2026-01', montants: { Courses: 310 } }],
  ]);
  const { objets: { comptes: listes, etablissements } } = await i.outil(jeton, 'list_editable_objects');
  const compte = libelle => listes.find(c => JSON.stringify(c).includes(libelle)).id;
  assert.deepEqual(etablissements.map(e => e.nom), ['Banque fictive', 'Courtier fictif'], 'une banque pour deux comptes');
  const etab = etablissements[0].id;
  await lot('remplir-lignes', [
    ['add_position', { nom: 'Fonds fictif', compte_id: compte('Titres fictifs'), saisie_manuelle: true, valeur: 3000, investi: 2500 }],
    ['add_credit', { etablissement_id: etab, libelle: 'Prêt fictif', restant_du: 4000, mensualite: 200 }],
  ]);
  const w = await i.outil(jeton, 'get_wealth');
  const montants = JSON.stringify(w);
  for (const m of [13000, 4000, 9000]) assert.ok(montants.includes(String(m)), `${m} dans ${montants.slice(0, 700)}`);
  const e = etatDe(i, A);
  assert.deepEqual([poses(e).length, e.etabs.length, e.positions.length, e.budget.income.length, e.budget.fixedCharges.length], [3, 2, 1, 1, 1]);
});

test('un etablissement neuf se partage entre les comptes qu il accepte, dans l ordre qu on veut', async () => {
  const i = instance({ comptes: [] });
  const jeton = (await i.connecter(A)).access_token;
  const compte = (type, reste) => ({ operation: 'create_account', arguments: { type, libelle: type + ' fictif', nouvel_etablissement: 'Maison fictive', ...reste } });
  const cash = { cash: [{ montant: 10, affectation: 'courant' }] };
  const bien = { ligne_initiale: { valeur: 900 } };
  const r = await i.outil(jeton, 'prepare_batch', { apply_now: true, idempotency_key: 'meme-nom', operations: [
    compte('courant', cash), compte('scpi', bien), compte('livret', cash), compte('immo', bien), compte('immo', bien)] });
  assert.equal(r.application, 'applique', JSON.stringify(r).slice(0, 600));
  const de = type => poses(etatDe(i, A)).filter(c => c.type === type).map(c => c.etabId);
  assert.deepEqual(de('courant'), de('livret'), 'la meme banque');
  assert.equal(new Set([...de('courant'), ...de('scpi'), ...de('immo')]).size, 4, 'la societe de gestion et chaque bien a part');
  assert.equal(etatDe(i, A).etabs.length, 4);
});

test('en anglais, la page et les categories le sont', async () => {
  const i = instance({ comptes: [] });
  const poster = i.poster;
  i.poster = (chemin, champs, bocal, entetes = {}) => poster(chemin, champs, bocal, { ...entetes, 'Accept-Language': 'en' });
  const c = await i.jusquauConsentement(A);
  assert.match(c.html, /Your Longward space has just been created, empty/);
  assert.ok(etatDe(i, A).budget.categories.includes('Groceries'));
});

test('un compte ouvert dans l app sans patrimoine le recoit aussi', async () => {
  const i = instance({ comptes: [[A, null]] });
  assert.equal((await i.jusquauConsentement(A)).r.status, 200);
  assert.equal(etatDe(i, A).meta.creePar, CREE_PAR_CONNECTEUR);
});

/* --- quand il ne se cree pas --------------------------------------------------- */

test('un patrimoine en place ne change pas', async () => {
  const i = instance();
  const avant = i.d1.ligne(A.id);
  const c = await i.jusquauConsentement(A);
  assert.equal(c.r.status, 200);
  assert.doesNotMatch(c.html, /vient d’être créé/);
  assert.deepEqual(i.d1.ligne(A.id), avant);
  assert.equal(i.d1.ecritures().some(o => /INTO (users|portfolios)/.test(o.sql)), false);
});

test('ni code faux, ni page du connecteur, ne cree rien', async () => {
  const i = instance({ comptes: [] });
  const faux = await i.jusquauConsentement({ ...A, code: '999999' });
  assert.equal(faux.r.status, 401);
  const bocal = new Bocal();
  const p = await i.page('/connexion?retour=/autorisations', bocal);
  const { r, html } = await i.identifier(p.html, A, bocal);
  assert.equal(r.status, 403);
  assert.match(html, /Ouvre d’abord Longward/);
  assert.deepEqual(comptes(i), { users: [], portefeuilles: [], inscrits: [] });
});

test('une adresse ou un identifiant deja pris : rien n est reaffecte', async () => {
  for (const pris of [{ id: B.id, email: A.email }, { id: A.id, email: 'ancienne@exemple.test' }]) {
    const i = instance({ comptes: [[pris, null]] });
    const c = await i.jusquauConsentement(A);
    assert.equal(c.r.status, 403);
    assert.match(c.html, /Ouvre d’abord Longward/);
    assert.deepEqual(comptes(i), { users: [pris], portefeuilles: [], inscrits: [] });
  }
});

test('une adresse changee depuis la derniere ouverture de l app : elle passe d abord par l app', async () => {
  for (const chemin of ['ia', 'pages']) {
    const i = instance();
    i.sql("UPDATE users SET email = 'ancienne@exemple.test' WHERE id = ?", A.id);
    const avant = i.d1.ligne(A.id);
    const bocal = new Bocal();
    const c = chemin === 'ia' ? await i.jusquauConsentement(A)
      : await i.identifier((await i.page('/connexion?retour=/autorisations', bocal)).html, A, bocal);
    assert.equal(c.r.status, 403, chemin);
    assert.match(c.html, /Ouvre d’abord Longward/);
    assert.ok(!c.html.includes('ancienne@'));
    assert.deepEqual(i.d1.ligne(A.id), avant);
    assert.deepEqual(comptes(i).inscrits, []);
  }
  /* Elle change pendant l'inscription, juste avant, puis juste apres. */
  for (const quand of ['avant', 'apres']) {
    const i = instance();
    const changer = () => i.sql("UPDATE users SET email = 'autre@exemple.test' WHERE id = ?", A.id);
    const preparer = i.d1.prepare;
    i.d1.prepare = sql => {
      const p = preparer(sql);
      if (!/INTO mcp_comptes/.test(sql)) return p;
      return { ...p, bind: (...x) => { const s = p.bind(...x); return { ...s, async run() {
        if (quand === 'avant') changer();
        const r = await s.run();
        if (quand === 'apres') changer();
        return r;
      } }; } };
    };
    const c = await i.jusquauConsentement(A);
    assert.equal(c.r.status, 403, quand);
    assert.ok(!c.html.includes('autre@'), quand);
    assert.deepEqual(comptes(i).inscrits, quand === 'avant' ? [] : [A.id]);
  }
});

test('un espace vide expres ne se recree pas dans le dos de la personne', async () => {
  const i = instance();
  i.sql("UPDATE portfolios SET body = '', revision = '' WHERE owner_id = ?", A.id);
  const c = await i.jusquauConsentement(A);
  assert.equal(c.r.status, 403);
  assert.match(c.html, /Ton espace Longward est vide/);
  assert.ok(c.html.includes(`href="${URL_APP}"`));
  assert.deepEqual(i.d1.ligne(A.id), { body: '', revision: '' });
  assert.deepEqual(comptes(i).inscrits, []);
});

test('une coupure ou une purge en attente l emportent ; la purge finie, c est un compte neuf', async () => {
  for (const [colonne, texte] of [['coupe_le', /a été coupé/], ['a_purger_le', /en cours d’effacement/]]) {
    for (const present of [true, false]) {
      const i = instance({ comptes: present ? [[A, null]] : [] });
      i.sql(`INSERT INTO mcp_comptes (id, generation, inscrit_le, ${colonne}) VALUES (?, ?, 1, 1)`, A.id, '0'.repeat(32));
      const avant = comptes(i);
      const c = await i.jusquauConsentement(A);
      assert.equal(c.r.status, 403, colonne);
      assert.match(c.html, texte, `${colonne} ${present}`);
      assert.deepEqual(comptes(i), avant, colonne);
    }
  }
  /* Le compte supprime dans l'app, encore connu de Supabase. */
  const i = instance({ comptes: [[A, REV_A]] });
  await i.connecter(A);
  const [{ generation }] = i.lire('SELECT generation FROM mcp_comptes');
  i.sql('DELETE FROM users WHERE id = ?', A.id);
  assert.equal((await i.jusquauConsentement(A)).r.status, 403);
  assert.deepEqual(comptes(i).portefeuilles, []);
  i.sql('DELETE FROM mcp_comptes');
  assert.equal((await i.jusquauConsentement(A)).r.status, 200);
  assert.deepEqual([poses(etatDe(i, A)), somme(etatDe(i, A))], [[], 0], 'rien de l ancien patrimoine');
  assert.notEqual(i.lire('SELECT generation FROM mcp_comptes')[0].generation, generation);
});

/* --- les pannes et les rencontres --------------------------------------------- */

test('une panne n en laisse pas la moitie ; une reponse perdue se retrouve', async () => {
  for (const motif of [/INSERT INTO users/, /INSERT INTO portfolios/, /AS vide/]) {
    const i = instance({ comptes: [] });
    i.d1.panne(motif);
    assert.equal((await i.jusquauConsentement(A)).r.status, 503, String(motif));
    assert.deepEqual(comptes(i), { users: [], portefeuilles: [], inscrits: [] }, String(motif));
    assert.equal((await i.jusquauConsentement(A)).r.status, 200, 'puis ca marche');
  }
  /* La relecture, derniere instruction du lot : tout le lot est defait. */
  const fin = instance({ comptes: [] });
  const lot = fin.d1.batch;
  fin.d1.batch = liste => { if (liste.some(s => /INTO portfolios/.test(s.sql))) fin.d1.panne(/AS vide/); return lot(liste); };
  assert.equal((await fin.jusquauConsentement(A)).r.status, 503);
  assert.deepEqual(comptes(fin), { users: [], portefeuilles: [], inscrits: [] });
  fin.d1.batch = lot;
  assert.equal((await fin.jusquauConsentement(A)).r.status, 200);
  const i = instance({ comptes: [] });
  i.d1.perdreReponse(/INSERT INTO portfolios/);
  assert.equal((await i.jusquauConsentement(A)).r.status, 503);
  const { revision } = i.d1.ligne(A.id);
  assert.equal((await i.jusquauConsentement(A)).r.status, 200);
  assert.equal(i.d1.ligne(A.id).revision, revision, 'le meme espace');
});

test('deux IA a la fois, ou l app qui s ouvre au meme moment : un seul espace', async () => {
  const deux = instance({ comptes: [] });
  deux.d1.retard(/INSERT INTO users/, 20);
  const r = await Promise.all([CLAUDE, CHATGPT].map(client => deux.jusquauConsentement(A, { client })));
  assert.deepEqual(r.map(x => x.r.status), [200, 200]);
  assert.equal(r.filter(x => /vient d’être créé/.test(x.html)).length, 1);
  assert.equal(comptes(deux).portefeuilles.length, 1);
  /* Une coupure posee entre la lecture et la creation. */
  const coupe = instance({ comptes: [] });
  const lot = coupe.d1.batch;
  coupe.d1.batch = liste => {
    if (liste.some(s => /INTO portfolios/.test(s.sql))) coupe.sql('INSERT INTO mcp_comptes (id, generation, inscrit_le, coupe_le) VALUES (?, ?, 1, 1)', A.id, '0'.repeat(32));
    return lot(liste);
  };
  assert.match((await coupe.jusquauConsentement(A)).html, /a été coupé/);
  assert.deepEqual([comptes(coupe).users, comptes(coupe).portefeuilles], [[], []]);
  /* L'app enregistre une saisie entre la lecture et la creation. */
  const app = instance({ comptes: [[A, null]] });
  app.d1.retard(/INSERT INTO users/, 60);
  const c = app.jusquauConsentement(A);
  for (let n = 0; n < 200 && !app.d1.journal.some(o => /AS vide/.test(o.sql)); n++) await new Promise(f => setTimeout(f, 1));
  app.sql('INSERT INTO portfolios (owner_id, body, revision, updated_at) VALUES (?, ?, ?, 1)', A.id, JSON.stringify(etatStocke), REV_A);
  const fin = await c;
  assert.equal(fin.r.status, 200);
  assert.doesNotMatch(fin.html, /vient d’être créé/);
  assert.equal(app.d1.ligne(A.id).revision, REV_A);
  assert.equal(supabase.appels.filter(a => a.chemin === '/auth/v1/otp').every(a => a.corps.create_user === false), true);
});
