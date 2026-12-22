/* Le mode comptes (UTILISATEURS = "comptes") : une instance hebergee pour
   plusieurs personnes, sur les comptes de l'app publique (identite
   Supabase, etat dans D1).

   CHAQUE COMPTE EST UNE LIGNE `users` DE L'APP, et l'identifiant de cette
   ligne est la seule identite du connecteur : proprietaire de l'etat dans
   D1 (`portfolios.owner_id`), utilisateur des autorisations OAuth, prefixe
   de toutes ses cles KV (`u:<id>:<generation>:`). L'adresse n'en est jamais
   une : elle peut changer, et ne sert qu'a la connexion.

   LES LIAISONS BRUTES NE SORTENT PAS D'ICI. `ouvrirComptes` ferme sur KV et
   D1 et ne rend que des fonctions ; un environnement de travail ne s'obtient
   que pour un identifiant valide, sous l'une de trois formes :
   - lecture : l'etat en lecture, le garde KV `apercu` ;
   - ecriture : en plus l'ecriture de l'etat, le garde `application` et les
     reservations du jour ;
   - page : l'etat en lecture, le garde `application` (reparer un journal,
     suspendre les ecritures), sans l'ecriture de l'etat.

   L'ACCES SE DECIDE EN UNE REQUETE D1, a chaque appel : une ligne `users`,
   une ligne `mcp_comptes` (posee par le connecteur a la premiere
   connexion), aucune coupure, aucune purge en attente, et la GENERATION que
   porte la session ou le jeton. Cet alea nait a l'inscription : un compte
   reinscrit apres sa purge en a un autre, et rien de ce qui a ete accorde
   ou enregistre avant ne lui revient, meme une cle KV reapparue.

   LA PURGE NE DEMANDE RIEN A L'APP. Supprimer un compte y marque sa ligne
   `mcp_comptes` par un declencheur SQL (schema-beta.sql) ; le passage
   planifie (`purger`) efface alors ses cles KV et ses autorisations. La
   ligne est la trace durable du travail a faire : un compte rouvert sous le
   meme identifiant attend la fin de sa purge. Elle n'est close qu'apres
   deux passages vides espaces : une liste KV peut taire un moment une cle
   ecrite juste avant la suppression. */

import { gardeEtat, ErreurGarde } from './gardes.js';
import { ErreurEtat } from './etat.js';
import { ErreurOperation } from './ecriture/erreurs.js';
import { aujourdhuiParis } from './fuseau.js';
import { journaliser } from './journal.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const compteValide = id => typeof id === 'string' && UUID.test(id);
export const generationValide = g => typeof g === 'string' && /^[0-9a-f]{32}$/.test(g);

/* La cle d'etat logique du mode : elle ne nomme que les sauvegardes, l'etat
   lui-meme est dans D1. */
export const CLE_ETAT_COMPTE = 'state:compte';
/* Tout ce qu'un compte a dans KV (la purge), et ce que voit sa generation. */
export const prefixeCompte = id => `u:${id}:`;
export const prefixeGeneration = (id, generation) => `${prefixeCompte(id)}${generation}:`;

/* --- les requetes ------------------------------------------------------ */

/* La version de schema d'un corps, et les trois requetes de l'etat : le
   texte de `SQL_ETAT` dans `_worker.js` (un test compare les deux), auquel
   l'ecriture ajoute la condition d'acces. Le connecteur ecrit donc sous le
   meme protocole que l'app : une revision remplacee entre-temps ne se
   remplace pas, et la copie d'avant une migration se pose dans le meme lot. */
const SCHEMA_VERSION_SQL = "IFNULL(json_extract(CASE WHEN json_valid(body) THEN body ELSE '{}' END, '$.schemaVersion'), 0)";
export const SQL_ETAT_APP = {
  lire: `SELECT body, revision FROM portfolios WHERE owner_id = ?`,
  ecrireSurBase: `UPDATE portfolios SET body = ?, revision = ?, updated_at = unixepoch()
    WHERE owner_id = ? AND revision = ? AND body != ''`,
  sauverSurBase: `INSERT INTO portfolio_backups (owner_id, created_at, schema_version, body)
    SELECT owner_id, unixepoch(), ${SCHEMA_VERSION_SQL}, body FROM portfolios
     WHERE owner_id = ? AND revision = ? AND body != '' AND ${SCHEMA_VERSION_SQL} != ?`,
};

