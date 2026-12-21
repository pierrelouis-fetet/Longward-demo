/* L'apercu d'un changement, lisible : une ligne par valeur qui change, et
   les effets sur les totaux que l'app affiche.

   Les libelles viennent des noyaux d'avant et d'apres (le nom d'un compte
   ajoute se lit dans l'apres, celui d'un compte supprime dans l'avant). Les
   totaux sont ceux du code de l'app (patrimoine(), valeurCompte(),
   expenseRowTotal()) : l'apercu ne recalcule rien a sa facon.

   SENSIBLE : les notes des comptes, des etablissements et des credits
   peuvent contenir ce que l'utilisateur ne montre pas (la lecture ne les
   rend jamais). Leurs lignes portent `sensible` : la vue de l'IA les masque,
   la page du changement les montre au proprietaire. Une ligne est sensible
   des que son chemin passe par un champ prive (masque.js), a toute
   profondeur ; un objet entier ajoute ou retire garde ses champs prives, que
   la vue de l'IA masque par nom de cle.

   PERSONNES DU PARTAGE : leur identifiant (tire de leur nom) s'ecrit ici en
   jeton (masque.js), dans les champs comme dans les cles des parts. */

import { copieJson, lireChemin } from './diff.js';
import { CLES_PRIVEES, jetonPersonne } from './masque.js';

const CHAMPS = {
  libelle: 'libellé', nom: 'nom', court: 'nom court', notes: 'notes', note: 'note', montant: 'montant',
  valeur: 'valeur', statut: 'statut', type: 'type', etabId: 'établissement', ouvertLe: 'ouvert le',
  qty: 'quantité', buyPrice: 'prix de revient unitaire', price: 'cours', currency: 'devise', fx: 'change',
  fxBuy: 'change à l’achat', fxSell: 'change à la vente', account: 'compte', assetClass: 'classe d’actifs',
  role: 'rôle', name: 'nom', isin: 'ISIN', symbol: 'symbole', manual: 'cours saisi à la main',
  date: 'date', comment: 'commentaire', month: 'mois', amount: 'montant', label: 'libellé', period: 'périodicité',
  provider: 'fournisseur', classe: 'classe', prixDeRevient: 'prix de revient', quantite: 'quantité',
  dateAcquisition: 'date d’acquisition', initial: 'montant emprunté', taux: 'taux', preteur: 'prêteur',
  verifieLe: 'vérifié le', bienId: 'bien financé', cash: 'liquidités', lignes: 'lignes', alloc: 'répartition',
  affectation: 'usage', gross: 'montant brut', invested: 'montant investi', realised: 'plus-value réalisée',
  monthlyTarget: 'budget mensuel', categories: 'catégories', retirees: 'catégories retirées', income: 'revenus',
  fixedCharges: 'charges fixes', apports: 'apports', supplements: 'suppléments', toReview: 'à revoir',
  objective: 'objectif de patrimoine', objectiveYear: 'année de l’objectif', expectedInflow: 'apport attendu',
  devise: 'devise de référence', classes: 'cibles par classe', exclues: 'classes exclues', cashToInvest: 'liquidités à investir',
  shares: 'parts', contributors: 'personnes du partage',
};

const SENSIBLES = /^(comptes\.\*\.notes|comptes\.\*\.numero|etabs\.\*\.notes|etabs\.\*\.dettes\.\*\.note|meta\.naissance|budget\.contributors.*)$/;

const estObjet = x => !!x && typeof x === 'object' && !Array.isArray(x);
const essayer = (f, defaut = null) => { try { const v = f(); return v === undefined ? defaut : v; } catch { return defaut; } };
const arrondi = x => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

function nomCompte(N, id) {
  const c = essayer(() => N.compteById(id));
  if (!c) return null;
  const etab = essayer(() => N.etabById(c.etabId)?.nom);
  const nom = essayer(() => N.nomCompteV2(c)) || c.libelle || id;
  return etab ? `${nom} (${etab})` : nom;
}

