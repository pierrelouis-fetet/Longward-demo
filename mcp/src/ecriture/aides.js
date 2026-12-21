/* Les briques communes des operations d'ecriture : schemas d'entree,
   validations serveur et ecriture d'un champ selon les regles de l'app.

   DEUX NIVEAUX DE VALIDATION. Le schema zod de chaque outil refuse ce qui
   n'a pas la bonne forme (un texte a la place d'un nombre, une date mal
   ecrite). Les fonctions ci-dessous refusent ce qui a la bonne forme mais pas
   le bon sens, avec les regles du store de l'app : bornes d'un montant selon
   son genre (`nombreValide`), date reelle (`dateISOValide`), reference a un
   objet qui existe.

   UN CHAMP S'ECRIT COMME DANS L'APP. `ecrireChamp` reprend `applyField`
   (app-11) : une part hors de 0 a 100 est refusee, deux parts de cash d'un
   meme compte ne portent pas la meme affectation, un montant de solde
   change date sa saisie (`dateQuiSuit`), l'objectif de patrimoine suit son
   point de depart, un ISIN change vide le symbole, une valeur vide retire la
   cle (`setPath`). */

import * as z from 'zod';
import { refuser, exiger } from './erreurs.js';

/* --- schemas ------------------------------------------------------------ */

export const Id = z.string().min(1).max(120);
export const Texte = (max = 200) => z.string().max(max);
export const DateJ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date au format AAAA-MM-JJ');
export const DateOuVide = z.union([DateJ, z.literal('')]);
export const Mois = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mois au format AAAA-MM, de 01 à 12');
export const Nombre = z.number().finite();
export const Devise = z.string().regex(/^[A-Z]{3}$/, 'code de devise à trois lettres');
export const Rang = z.number().int().min(0).max(10000);

/* --- validations serveur -------------------------------------------------- */

export function nombre(N, v, genre, champ) {
  exiger(typeof v === 'number' && Number.isFinite(v), `${champ} : un nombre est attendu.`, 'valeur');
  exiger(N.nombreValide(v, genre), `${champ} : valeur hors des bornes admises par l'application.`, 'valeur');
  return v;
}

export function nombreOuVide(N, v, genre, champ) {
  if (v === null || v === undefined || v === '') return v === undefined ? undefined : null;
  return nombre(N, v, genre, champ);
}

export function date(N, v, champ) {
  exiger(typeof v === 'string' && N.dateISOValide(v), `${champ} : date inexistante.`, 'valeur');
  return v;
}

export function dateOuVide(N, v, champ) {
  if (v === undefined) return undefined;
  if (v === '' || v === null) return '';
  return date(N, v, champ);
}

export const moisVersCle = m => `${m}-01`;

export function texteNonVide(v, champ, max = 200) {
  const t = String(v ?? '').trim();
  exiger(t !== '', `${champ} : texte obligatoire.`, 'valeur');
  exiger(t.length <= max, `${champ} : ${max} caractères au plus.`, 'valeur');
  return t;
}

/* --- references ------------------------------------------------------------ */

export function compte(N, id) {
  const comptes = N.Store.state.comptes || [];
  const index = comptes.findIndex(c => c.id === id);
  exiger(index >= 0, `Compte introuvable : ${id}. Liste les objets modifiables pour retrouver son identifiant.`, 'reference');
  return { c: comptes[index], index };
}

export function etab(N, id) {
  const etabs = N.Store.state.etabs || [];
  const index = etabs.findIndex(e => e.id === id);
  exiger(index >= 0, `Établissement introuvable : ${id}.`, 'reference');
  return { e: etabs[index], index };
}

export function credit(N, id) {
  const etabs = N.Store.state.etabs || [];
  for (let ie = 0; ie < etabs.length; ie++) {
    const i = (etabs[ie].dettes || []).findIndex(d => d.id === id);
    if (i >= 0) return { e: etabs[ie], ie, d: etabs[ie].dettes[i], i };
  }
  return refuser(`Crédit introuvable : ${id}.`, 'reference');
}

export function ligne(N, compteId, ligneId) {
  const { c, index } = compte(N, compteId);
  const i = (c.lignes || []).findIndex(l => l.id === ligneId);
  exiger(i >= 0, `Ligne introuvable sur ce compte : ${ligneId}.`, 'reference');
  return { c, ic: index, l: c.lignes[i], i };
}

export function position(N, id) {
  const p = N.Store.state.positions || [];
  const index = p.findIndex(x => x.id === id);
  exiger(index >= 0, `Titre introuvable : ${id}.`, 'reference');
  exiger(p.filter(x => x.id === id).length === 1, `Deux titres portent l'identifiant ${id} : corrige-les dans l'application.`, 'reference');
  return { p: p[index], index };
}