/* Le compte peut se servir du connecteur. `p`, `g` : les parametres qui
   portent son identifiant et sa generation. */
const actif = (p, g) => `EXISTS (SELECT 1 FROM users u JOIN mcp_comptes m ON m.id = u.id
    WHERE u.id = ${p} AND m.generation = ${g} AND m.coupe_le IS NULL AND m.a_purger_le IS NULL)`;

/* Une coupure ou une purge en attente : rien ne se cree pour ce compte. */
const BLOQUE = `EXISTS (SELECT 1 FROM mcp_comptes WHERE id = ?1 AND (coupe_le IS NOT NULL OR a_purger_le IS NOT NULL))`;

const SQL = {
  /* L'espace d'une identite verifiee (?1 l'identifiant, ?2 l'adresse) :
     `vide` (qui ne lit que ?1) est nul sans patrimoine, vrai si l'app l'a efface. */
  espace: `SELECT (SELECT body = '' FROM portfolios WHERE owner_id = ?1) AS vide, ${BLOQUE} AS bloque`,
  /* Le compte puis son patrimoine, dans un meme lot. Rien n'est reaffecte ni
     remplace : un identifiant ou une adresse deja connus n'inserent pas de
     compte, et le patrimoine exige la ligne de ce couple exact. */
  creerCompte: `INSERT INTO users (id, email, created_at, updated_at)
    SELECT ?1, ?2, unixepoch(), unixepoch()
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = ?1 OR email = ?2) AND NOT ${BLOQUE}`,
  creerPatrimoine: `INSERT INTO portfolios (owner_id, body, revision, updated_at)
    SELECT ?1, ?3, ?4, unixepoch()
     WHERE NOT EXISTS (SELECT 1 FROM portfolios WHERE owner_id = ?1)
       AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND email = ?2) AND NOT ${BLOQUE}`,
  acces: `SELECT u.id AS compte, u.email AS email, m.generation AS generation, m.coupe_le AS coupe, m.a_purger_le AS a_purger
    FROM (SELECT ?1 AS id) q LEFT JOIN users u ON u.id = q.id LEFT JOIN mcp_comptes m ON m.id = q.id`,
  actif: `SELECT ${actif('?1', '?2')} AS actif`,
  inscrire: `INSERT INTO mcp_comptes (id, generation, inscrit_le)
    SELECT id, lower(hex(randomblob(16))), unixepoch() FROM users WHERE id = ?1 AND lower(trim(email)) = ?2
    ON CONFLICT(id) DO NOTHING`,
  lire: `${SQL_ETAT_APP.lire} AND ${actif('?', '?')}`,
  ecrireSurBase: `${SQL_ETAT_APP.ecrireSurBase} AND ${actif('?', '?')}`,
  sauverSurBase: `${SQL_ETAT_APP.sauverSurBase} AND ${actif('?', '?')}`,
  /* Une reservation par changement, decidee et posee par une seule
     instruction : deux demandes simultanees ne prennent pas la meme derniere
     place, et un refus n'ecrit rien. Rejouer la meme reservation est sans
     effet. Les totaux comptent toutes les generations : une purge ne rend
     pas de places. */
  reserver: `INSERT INTO mcp_reservations (owner_id, generation, id, demande, jour, jour_utc)
    SELECT ?2, ?7, ?1, ?8, ?3, ?4
     WHERE (SELECT COUNT(*) FROM mcp_reservations WHERE owner_id = ?2 AND jour = ?3) < ?5
       AND (SELECT COUNT(*) FROM mcp_reservations WHERE jour_utc = ?4) < ?6
       AND ${actif('?2', '?7')}
    ON CONFLICT(owner_id, generation, id) DO NOTHING`,
  /* Une place paie un seul changement, le premier confirme, et celui de sa
     demande : perimee entre-temps, elle a pu etre reprise par une autre. */
  confirmer: `UPDATE mcp_reservations SET changement = ?4
    WHERE owner_id = ?2 AND generation = ?3 AND id = ?1 AND demande = ?5 AND changement IS NULL AND ${actif('?2', '?3')}`,
  reservations: `SELECT
     (SELECT demande FROM mcp_reservations WHERE owner_id = ?2 AND generation = ?5 AND id = ?1) AS demande,
     (SELECT changement FROM mcp_reservations WHERE owner_id = ?2 AND generation = ?5 AND id = ?1) AS changement,
     (SELECT COUNT(*) FROM mcp_reservations WHERE owner_id = ?2 AND jour = ?3) AS compte,
     (SELECT COUNT(*) FROM mcp_reservations WHERE jour_utc = ?4) AS tous,
     ${actif('?2', '?5')} AS actif`,
  oublierReservations: `DELETE FROM mcp_reservations WHERE jour_utc < date('now', '-2 days')`,
  /* Le compteur de `compteur()`, dans le worker de l'app publique : memes
     seaux, meme table. L'app et le connecteur freinent ensemble. */
  freiner: `INSERT INTO auth_throttle (bucket, count, reset_at)
     VALUES (?1, 1, unixepoch() + ?2)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN auth_throttle.reset_at <= unixepoch() THEN 1 ELSE auth_throttle.count + 1 END,
       reset_at = CASE WHEN auth_throttle.reset_at <= unixepoch() THEN unixepoch() + ?2 ELSE auth_throttle.reset_at END
     RETURNING count`,
  /* Le filet des declencheurs : une ligne sans compte est a purger aussi. */
  marquerOrphelins: `UPDATE mcp_comptes SET a_purger_le = unixepoch()
    WHERE a_purger_le IS NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = mcp_comptes.id)`,
  aPurger: `SELECT id, generation, purge_passages AS passages, a_purger_le AS depuis, purge_vide_le AS vide, unixepoch() AS maintenant FROM mcp_comptes
    WHERE a_purger_le IS NOT NULL AND purgee_le IS NULL
    ORDER BY IFNULL(purge_passage_le, 0), a_purger_le LIMIT ?1`,
  /* Un passage se prend avant de rien effacer : son numero suit celui qui a
     ete lu, sinon un autre passage est deja la. Le constat precedent
     s'efface en meme temps : interrompu, ce passage ne laisse rien croire. */
  prendrePassage: `UPDATE mcp_comptes SET purge_passages = purge_passages + 1, purge_passage_le = unixepoch(), purge_vide_le = NULL
    WHERE id = ?1 AND generation = ?2 AND purge_passages = ?3 AND a_purger_le IS NOT NULL AND purgee_le IS NULL`,
  /* Et il ne conclut que s'il est encore le dernier. ?4 : le premier constat
     vide, a garder ; ?5 : rien trouve ; ?6 : clore. */
  conclurePassage: `UPDATE mcp_comptes SET purge_vide_le = CASE WHEN ?5 THEN IFNULL(?4, unixepoch()) END,
      purgee_le = CASE WHEN ?6 THEN unixepoch() END
    WHERE id = ?1 AND generation = ?2 AND purge_passages = ?3 + 1 AND a_purger_le IS NOT NULL AND purgee_le IS NULL`,
  /* Une coupure survit a la purge : sa ligne reste tant que l'hebergeur ne
     l'a pas levee. */
  oublierPurges: `DELETE FROM mcp_comptes WHERE purgee_le IS NOT NULL AND coupe_le IS NULL`,
};