/* L'objet qu'un chemin designe, et ou commence le champ. */
function objetDe(chemin, Na, Nb) {
  const s = chemin;
  const v = i => (s[i] && typeof s[i] === 'object' ? s[i].v : undefined);
  const lireDans = (N, f) => essayer(() => f(N.Store.state));
  const dans2 = f => lireDans(Nb, f) ?? lireDans(Na, f);
  if (s[0] === 'comptes' && v(1) !== undefined) {
    const nom = nomCompte(Nb, v(1)) || nomCompte(Na, v(1)) || v(1);
    if (s[2] === 'lignes' && v(3) !== undefined) {
      const l = dans2(st => st.comptes.find(c => c.id === v(1)).lignes.find(x => x.id === v(3)));
      return { objet: `Ligne « ${l?.libelle || v(3)} » du compte ${nom}`, depuis: 4 };
    }
    return { objet: `Compte ${nom}`, depuis: 2 };
  }
  if (s[0] === 'etabs' && v(1) !== undefined) {
    const e = dans2(st => st.etabs.find(x => x.id === v(1)));
    if (s[2] === 'dettes' && v(3) !== undefined) {
      const d = dans2(st => st.etabs.find(x => x.id === v(1)).dettes.find(x => x.id === v(3)));
      return { objet: `Crédit « ${d?.libelle || v(3)} » (${e?.nom || v(1)})`, depuis: 4 };
    }
    return { objet: `Établissement « ${e?.nom || v(1)} »`, depuis: 2 };
  }
  if (s[0] === 'positions' && v(1) !== undefined) {
    const p = dans2(st => st.positions.find(x => x.id === v(1)));
    return { objet: `Titre « ${p?.name || v(1)} »`, depuis: 2 };
  }
  if (s[0] === 'sales' && v(1) !== undefined) {
    const x = dans2(st => st.sales.find(y => y.id === v(1)));
    return { objet: `Vente « ${x?.name || v(1)} »${x?.date ? ' du ' + x.date : ''}`, depuis: 2 };
  }
  if (s[0] === 'purchases' && v(1) !== undefined) {
    const x = dans2(st => st.purchases.find(y => y.id === v(1)));
    return { objet: `Achat « ${x?.name || v(1)} »${x?.date ? ' du ' + x.date : ''}`, depuis: 2 };
  }
  if (s[0] === 'monthly' && v(1) !== undefined) return { objet: `Relevé du ${v(1)}`, depuis: 2 };
  if (s[0] === 'budget' && s[1] === 'expenses' && v(2) !== undefined) return { objet: `Dépenses de ${v(2)}`, depuis: 3 };
  if (s[0] === 'budget') return { objet: 'Budget', depuis: 1 };
  if (s[0] === 'meta') return { objet: 'Paramètres', depuis: 1 };
  if (s[0] === 'targets') return { objet: 'Cibles d’allocation', depuis: 1 };
  if (s[0] === 'accountTypes') return { objet: 'Types de compte', depuis: 1 };
  if (s[0] === 'strategy') return { objet: 'Stratégie', depuis: 1 };
  return { objet: String(s[0] ?? 'état'), depuis: 1 };
}

function champDe(chemin, depuis, Na, Nb, alea) {
  const reste = chemin.slice(depuis);
  const debut = chemin.slice(0, depuis);
  return reste.map((seg, i) => {
    if (typeof seg === 'number') {
      const liste = reste[i - 1] ?? debut[debut.length - 1];
      const ligne = essayer(() => lireChemin(Nb.Store.state, chemin.slice(0, depuis + i + 1))) || essayer(() => lireChemin(Na.Store.state, chemin.slice(0, depuis + i + 1)));
      if (liste === 'cash') return `part « ${ligne?.affectation || 'n°' + (seg + 1)} »`;
      if (liste === 'fixedCharges' || liste === 'income') return `« ${ligne?.label || 'n°' + (seg + 1)} »`;
      if (typeof ligne === 'string') return `« ${ligne} »`;
      return `n°${seg + 1}`;
    }
    const precedent = reste[i - 1] ?? debut[debut.length - 1];
    if (typeof seg !== 'string') return precedent === 'contributors' ? jetonPersonne(alea, seg.v) : `${seg.k} ${seg.v}`;
    if (precedent === 'shares') return jetonPersonne(alea, seg);
    /* La cle d'une regle d'import est un libelle bancaire : jamais ecrite. */
    if (precedent === 'reglesImport') return 'règle apprise';
    if (precedent === 'v' && chemin[0] === 'monthly') return `valeur de ${nomCompte(Nb, seg) || nomCompte(Na, seg) || seg}`;
    if (precedent === 'v' && chemin[1] === 'expenses') return `catégorie « ${seg} »`;
    if (seg === 'v') return null;
    return CHAMPS[seg] || seg;
  }).filter(Boolean).join(' › ') || null;
}

/* Le resume d'un objet entier ajoute ou retire : ses champs simples, sans
   les champs sensibles. */
function resumeObjet(o, generique) {
  if (!estObjet(o)) return o;
  const r = {};
  for (const [k, x] of Object.entries(o)) {
    if (SENSIBLES.test(`${generique}.${k}`)) continue;
    if (x === null || ['string', 'number', 'boolean'].includes(typeof x)) r[k] = x;
    else if (Array.isArray(x)) r[k] = `(${x.length} élément${x.length > 1 ? 's' : ''})`;
    else if (estObjet(x)) r[k] = `(${Object.keys(x).length} champ${Object.keys(x).length > 1 ? 's' : ''})`;
  }
  return r;
}

const generiqueDe = chemin => chemin.map(s => (typeof s === 'string' ? s : '*')).join('.');

/* Les cles des parts (identifiants de personnes) en jetons, a toute
   profondeur ; `parent` est la cle sous laquelle la valeur se trouve. */
