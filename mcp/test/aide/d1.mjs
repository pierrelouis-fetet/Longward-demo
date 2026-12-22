/* Un faux D1 sur le SQLite de Node (node:sqlite), avec les tables des
   comptes de l'app publique (schema.sql de l'arbre public) et celles du
   connecteur (schema-beta.sql, tel qu'il s'applique) : memes contraintes,
   memes cascades et declencheurs, cles etrangeres actives comme dans D1.

   L'interface est celle dont se sert le connecteur : prepare, bind, first,
   run, all, batch (un lot est une transaction : tout ou rien). Chaque
   instruction est journalisee ; `panne` fait echouer la prochaine
   instruction qui correspond, AVANT de l'executer ; `perdreReponse` laisse
   le prochain lot qui correspond se valider, puis perd sa reponse ; `retard`
   retarde une instruction (appels entrelaces). */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export const SCHEMA_COMPTES = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS portfolios (
  owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  body TEXT NOT NULL, revision TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS portfolio_backups (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at INTEGER NOT NULL, schema_version INTEGER NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth_throttle (
  bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
`;

const SCHEMA_CONNECTEUR = readFileSync(new URL('../../schema-beta.sql', import.meta.url), 'utf8');

const pause = ms => new Promise(r => setTimeout(r, ms));
const lecture = sql => /^\s*SELECT\b/i.test(sql);

export function fauxD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;' + SCHEMA_COMPTES + SCHEMA_CONNECTEUR);
  const journal = [];
  const pannes = [];
  const pertes = [];
  const retards = [];

  /* Une instruction, sans transaction. */
  function executer(sql, params) {
    const i = pannes.findIndex(p => p.test(sql));
    if (i >= 0) { pannes.splice(i, 1); throw new Error('D1_ERROR: panne simulee'); }
    journal.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    const st = db.prepare(sql);
    const results = st.all(...params).map(r => ({ ...r }));
    const changes = lecture(sql) ? 0 : db.prepare('SELECT changes() AS c').get().c;
    return { success: true, results, meta: { changes } };
  }
  async function attendre(sql) {
    const r = retards.find(x => x.test.test(sql));
    if (r) await pause(r.ms);
  }

  function instruction(sql, params = []) {
    return {
      sql, params,
      bind: (...p) => instruction(sql, p),
      async first(colonne) {
        await attendre(sql);
        const r = executer(sql, params).results[0] ?? null;
        return r && colonne ? r[colonne] ?? null : r;
      },
      async run() { await attendre(sql); return executer(sql, params); },
      async all() { await attendre(sql); return executer(sql, params); },
    };
  }

  return {
    db, journal,
    ecritures: () => journal.filter(o => !lecture(o.sql)),
    panne(motif) { pannes.push(motif); },
    perdreReponse(motif) { pertes.push(motif); },
    retard(motif, ms) { retards.push({ test: motif, ms }); },
    prepare: sql => instruction(sql),
    async batch(liste) {
      for (const s of liste) await attendre(s.sql);
      let sorties;
      db.exec('BEGIN');
      try {
        sorties = liste.map(s => executer(s.sql, s.params));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      const i = pertes.findIndex(p => liste.some(s => p.test(s.sql)));
      if (i >= 0) { pertes.splice(i, 1); throw new Error('D1_ERROR: reponse perdue apres validation'); }
      return sorties;
    },
    /* Aide des tests : poser un compte, et son etat. */
    compte(id, email, corps = null, revision = 'r1-' + '0'.repeat(8) + '-0000-4000-8000-' + '0'.repeat(12)) {
      db.prepare('INSERT INTO users (id, email, created_at, updated_at) VALUES (?, ?, unixepoch(), unixepoch())').run(id, email);
      if (corps !== null) db.prepare('INSERT INTO portfolios (owner_id, body, revision, updated_at) VALUES (?, ?, ?, unixepoch())').run(id, corps, revision);
    },
    ligne: id => {
      const r = db.prepare('SELECT body, revision FROM portfolios WHERE owner_id = ?').get(id);
      return r ? { ...r } : null;
    },
  };
}