/* --- l'espace KV d'un compte ------------------------------------------- */

/* Les cles d'un compte, sous le prefixe de sa generation. L'appelant ne voit que des cles
   logiques, a l'aller comme au retour ; le garde (gardes.js) se pose
   par-dessus et decide sur elles. */
export function kvCompte(kv, id, generation) {
  if (!compteValide(id) || !generationValide(generation)) throw new ErreurGarde('kv_compte_id');
  const p = prefixeGeneration(id, generation);
  const physique = cle => {
    if (typeof cle !== 'string' || !cle) throw new ErreurGarde('kv_compte_cle');
    return p + cle;
  };
  return {
    get: async (cle, ...r) => kv.get(physique(cle), ...r),
    getWithMetadata: async (cle, ...r) => kv.getWithMetadata(physique(cle), ...r),
    put: async (cle, ...r) => kv.put(physique(cle), ...r),
    delete: async cle => kv.delete(physique(cle)),
    async list(opts = {}) {
      const l = await kv.list({ ...opts, prefix: physique(opts.prefix) });
      return { ...l, keys: l.keys.map(k => {
        if (!k.name.startsWith(p)) throw new ErreurGarde('kv_compte_liste');
        return { ...k, name: k.name.slice(p.length) };
      }) };
    },
  };
}

