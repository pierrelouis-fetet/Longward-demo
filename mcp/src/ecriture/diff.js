/* Ce qui change entre deux etats, entite par entite, et le chemin inverse.

   Le diff sert trois fois :
   - l'apercu : chaque entree devient une ligne avant -> apres ;
   - l'empreinte : l'apercu valide et l'application doivent produire le meme
     etat, a l'octet pres des donnees (voir changements.js) ;
   - l'annulation : les entrees, lues a l'envers, ramenent l'etat d'avant,
     seulement si ce qu'elles ont ecrit est encore en place.

   LES TABLEAUX D'OBJETS SE COMPARENT PAR IDENTITE, pas par position : un
   compte se reconnait a son `id`, un releve a sa `date`, un mois de depenses a
   son `month`. Supprimer le deuxieme compte ne doit pas se lire comme « le
   deuxieme devient le troisieme, le troisieme devient le quatrieme ». Un
   tableau sans identite stable (une liste de noms de categories) se compare
   en entier.

   Un segment de chemin est soit un nom de champ (texte), soit
   `{ k: champ cle, v: valeur }` pour un element de tableau a identite, soit
   un rang (nombre) dans un tableau sans identite dont la longueur ne change
   pas (les parts de cash d'un compte, les charges fixes) : changer le montant
   de la deuxieme part se lit alors comme tel, et non comme « toute la liste
   des parts a change ». Un tableau sans identite qui s'allonge ou raccourcit
   d'un seul bloc (une charge ajoutee en fin de liste, une categorie retiree)
   se lit comme cet ajout ou ce retrait, au rang ou il a lieu ; tout autre
   remaniement se compare en entier. */

import { nouvellesCassees } from './relations.js';

/* Les champs que `Store.save()` recalcule ou retire lui-meme : ils ne disent
   aucune decision, ils ne s'annulent pas et ne s'affichent pas. */
const DERIVES = new Set(['meta.savedAt', 'meta.aVerifier', 'meta.creePar']);

/* Les tableaux dont l'identite n'est pas `id`. */
const CLE_PAR_CHEMIN = { monthly: 'date', 'budget.expenses': 'month' };

export const copieJson = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

const estObjet = x => !!x && typeof x === 'object' && !Array.isArray(x);

export function egal(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => egal(x, b[i]));
  if (Array.isArray(b) || typeof a !== 'object') return false;
  const ka = Object.keys(a).filter(k => a[k] !== undefined);
  const kb = Object.keys(b).filter(k => b[k] !== undefined);
  return ka.length === kb.length && ka.every(k => egal(a[k], b[k]));
}

/* Le chemin « generique » : les identites remplacees par `*`, pour lire la
   table des cles et celle des champs derives. */
const generique = chemin => chemin.map(s => (typeof s === 'string' ? s : '*')).join('.');
const estRang = s => typeof s === 'number';

function cleDuTableau(chemin, a, b) {
  const g = generique(chemin);
  const candidat = CLE_PAR_CHEMIN[g] || 'id';
  const ok = t => t.every(e => estObjet(e) && (typeof e[candidat] === 'string' || typeof e[candidat] === 'number'))
    && new Set(t.map(e => e[candidat])).size === t.length;
  return (a.length || b.length) && ok(a) && ok(b) ? candidat : null;
}

/* Les entrees qui menent de `avant` a `apres`. Rend des entrees de trois
   formes :
   - { chemin, avant, apres } : une valeur remplacee (avant ou apres absent
     pour un champ ajoute ou retire) ;
   - { chemin, avant | apres, index } : un element de tableau ajoute ou retire,
     le dernier segment etant son identite ;
   - { chemin, ordre: { avant, apres } } : les memes elements, dans un autre
     ordre. */
