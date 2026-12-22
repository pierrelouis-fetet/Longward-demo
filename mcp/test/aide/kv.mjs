/* Un faux KV qui journalise chaque operation, pour verifier ce qui est lu
   et, surtout, ce qui est ecrit. */
export function fauxKV(initial = {}, { uneEcritureParSeconde = false } = {}) {
  const donnees = new Map();
  const journal = [];
  /* La limite de KV : une ecriture par seconde sur une meme cle (au-dela,
     erreur 429). Seulement pour le banc qui la demande. */
  const derniere = new Map();
  let refusees = 0;
  for (const [k, v] of Object.entries(initial)) donnees.set(k, { valeur: v.valeur, metadata: v.metadata ?? null });
  const lire = (cle, opts) => {
    const e = donnees.get(cle);
    if (!e) return null;
    const type = typeof opts === 'string' ? opts : opts?.type;
    return type === 'json' ? JSON.parse(e.valeur) : e.valeur;
  };
  return {
    journal, donnees, refusees: () => refusees,
    ecritures: () => journal.filter(o => o.op === 'put' || o.op === 'delete'),
    async get(cle, opts) { journal.push({ op: 'get', cle, options: opts }); return lire(cle, opts); },
    async getWithMetadata(cle, opts) {
      journal.push({ op: 'getWithMetadata', cle, options: opts });
      return { value: lire(cle, opts), metadata: donnees.get(cle)?.metadata ?? null };
    },
    async put(cle, valeur, opts = {}) {
      if (uneEcritureParSeconde) {
        const t = Date.now();
        if (t - (derniere.get(cle) ?? -Infinity) < 1000) { refusees++; throw new Error('KV PUT failed: 429 Too Many Requests'); }
        derniere.set(cle, t);
      }
      journal.push({ op: 'put', cle, options: opts });
      donnees.set(cle, { valeur: typeof valeur === 'string' ? valeur : JSON.stringify(valeur), metadata: opts.metadata ?? null });
    },
    async delete(cle) { journal.push({ op: 'delete', cle }); donnees.delete(cle); },
    /* Le curseur est opaque pour l'appelant : ici, le dernier nom rendu. */
    async list({ prefix = '', limit = 1000, cursor = '' } = {}) {
      journal.push({ op: 'list', cle: prefix });
      const noms = [...donnees.keys()].filter(k => k.startsWith(prefix) && k > cursor).sort();
      const keys = noms.slice(0, limit).map(name => ({ name, metadata: donnees.get(name).metadata ?? undefined }));
      return noms.length > limit
        ? { keys, list_complete: false, cursor: keys.at(-1).name, cacheStatus: null }
        : { keys, list_complete: true, cacheStatus: null };
    },
  };
}