/* --- l'etat d'un compte -------------------------------------------------- */

const versionDeSchema = etat => Number(etat?.schemaVersion ?? 0) || 0;
export const MESSAGE_ACCES = 'Ce compte n’a plus accès au connecteur.';

/* L'acces se relit avec l'etat, dans le meme lot : un appel admis avant une
   coupure, une suppression ou une reattribution de l'identifiant ne lit plus
   rien apres. */
function etatEnLecture(db, id, generation) {
  return {
    async lire() {
      const r = await db.batch([
        db.prepare(SQL.lire).bind(id, id, generation),
        db.prepare(SQL.actif).bind(id, generation),
      ]);
      const lignes = r?.[0]?.results;
      const acces = r?.[1]?.results?.[0]?.actif;
      if (!Array.isArray(lignes) || (acces !== 0 && acces !== 1)) throw new Error('reponse D1 incoherente');
      if (!acces) throw new ErreurEtat('acces', MESSAGE_ACCES);
      const e = lignes[0];
      return e && e.body !== '' ? { texte: e.body, revision: e.revision } : null;
    },
  };
}

function etatEnEcriture(db, id, generation) {
  return {
    ...etatEnLecture(db, id, generation),
    /* Remplace la revision `base` par `texte`. Rend quand c'est ecrit ; leve
       ErreurEtat quand il est CERTAIN que rien ne l'est (la base a change,
       le compte n'a plus acces). Toute autre exception laisse l'issue
       inconnue : l'appelant relit la revision pour trancher. */
    async ecrire(texte, base, revision, etat) {
      const r = await db.batch([
        db.prepare(SQL.sauverSurBase).bind(id, base, versionDeSchema(etat), id, generation),
        db.prepare(SQL.ecrireSurBase).bind(texte, revision, id, base, id, generation),
        db.prepare(SQL.actif).bind(id, generation),
      ]);
      const changees = r?.[1]?.meta?.changes;
      const acces = r?.[2]?.results?.[0]?.actif;
      if (changees === 1) return;
      if (changees !== 0 || (acces !== 0 && acces !== 1)) throw new Error('reponse D1 incoherente');
      if (!acces) throw new ErreurEtat('acces', MESSAGE_ACCES);
      throw new ErreurEtat('conflit', 'Les données ont changé depuis leur lecture.');
    },
  };
}

/* --- les reservations du jour ---------------------------------------------- */

const TROP_DE_DEMANDES = () => new ErreurOperation('Le compteur du jour est momentanément indisponible : réessaie dans quelques secondes avec la même idempotency_key.', 'quota_temporaire');

