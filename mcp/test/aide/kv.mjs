/* Un faux KV qui journalise chaque operation, pour verifier ce qui est lu
   et, surtout, ce qui est ecrit. */
export function fauxKV(initial = {}) {
  const donnees = new Map();
  const journal = [];
  for (const [k, v] of Object.entries(initial)) donnees.set(k, { valeur: v.valeur, metadata: v.metadata ?? null });
  const lire = (cle, opts) => {
    const e = donnees.get(cle);
    if (!e) return null;
    const type = typeof opts === 'string' ? opts : opts?.type;
    return type === 'json' ? JSON.parse(e.valeur) : e.valeur;
  };
  return {
    journal, donnees,
    ecritures: () => journal.filter(o => o.op === 'put' || o.op === 'delete'),
    async get(cle, opts) { journal.push({ op: 'get', cle, options: opts }); return lire(cle, opts); },
    async getWithMetadata(cle, opts) {
      journal.push({ op: 'getWithMetadata', cle, options: opts });
      return { value: lire(cle, opts), metadata: donnees.get(cle)?.metadata ?? null };
    },
    async put(cle, valeur, opts = {}) {
      journal.push({ op: 'put', cle });
      donnees.set(cle, { valeur: typeof valeur === 'string' ? valeur : JSON.stringify(valeur), metadata: opts.metadata ?? null });
    },
    async delete(cle) { journal.push({ op: 'delete', cle }); donnees.delete(cle); },
    async list({ prefix = '', limit = 1000 } = {}) {
      journal.push({ op: 'list', cle: prefix });
      const keys = [...donnees.keys()].filter(k => k.startsWith(prefix)).sort().slice(0, limit)
        .map(name => ({ name, metadata: donnees.get(name).metadata ?? undefined }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  };
}