export function differences(avant, apres, chemin = []) {
  if (DERIVES.has(generique(chemin))) return [];
  if (egal(avant, apres)) return [];
  if (estObjet(avant) && estObjet(apres)) {
    const cles = [...new Set([...Object.keys(avant), ...Object.keys(apres)])];
    return cles.flatMap(k => differences(avant[k], apres[k], [...chemin, k]));
  }
  if (Array.isArray(avant) && Array.isArray(apres)) {
    const k = cleDuTableau(chemin, avant, apres);
    if (k) {
      const sorties = [];
      const ia = new Map(avant.map((e, i) => [e[k], i]));
      const ib = new Map(apres.map((e, i) => [e[k], i]));
      /* Les retraits du plus haut rang au plus bas, comme pour un bloc :
         l'annulation lit les entrees a l'envers et les reinsere ainsi du
         plus bas au plus haut, chacun a son rang d'origine. */
      const retires = [];
      avant.forEach((e, i) => { if (!ib.has(e[k])) retires.push({ chemin: [...chemin, { k, v: e[k] }], avant: e, index: i }); });
      sorties.push(...retires.reverse());
      apres.forEach((e, i) => { if (!ia.has(e[k])) sorties.push({ chemin: [...chemin, { k, v: e[k] }], apres: e, index: i }); });
      for (const e of apres) {
        if (ia.has(e[k])) sorties.push(...differences(avant[ia.get(e[k])], e, [...chemin, { k, v: e[k] }]));
      }
      const communsA = avant.map(e => e[k]).filter(v => ib.has(v));
      const communsB = apres.map(e => e[k]).filter(v => ia.has(v));
      if (!egal(communsA, communsB)) sorties.push({ chemin, ordre: { cle: k, avant: communsA, apres: communsB } });
      return sorties;
    }
    if (avant.length === apres.length && avant.length && [...avant, ...apres].every(estObjet)) {
      return apres.flatMap((e, i) => differences(avant[i], e, [...chemin, i]));
    }
    const bloc = blocUnique(avant, apres);
    if (bloc) {
      /* Les retraits du plus haut rang au plus bas : l'annulation lit les
         entrees a l'envers et reinsere ainsi du plus bas au plus haut. */
      if (bloc.retires) return bloc.retires.map((e, j) => ({ chemin: [...chemin, bloc.debut + j], avant: e, index: bloc.debut + j })).reverse();
      return bloc.ajoutes.map((e, j) => ({ chemin: [...chemin, bloc.debut + j], apres: e, index: bloc.debut + j }));
    }
  }
  const e = { chemin };
  if (avant !== undefined) e.avant = avant;
  if (apres !== undefined) e.apres = apres;
  return [e];
}

/* Les entrees qui visent un element de tableau SANS identite (par son rang)
   gardent le tableau entier tel que le changement l'a laisse : l'annulation
   n'y touche que s'il est intact. Sinon, deux elements identiques ou un rang
   decale rendraient l'element vise impossible a reconnaitre.

   Une seule copie par tableau : la premiere entree qui le vise la porte
   (`tableau.apres`), les suivantes n'en gardent que le chemin
   (`tableau.meme`). Cent champs changes dans un meme tableau ne font pas
   cent copies du tableau. */
export function ancrerTableaux(entrees, apres) {
  const vus = new Set();
  for (const e of entrees) {
    const j = e.chemin.findIndex(estRang);
    if (j < 0) continue;
    const chemin = e.chemin.slice(0, j);
    const cle = JSON.stringify(chemin);
    if (vus.has(cle)) { e.tableau = { chemin, meme: true }; continue; }
    vus.add(cle);
    e.tableau = { chemin, apres: copieJson(lire(apres, chemin)) };
  }
  return entrees;
}

/* Un seul bloc contigu ajoute ou retire entre deux tableaux : ce qui
   precede et ce qui suit sont identiques. Rend { debut, ajoutes } ou
   { debut, retires }, ou null. */