function reservations(db, id, generation, { quotaCompte, quotaTous }) {
  /* Le jour d'un compte est celui de Paris, comme dans l'app ; le total
     protege les limites de Cloudflare, qui repartent a minuit UTC. */
  const jours = () => [aujourdhuiParis(Date.now()), new Date().toISOString().slice(0, 10)];
  const lireNombres = r => {
    const n = r?.results?.[0];
    if (!n || !['compte', 'tous', 'actif'].every(k => Number.isInteger(n[k]))) throw TROP_DE_DEMANDES();
    if (![n.demande, n.changement].every(x => x === null || typeof x === 'string')) throw TROP_DE_DEMANDES();
    return n;
  };
  /* Vrai si la place est deja prise par cette meme demande. */
  const tenue = (n, demande) => {
    if (n.demande === null) return false;
    if (n.demande !== demande) throw new ErreurOperation('Cette clé d’idempotence a déjà servi pour une autre demande. Utilise une nouvelle clé.', 'idempotence');
    return true;
  };
  const refuser = n => {
    if (!n.actif) throw new ErreurOperation(MESSAGE_ACCES, 'acces');
    if (n.compte >= quotaCompte) throw new ErreurOperation(`Limite de ${quotaCompte} aperçus par jour atteinte pour ce compte. Réessaie demain.`, 'quota');
    if (n.tous >= quotaTous) throw new ErreurOperation('Limite du jour atteinte pour l’ensemble de cette instance (elle est partagée entre ses comptes). Réessaie demain.', 'quota');
  };
  return {
    /* Avant le calcul : refuser tot, sans rien prendre. `cle` : la
       reservation que prendra l'appel, si elle est deja connue. Prise par
       un appel precedent dont la reponse s'est perdue, elle vaut encore,
       meme si les plafonds sont atteints depuis. Rend le changement qu'elle
       a deja paye, ou null. */
    async verifier(cle = '', demande = '') {
      const [jour, jourUtc] = jours();
      let r;
      try { r = await db.prepare(SQL.reservations).bind(cle, id, jour, jourUtc, generation).all(); }
      catch { throw TROP_DE_DEMANDES(); }
      const n = lireNombres(r);
      if (!n.actif || !tenue(n, demande)) refuser(n);
      return n.changement;
    },
    /* Prend la place `cle`. Une reponse perdue se rejoue une fois : la meme
       place, jamais une de plus. Rend le changement qu'elle a deja paye (un
       essai simultane a pu finir le premier), ou null. */
    async prendre(cle, demande = '') {
      const [jour, jourUtc] = jours();
      const lot = () => db.batch([
        db.prepare(SQL.reserver).bind(cle, id, jour, jourUtc, quotaCompte, quotaTous, generation, demande),
        db.prepare(SQL.reservations).bind(cle, id, jour, jourUtc, generation),
      ]);
      let r;
      try { r = await lot(); }
      catch { try { r = await lot(); } catch { throw TROP_DE_DEMANDES(); } }
      const n = lireNombres(r?.[1]);
      if (n.actif && tenue(n, demande)) return n.changement;
      refuser(n);
      throw TROP_DE_DEMANDES();
    },
    /* Attache a la place `cle`, si elle est encore celle de `demande`, le
       changement qui vient d'etre enregistre. Rend celui qu'elle a paye : de
       deux essais, le premier confirme. */
    async confirmer(cle, demande, changement) {
      const [jour, jourUtc] = jours();
      const lot = () => db.batch([
        db.prepare(SQL.confirmer).bind(cle, id, generation, changement, demande),
        db.prepare(SQL.reservations).bind(cle, id, jour, jourUtc, generation),
      ]);
      let r;
      try { r = await lot(); }
      catch { try { r = await lot(); } catch { throw TROP_DE_DEMANDES(); } }
      const n = lireNombres(r?.[1]);
      if (!n.actif) refuser(n);
      if (!tenue(n, demande) || n.changement === null) throw TROP_DE_DEMANDES();
      return n.changement;
    },
  };
}

/* --- le point d'entree ------------------------------------------------------ */

/* `reglages` : la configuration (hote, cleCookie, urlApp, quotaCompte,
   quotaTous). */