export function vente(N, id) {
  const s = N.Store.state.sales || [];
  const index = s.findIndex(x => x.id === id);
  exiger(index >= 0, `Vente introuvable : ${id}.`, 'reference');
  exiger(s.filter(x => x.id === id).length === 1, `Deux ventes portent l'identifiant ${id} : corrige-les dans l'application.`, 'reference');
  return { v: s[index], index };
}

export function partDeCash(N, compteId, affectation) {
  const { c, index } = compte(N, compteId);
  const i = (c.cash || []).findIndex(e => e.affectation === affectation);
  exiger(i >= 0, `Ce compte n'a pas de part de cash « ${affectation} ».`, 'reference');
  return { c, ic: index, e: c.cash[i], i };
}

/* Un element d'une liste sans identifiant (charges fixes, revenus) : par son
   rang, et son libelle doit etre celui que l'IA a lu, sinon la liste a bouge
   depuis sa lecture et le rang viserait une autre ligne. */
export function parRang(liste, rang, libelleAttendu, champ, quoi) {
  const x = (liste || [])[rang];
  exiger(x, `${quoi} n°${rang} introuvable.`, 'reference');
  exiger(String(x[champ] ?? '') === String(libelleAttendu ?? ''),
    `${quoi} n°${rang} s'appelle « ${x[champ] ?? ''} », pas « ${libelleAttendu} » : relis la liste avant de la modifier.`, 'reference');
  return x;
}

/* --- ecrire un champ --------------------------------------------------------- */

/* `applyField` de l'app, pour une valeur deja typee. `chemin` est le chemin
   par rangs de l'app (comptes.2.cash.0.montant). */
export function ecrireChamp(N, chemin, valeur, champ = chemin) {
  const st = N.Store.state;
  if (/\.part$/.test(chemin) && valeur !== '' && valeur !== null && !N.partEstValide(valeur)) {
    refuser(`${champ} : une part se donne entre 0 et 100.`, 'valeur');
  }
  const aff = /^comptes\.(\d+)\.cash\.(\d+)\.affectation$/.exec(chemin);
  if (aff) {
    const c = st.comptes[+aff[1]];
    if (c && (c.cash || []).some((e, j) => j !== +aff[2] && e.affectation === valeur)) {
      refuser('Une autre part de ce compte porte déjà cette affectation.', 'valeur');
    }
  }
  if (typeof valeur === 'boolean') { N.setPath(chemin, valeur); return; }
  if (typeof valeur === 'number') {
    if (!N.nombreValide(valeur, N.genreDuChemin(chemin))) refuser(`${champ} : valeur hors des bornes admises par l'application.`, 'valeur');
    const suivi = N.dateQuiSuit(chemin);
    const avant = suivi || chemin === 'meta.objective' ? N.getPath(chemin) : undefined;
    N.setPath(chemin, valeur);
    if (suivi && N.montantChange(avant, N.getPath(chemin))) N.setPath(suivi.chemin, N.dateApresChangement(suivi.genre));
    if (chemin === 'meta.objective') N.suivreCibleObjectif(avant, N.getPath(chemin));
    return;
  }
  if (valeur === null || valeur === '') {
    const suivi = N.dateQuiSuit(chemin);
    const avant = suivi || chemin === 'meta.objective' ? N.getPath(chemin) : undefined;
    N.setPath(chemin, '');
    if (suivi && N.montantChange(avant, N.getPath(chemin))) N.setPath(suivi.chemin, N.dateApresChangement(suivi.genre));
    if (chemin === 'meta.objective') N.suivreCibleObjectif(avant, N.getPath(chemin));
    return;
  }
  const m = chemin.match(/^positions\.(\d+)\.isin$/);
  if (m) {
    const p = st.positions[+m[1]];
    const suivant = String(valeur).trim().toUpperCase();
    if (p && suivant !== (p.isin || '')) p.symbol = '';
    N.setPath(chemin, suivant);
    return;
  }
  N.setPath(chemin, String(valeur));
}

/* Les champs facultatifs d'un objet : seuls ceux que la demande porte. */
export const fournis = (args, cles) => cles.filter(k => args[k] !== undefined);

/* Une operation : son nom d'outil, son ecran, son schema, sa nature. */
export function operation(def) {
  exiger(/^[a-z_]+$/.test(def.nom), `nom d'opération invalide : ${def.nom}`);
  return { niveau: 'simple', ...def };
}

export { z, refuser, exiger };
