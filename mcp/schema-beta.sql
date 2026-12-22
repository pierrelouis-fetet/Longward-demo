-- Les tables du connecteur en mode comptes, a appliquer a la base D1 de
-- l'app APRES son schema.sql : elles supposent sa table `users`.
--
--   npx wrangler d1 execute DB --remote --config wrangler.beta.jsonc --file schema-beta.sql
--
-- `mcp_comptes` : un compte qui s'est connecte au connecteur. SANS cle
-- etrangere : elle doit survivre a la suppression du compte, puisqu'elle est
-- la trace de ce qui reste a effacer dans KV (src/comptes.js).
--   generation       alea de l'inscription, porte par les sessions et les
--                    jetons : une reinscription apres purge en a un autre
--   coupe_le         coupure posee par l'hebergeur, reversible
--   a_purger_le      compte supprime (ou a reinitialiser) : tout effacer
--   purge_passages   numero du dernier passage de la purge : chacun prend le
--                    suivant, et ne conclut que s'il l'a encore
--   purge_passage_le date de ce passage
--   purge_vide_le    premier passage qui n'a plus rien trouve
--   purgee_le        purge close ; la ligne ne reste que si le compte est coupe
CREATE TABLE IF NOT EXISTS mcp_comptes (
  id TEXT PRIMARY KEY,
  generation TEXT NOT NULL,
  inscrit_le INTEGER NOT NULL,
  coupe_le INTEGER,
  a_purger_le INTEGER,
  purge_passages INTEGER NOT NULL DEFAULT 0,
  purge_passage_le INTEGER,
  purge_vide_le INTEGER,
  purgee_le INTEGER
);

-- Un compte supprime, ou dont l'identifiant change, se marque a l'instant
-- meme : s'il est rouvert sous le meme identifiant avant la purge, ses
-- anciennes autorisations et sauvegardes ne reviennent pas avec lui.
CREATE TRIGGER IF NOT EXISTS mcp_compte_supprime AFTER DELETE ON users
BEGIN
  UPDATE mcp_comptes SET a_purger_le = unixepoch() WHERE id = OLD.id AND a_purger_le IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS mcp_compte_reattribue AFTER UPDATE OF id ON users WHEN OLD.id <> NEW.id
BEGIN
  UPDATE mcp_comptes SET a_purger_le = unixepoch() WHERE id = OLD.id AND a_purger_le IS NULL;
END;

-- `mcp_reservations` : une place par changement prepare, gardee le jour meme
-- et les deux jours suivants (UTC).
--   generation  celle du compte : une place prise avant une purge ne sert plus
--               apres, mais compte toujours dans les totaux du jour
--   demande     l'empreinte de ce qui a ete demande sous une cle d'idempotence
--   changement  le seul changement que cette place a paye, une fois enregistre
-- Sans cle etrangere non plus : supprimer un compte ne rend pas au total du
-- jour des ecritures KV deja consommees.
CREATE TABLE IF NOT EXISTS mcp_reservations (
  owner_id TEXT NOT NULL,
  generation TEXT NOT NULL,
  id TEXT NOT NULL,
  demande TEXT NOT NULL,
  changement TEXT,
  jour TEXT NOT NULL,
  jour_utc TEXT NOT NULL,
  PRIMARY KEY (owner_id, generation, id)
);
CREATE INDEX IF NOT EXISTS mcp_reservations_compte ON mcp_reservations(owner_id, jour);
CREATE INDEX IF NOT EXISTS mcp_reservations_tous ON mcp_reservations(jour_utc);