export function ouvrirComptes({ kv, db }, reglages) {
  const exiger = id => { if (!compteValide(id)) throw new ErreurGarde('compte_id'); return id; };
  const exigerGeneration = g => { if (!generationValide(g)) throw new ErreurGarde('compte_generation'); return g; };
  const commun = id => ({
    HOTE_CANONIQUE: reglages.hote, CLE_COOKIE: reglages.cleCookie, URL_APP: reglages.urlApp,
    ETAT_CLE: CLE_ETAT_COMPTE, UTILISATEUR_ID: id,
  });
  const garde = (id, generation, mode) => gardeEtat(kvCompte(kv, id, exigerGeneration(generation)), CLE_ETAT_COMPTE, mode, { etatDansKV: false });
  return Object.freeze({
    /* L'acces d'un compte : { statut, email, generation }. Le statut est
       `actif`, `coupe`, `non_initialise` (jamais connecte a l'app),
       `non_inscrit` (jamais connecte ici), `purge` (reinitialise, ou
       supprime puis rouvert : ses anciennes donnees s'effacent encore) ou
       `ancienne` (la session ou le jeton date d'avant une purge).
       `generation` : celle qu'ils portent ; absente, au seul moment de la
       connexion. Leve si D1 ne repond pas : une panne n'est jamais un
       refus. */
    async acces(id, generation) {
      const r = await db.prepare(SQL.acces).bind(exiger(id)).first();
      if (!r || !['compte', 'email', 'generation', 'coupe', 'a_purger'].every(k => r[k] !== undefined)) throw new Error('reponse D1 incoherente');
      const statut = r.coupe !== null ? 'coupe' : r.compte === null ? 'non_initialise' : r.generation === null ? 'non_inscrit'
        : r.a_purger !== null ? 'purge' : generation !== undefined && generation !== r.generation ? 'ancienne' : 'actif';
      return { statut, email: r.email, generation: r.generation };
    },
    /* L'espace d'une personne dont l'adresse vient d'etre verifiee, cree s'il
       n'existe pas. `fabriquer` rend son texte vierge ; il n'est appele que
       s'il en faut un. Rend `present`, `cree`, `vide` (l'app l'a efface : il
       ne se recree pas dans son dos), `bloque` (coupure ou purge) ou `absent`
       (cette adresse ou cet identifiant sont deja ceux d'un autre compte :
       l'app seule sait les reaffecter). Deux connexions simultanees, ou
       l'app qui s'ouvre au meme moment : une seule insertion passe. */
    async creerEspace(id, email, fabriquer) {
      const lire = r => {
        if (!r || (r.bloque !== 0 && r.bloque !== 1) || ![null, 0, 1].includes(r.vide)) throw new Error('reponse D1 incoherente');
        return r.bloque ? 'bloque' : r.vide === null ? 'absent' : r.vide ? 'vide' : 'present';
      };
      const avant = lire(await db.prepare(SQL.espace).bind(exiger(id)).first());
      if (avant !== 'absent') return avant;
      const r = await db.batch([
        db.prepare(SQL.creerCompte).bind(id, email),
        db.prepare(SQL.creerPatrimoine).bind(id, email, fabriquer(), 'r1-' + crypto.randomUUID()),
        db.prepare(SQL.espace).bind(id),
      ]);
      const apres = lire(r?.[2]?.results?.[0]);
      return apres === 'present' && r[1]?.meta?.changes === 1 ? 'cree' : apres;
    },
    /* La ligne du connecteur, avant toute cle KV et toute autorisation du
       compte : la purge ne connait que les comptes inscrits. */
    async inscrire(id, email) { await db.prepare(SQL.inscrire).bind(exiger(id), email).run(); },
    /* Vrai si le seau n'est pas plein. */
    async freiner(seau, { plafond, fenetre }) {
      const r = await db.prepare(SQL.freiner).bind(seau, fenetre).first();
      if (!Number.isInteger(r?.count)) throw new Error('reponse D1 incoherente');
      return r.count <= plafond;
    },
    envLecture: (id, generation) => ({ ...commun(exiger(id)), WEALTH: garde(id, generation, 'apercu'), ETAT_D1: etatEnLecture(db, id, generation) }),
    envEcriture: (id, generation) => ({
      ...commun(exiger(id)), WEALTH: garde(id, generation, 'application'),
      ETAT_D1: etatEnEcriture(db, id, generation), RESERVATIONS: reservations(db, id, generation, reglages),
    }),
    envPage: (id, generation) => ({
      ...commun(exiger(id)), WEALTH: garde(id, generation, 'application'), ETAT_D1: etatEnLecture(db, id, generation), GENERATION: generation,
    }),
  });
}