function jetonner(x, parent, alea) {
  if (Array.isArray(x)) return x.map(y => jetonner(y, parent, alea));
  if (!estObjet(x)) return x;
  return Object.fromEntries(Object.entries(x).map(([k, y]) => [parent === 'shares' ? jetonPersonne(alea, k) : k, jetonner(y, k, alea)]));
}
const derniereCle = chemin => [...chemin].reverse().find(s => typeof s === 'string');
const passePar = chemin => chemin.some(s => typeof s === 'string' && CLES_PRIVEES.has(s));


/* `alea` : celui des jetons de personne de cet apercu (masque.js). */
export function decrire(entrees, Na, Nb, alea) {
  return entrees.map(e => {
    const { objet, depuis } = objetDe(e.chemin, Na, Nb);
    const g = generiqueDe(e.chemin);
    const sensible = SENSIBLES.test(g) || passePar(e.chemin);
    const marque = sensible ? { sensible: true } : {};
    if (e.ordre) {
      const ids = l => (g === 'budget.contributors' ? l.map(id => jetonPersonne(alea, id)) : l);
      return { objet, champ: champDe(e.chemin, depuis, Na, Nb, alea) || 'ordre', nature: 'ordre', avant: ids(e.ordre.avant), apres: ids(e.ordre.apres), ...marque };
    }
    const element = 'index' in e;
    const nature = element ? ('avant' in e ? 'suppression' : 'ajout')
      : !('avant' in e) ? 'ajout' : !('apres' in e) ? 'suppression' : 'modification';
    const parent = derniereCle(e.chemin);
    const val = x => (x === undefined ? null : jetonner(element ? resumeObjet(copieJson(x), g) : copieJson(x), parent, alea));
    const parRang = element && typeof e.chemin[e.chemin.length - 1] === 'number';
    const champ = !element ? champDe(e.chemin, depuis, Na, Nb, alea) : parRang ? champDe(e.chemin.slice(0, -1), depuis, Na, Nb, alea) : null;
    return { objet, champ, nature, avant: val(e.avant), apres: val(e.apres), ...marque };
  });
}

/* Les personnes du partage avant et apres : identifiant → nom, pour la page
   du proprietaire (et les alias de la vue de l'IA). */
export function personnes(Na, Nb) {
  const r = {};
  for (const N of [Na, Nb]) for (const g of essayer(() => N.contributors(), []) || []) if (g && typeof g.id === 'string') r[g.id] = String(g.name ?? g.id);
  return r;
}

/* Les totaux que le changement fait bouger. */
export function indicateurs(Na, Nb, entrees) {
  const pa = essayer(() => Na.patrimoine(), {});
  const pb = essayer(() => Nb.patrimoine(), {});
  const paire = (a, b) => ({ avant: arrondi(a), apres: arrondi(b) });
  const effets = {
    devise: essayer(() => Nb.Store.state.meta?.devise) || 'EUR',
    patrimoine_net: paire(pa.net, pb.net),
    patrimoine_brut: paire(pa.brut, pb.brut),
    dettes: paire(pa.dettes, pb.dettes),
    financier: paire(essayer(() => Na.totalFinancier()), essayer(() => Nb.totalFinancier())),
    comptes: [], mois_de_depenses: [],
  };
  const comptes = new Set();
  const mois = new Set();
  for (const e of entrees) {
    const c = e.chemin;
    if (c[0] === 'comptes' && c[1]?.v !== undefined) comptes.add(c[1].v);
    if (c[0] === 'positions' || c[0] === 'sales') {
      for (const x of [e.avant, e.apres]) if (estObjet(x) && typeof x.account === 'string') comptes.add(x.account);
      /* La ligne dans les deux etats : un titre deplace touche le compte
         qu'il quitte et celui qui le recoit. */
      const id = c[1]?.v;
      for (const N of [Na, Nb]) {
        const p = essayer(() => N.Store.state.positions.find(y => y.id === id));
        if (p?.account) comptes.add(p.account);
      }
    }
    if (c[0] === 'budget' && c[1] === 'expenses' && c[2]?.v !== undefined) mois.add(c[2].v);
  }
  for (const id of comptes) {
    const ca = essayer(() => Na.compteById(id));
    const cb = essayer(() => Nb.compteById(id));
    effets.comptes.push({ compte: nomCompte(Nb, id) || nomCompte(Na, id) || id, id,
      valeur: paire(ca ? essayer(() => Na.valeurCompte(ca)) : null, cb ? essayer(() => Nb.valeurCompte(cb)) : null) });
  }
  for (const m of mois) {
    const ra = essayer(() => Na.Store.state.budget.expenses.find(r => r.month === m));
    const rb = essayer(() => Nb.Store.state.budget.expenses.find(r => r.month === m));
    effets.mois_de_depenses.push({ mois: m, total: paire(ra ? essayer(() => Na.expenseRowTotal(ra)) : null, rb ? essayer(() => Nb.expenseRowTotal(rb)) : null) });
  }
  return effets;
}
