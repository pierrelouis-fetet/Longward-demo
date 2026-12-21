/* Les relations metier de l'etat, verifiees apres une annulation.

   Une annulation remet en place ce qu'un changement a ecrit ; entre-temps,
   l'app ou une autre IA a pu s'appuyer dessus (une position ajoutee au compte
   cree). Defaire le compte laisserait alors une position orpheline. On liste
   donc les references typees qui pointent dans le vide, avant et apres
   l'inversion : l'inversion est refusee si elle en cree une nouvelle.

   Liste explicite, et non recherche de l'identifiant partout dans l'etat :
   un identifiant peut figurer volontairement dans l'historique. Les
   references HISTORIQUES admises, jamais controlees : les montants des
   releves (`monthly[].v`, `parts`) par compte, le compte d'une vente ou d'un
   achat passe (`sales[].account`, `compteJournal`, `purchases[]`), qui
   survivent a la cloture du compte.

   LES CATEGORIES DE DEPENSES sont referencees par leur nom : les montants
   d'un mois (`budget.expenses[].v`) et leur memoire d'avant regroupement
   (`avantRegroupement.v`), les categories retirees de la saisie
   (`budget.retirees`), les regles apprises a l'import
   (`budget.reglesImport`, dont la cle, un libelle bancaire, ne s'ecrit
   jamais). Le total d'un mois ne somme que les categories de la liste
   (`expenseRowTotal`) : un montant dont la categorie disparait sortirait des
   totaux sans que rien ne le dise. */

const ids = t => new Set((Array.isArray(t) ? t : []).map(x => x && x.id).filter(Boolean));

export function referencesCassees(etat) {
  const e = etat || {};
  const comptes = ids(e.comptes);
  const anciens = ids(e.accounts);
  const etabs = ids(e.etabs);
  const societes = ids(e.societes);
  const dettes = new Set((e.etabs || []).flatMap(x => (x.dettes || []).map(d => d.id)).filter(Boolean));
  const personnes = ids(e.budget?.contributors);
  const casses = [];
  for (const p of e.positions || []) {
    if (p.account && !comptes.has(p.account) && !anciens.has(p.account)) casses.push(`position ${p.id} › compte ${p.account}`);
  }
  for (const c of e.comptes || []) {
    if (c.etabId && !etabs.has(c.etabId)) casses.push(`compte ${c.id} › établissement ${c.etabId}`);
    for (const l of c.lignes || []) if (l.societeId && !societes.has(l.societeId)) casses.push(`ligne ${l.id} › société ${l.societeId}`);
  }
  for (const x of e.etabs || []) {
    for (const d of x.dettes || []) if (d.bienId && !comptes.has(d.bienId)) casses.push(`crédit ${d.id} › bien ${d.bienId}`);
  }
  (e.budget?.income || []).forEach((r, i) => { if (r.bienId && !comptes.has(r.bienId)) casses.push(`revenu [${i}] › bien ${r.bienId}`); });
  (e.budget?.fixedCharges || []).forEach((c, i) => {
    if (c.bienId && !comptes.has(c.bienId)) casses.push(`charge [${i}] › bien ${c.bienId}`);
    if (c.creditId && !dettes.has(c.creditId)) casses.push(`charge [${i}] › crédit ${c.creditId}`);
    /* L'identifiant d'une personne est tire de son nom : il ne s'ecrit pas. */
    for (const k of Object.keys(c.shares || {})) if (!personnes.has(k)) casses.push(`charge [${i}] › part d’une personne retirée du partage`);
  });
  for (const [classe, id] of Object.entries(e.meta?.comptesParDefaut || {})) {
    if (id && !comptes.has(id)) casses.push(`compte par défaut (${classe}) › ${id}`);
  }
  /* Une liste de categories vide est remplacee par celle de l'app
     (`expenseCategories`), que l'etat ne porte pas : rien a controler. */
  const liste = e.budget?.categories;
  if (Array.isArray(liste) && liste.length) {
    const categories = new Set(liste);
    const montant = x => typeof x === 'number' ? x !== 0 : typeof x === 'string' && x.trim() !== '' && Number(x) !== 0;
    for (const r of e.budget?.expenses || []) {
      const mois = String(r?.month ?? '').slice(0, 7);
      for (const [cat, x] of Object.entries(r?.v || {})) if (montant(x) && !categories.has(cat)) casses.push(`dépenses de ${mois} › catégorie « ${cat} »`);
      for (const [cat, x] of Object.entries(r?.avantRegroupement?.v || {})) if (montant(x) && !categories.has(cat)) casses.push(`dépenses de ${mois} (détail gardé) › catégorie « ${cat} »`);
    }
    for (const cat of e.budget?.retirees || []) if (!categories.has(cat)) casses.push(`catégorie retirée « ${cat} »`);
    for (const cat of Object.values(e.budget?.reglesImport || {})) if (!categories.has(cat)) casses.push(`règle d’import › catégorie « ${cat} »`);
  }
  return casses;
}

/* Les references que `apres` casse et que `avant` ne cassait pas. */
export function nouvellesCassees(avant, apres) {
  const deja = new Set(referencesCassees(avant));
  return [...new Set(referencesCassees(apres))].filter(x => !deja.has(x));
}