function blocUnique(a, b) {
  if (a.length === b.length) return null;
  const court = a.length < b.length ? a : b;
  const long = court === a ? b : a;
  let p = 0;
  while (p < court.length && egal(court[p], long[p])) p++;
  let q = 0;
  while (q < court.length - p && egal(court[court.length - 1 - q], long[long.length - 1 - q])) q++;
  if (p + q !== court.length) return null;
  const milieu = long.slice(p, long.length - q);
  return court === a ? { debut: p, ajoutes: milieu } : { debut: p, retires: milieu };
}

/* --- appliquer l'inverse ------------------------------------------- */

const indexDe = (tableau, seg) => tableau.findIndex(e => estObjet(e) && e[seg.k] === seg.v);

/* Le conteneur du dernier segment, ou null s'il n'existe plus. */
function parent(etat, chemin) {
  let x = etat;
  for (const seg of chemin.slice(0, -1)) {
    if (typeof seg === 'string') { if (!estObjet(x)) return null; x = x[seg]; }
    else if (estRang(seg)) { if (!Array.isArray(x)) return null; x = x[seg]; }
    else { if (!Array.isArray(x)) return null; const i = indexDe(x, seg); if (i < 0) return null; x = x[i]; }
    if (x === undefined || x === null) return null;
  }
  return x;
}

function lire(etat, chemin) {
  if (!chemin.length) return etat;
  const p = parent(etat, chemin);
  const dernier = chemin[chemin.length - 1];
  if (p === null) return undefined;
  if (typeof dernier === 'string') return estObjet(p) ? p[dernier] : undefined;
  if (!Array.isArray(p)) return undefined;
  if (estRang(dernier)) return p[dernier];
  const i = indexDe(p, dernier);
  return i < 0 ? undefined : p[i];
}

/* Le libelle d'un chemin, pour un message. Le segment qui suit `shares` ou
   `contributors` est l'identifiant d'une personne du partage, tire de son
   nom ; celui qui suit `reglesImport`, un libelle bancaire importe : ils
   s'ecrivent `*` (ces messages peuvent aller a l'IA). */
const PERSONNES = new Set(['shares', 'contributors', 'reglesImport']);
const libelleChemin = chemin => chemin.map((s, i) => (i > 0 && PERSONNES.has(chemin[i - 1]) ? '*'
  : typeof s === 'string' ? s : estRang(s) ? `[${s}]` : `${s.k}=${s.v}`)).join(' › ');

/* Ramene `etat` (modifie en place) a l'avant des entrees, si et seulement si
   chacune trouve encore en place ce qu'elle a ecrit, et si le resultat ne
   laisse aucune nouvelle reference orpheline (relations.js). Rend
   { ok, conflits } : au moindre conflit, rien n'est modifie. */
export function appliquerInverse(etat, entrees) {
  const copie = copieJson(etat);
  const r = inverserSur(copie, entrees);
  if (!r.ok) return r;
  const orphelines = nouvellesCassees(etat, copie);
  if (orphelines.length) return { ok: false, conflits: orphelines.map(x => `${x} (référence ajoutée depuis)`) };
  for (const k of Object.keys(etat)) if (!(k in copie)) delete etat[k];
  Object.assign(etat, copie);
  return r;
}