/* --- la purge ---------------------------------------------------------------- */

/* Les suppressions d'un passage, une fois par heure : l'offre gratuite en
   permet mille par jour, et la revocation d'un acces en a besoin aussi. */
export const LOT_PURGE = 35;
const COMPTES_PAR_PASSAGE = 5;
const PAGES_PAR_COMPTE = 40;
/* Un peu moins d'une heure : deux passages planifies qui se suivent, l'un un
   peu en retard, l'autre un peu en avance. */
const ATTENTE_CLOTURE = 3300;
const PURGE_EN_RETARD = 7 * 86400;

/* Efface les cles d'un compte, `budget` au plus : l'acces d'abord, puis ce
   qui porte le patrimoine en entier, puis le reste. `complet` : tous les
   prefixes ont ete parcourus jusqu'au bout. */
async function effacerCompte({ kv, kvOAuth }, id, generation, budget) {
  const p = prefixeGeneration(id, generation);
  const lots = [[kvOAuth, `token:${id}:`], [kvOAuth, `grant:${id}:`],
    [kv, `${p}${CLE_ETAT_COMPTE}:backup:mcp:`], [kv, `${p}mcp:changement:`], [kv, prefixeCompte(id)]];
  let effacees = 0;
  let pages = 0;
  for (const [espace, prefix] of lots) {
    let cursor = null;
    for (;;) {
      if (effacees >= budget || pages >= PAGES_PAR_COMPTE) return { effacees, complet: false };
      const l = await espace.list({ prefix, limit: budget - effacees, ...(cursor ? { cursor } : {}) });
      pages++;
      for (const k of l.keys) {
        if (!k.name.startsWith(prefix)) throw new ErreurGarde('purge_prefixe');
        await espace.delete(k.name);
        effacees++;
      }
      if (l.list_complete === true) break;
      if (!l.cursor) return { effacees, complet: false };
      cursor = l.cursor;
    }
  }
  return { effacees, complet: true };
}

/* Le passage planifie. Le budget se partage entre les comptes du passage, et
   le plus anciennement visite passe d'abord : un gros compte ne retarde pas
   les autres. Deux passages qui se chevauchent ne se partagent pas un
   compte : le second ne le prend pas, ou le premier ne peut plus conclure.
   Une panne laisse la ligne en place, pour le passage suivant ; le retard se
   dit avant tout effacement, pour qu'une panne qui dure se voie aussi. */
export async function purger({ kv, kvOAuth, db }) {
  await db.prepare(SQL.oublierReservations).run();
  await db.prepare(SQL.marquerOrphelins).run();
  await db.prepare(SQL.oublierPurges).run();
  const { results } = await db.prepare(SQL.aPurger).bind(COMPTES_PAR_PASSAGE).all();
  let budget = LOT_PURGE;
  for (const [i, c] of results.entries()) {
    const part = Math.max(1, Math.floor(budget / (results.length - i)));
    if (c.maintenant - c.depuis > PURGE_EN_RETARD) journaliser('purge_en_retard', { jours: Math.floor((c.maintenant - c.depuis) / 86400) });
    try {
      if (!compteValide(c.id) || !generationValide(c.generation)) throw new ErreurGarde('purge_id');
      const pris = await db.prepare(SQL.prendrePassage).bind(c.id, c.generation, c.passages).run();
      if (pris?.meta?.changes !== 1) continue;
      const { effacees, complet } = await effacerCompte({ kv, kvOAuth }, c.id, c.generation, part);
      budget -= effacees;
      const vide = complet && effacees === 0;
      const close = vide && c.vide !== null && c.maintenant - c.vide >= ATTENTE_CLOTURE;
      const fin = await db.prepare(SQL.conclurePassage).bind(c.id, c.generation, c.passages, c.vide, vide ? 1 : 0, close ? 1 : 0).run();
      journaliser('purge', { resultat: fin?.meta?.changes !== 1 ? 'depasse' : close ? 'close' : vide ? 'vide' : 'en_cours', effacees });
    } catch {
      journaliser('purge', { resultat: 'echec' });
      budget -= part;
    }
  }
}