function inverserSur(etat, entrees) {
  const conflits = [];
  /* Le verdict de chaque ancre, pris a sa premiere entree : aucune
     modification n'a lieu pendant les controles. */
  const ancres = new Map();
  for (const e of entrees) {
    if (e.tableau) {
      const cle = JSON.stringify(e.tableau.chemin);
      if (!ancres.has(cle)) ancres.set(cle, 'apres' in e.tableau && egal(copieJson(lire(etat, e.tableau.chemin)), e.tableau.apres));
      if (!ancres.get(cle)) { conflits.push(`${libelleChemin(e.tableau.chemin)} (liste modifiée depuis)`); continue; }
      /* Le tableau est exactement tel que le changement l'a laisse : les
         entrees qui le visent par rang se defont a l'envers, chacune a son
         rang d'origine, sans autre controle (plusieurs retraits successifs
         d'un meme tableau compris). */
      if (estRang(e.chemin[e.tableau.chemin.length])) continue;
    }
    if (e.ordre) {
      const t = lire(etat, e.chemin);
      if (!Array.isArray(t)) { conflits.push(libelleChemin(e.chemin)); continue; }
      const k = e.ordre.cle;
      const presents = t.map(x => x?.[k]).filter(v => e.ordre.apres.includes(v));
      const attendus = e.ordre.apres.filter(v => presents.includes(v));
      if (!egal(presents, attendus)) conflits.push(libelleChemin(e.chemin));
      continue;
    }
    const dernierSeg = e.chemin[e.chemin.length - 1];
    if ('index' in e && estRang(dernierSeg) && !('apres' in e)) {
      /* Un element retire d'un tableau sans identite : il suffit que le
         tableau existe encore et soit assez long pour l'y remettre. */
      const t = parent(etat, e.chemin);
      if (!Array.isArray(t) || t.length < e.index) conflits.push(libelleChemin(e.chemin));
      continue;
    }
    const actuel = lire(etat, e.chemin);
    const ecrit = 'apres' in e ? e.apres : undefined;
    if (!egal(copieJson(actuel), ecrit)) conflits.push(libelleChemin(e.chemin));
    else if ('index' in e && 'avant' in e && parent(etat, e.chemin) === null) conflits.push(libelleChemin(e.chemin));
    else if (!('index' in e) && 'avant' in e && e.chemin.length && parent(etat, e.chemin) === null) conflits.push(libelleChemin(e.chemin));
  }
  if (conflits.length) return { ok: false, conflits: [...new Set(conflits)] };

  /* Les tables datees que l'app tient dans l'ordre chronologique (relevés,
     mois de depenses) : triees avant l'annulation (au moins deux elements,
     sinon rien ne le dit), elles le restent apres, meme si l'app y a ajoute
     un element entre-temps et decale les rangs notes. */
  const triees = new Map();
  for (const [chemin, cle] of TABLES_DATEES) {
    const t = lire(etat, chemin);
    if (Array.isArray(t) && t.length >= 2 && t.every((x, i) => i === 0 || String(t[i - 1]?.[cle]) <= String(x?.[cle]))) triees.set(t, cle);
  }
  for (const e of [...entrees].reverse()) {
    if (e.ordre) {
      const t = lire(etat, e.chemin);
      const k = e.ordre.cle;
      const rang = new Map(e.ordre.avant.map((v, i) => [v, i]));
      const places = [];
      t.forEach((x, i) => { if (rang.has(x?.[k])) places.push(i); });
      const elements = places.map(i => t[i]).sort((a, b) => rang.get(a[k]) - rang.get(b[k]));
      places.forEach((i, j) => { t[i] = elements[j]; });
      continue;
    }
    const p = parent(etat, e.chemin);
    const dernier = e.chemin[e.chemin.length - 1];
    if (typeof dernier === 'string') {
      if ('avant' in e) p[dernier] = copieJson(e.avant); else delete p[dernier];
    } else if (estRang(dernier) && 'index' in e) {
      if ('apres' in e) p.splice(dernier, 1); else p.splice(Math.min(dernier, p.length), 0, copieJson(e.avant));
    } else if (estRang(dernier)) {
      p[dernier] = copieJson(e.avant);
    } else if ('apres' in e && !('avant' in e)) {
      p.splice(indexDe(p, dernier), 1);
    } else if ('avant' in e && !('apres' in e)) {
      p.splice(Math.min(e.index, p.length), 0, copieJson(e.avant));
    }
  }
  for (const [chemin, cle] of TABLES_DATEES) {
    const t = lire(etat, chemin);
    if (Array.isArray(t) && triees.has(t)) t.sort((x, y) => String(x?.[cle]).localeCompare(String(y?.[cle])));
  }
  return { ok: true, conflits: [] };
}

const TABLES_DATEES = [[['monthly'], 'date'], [['budget', 'expenses'], 'month']];

export { lire as lireChemin, libelleChemin, generique };
