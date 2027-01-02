/* Les operations de l'ecran Budget et de l'Historique : depenses du mois,
   categories, revenus, charges fixes, personnes du partage, entrees et
   depenses exceptionnelles, releves mensuels.

   Les revenus et les charges fixes n'ont pas d'identifiant dans l'app : ils
   se designent par leur rang ET leur libelle, que list_editable_objects
   donne. Un libelle qui ne correspond plus au rang refuse l'operation (la
   liste a bouge depuis la lecture). */

import {
  z, Id, Texte, DateJ, DateOuVide, Mois, Nombre, Rang, operation, exiger,
  nombre, date, dateOuVide, texteNonVide, moisVersCle, parRang, compte,
} from '../aides.js';

const NOM_MAX = 30;
const Periode = z.enum(['semaine', 'mois', 'trimestre', 'semestre', 'an']);
const Parts = z.record(Id, Nombre.nullable()).describe('part théorique de chaque personne du partage (identifiant pers_… de list_editable_objects → montant ; null pour l’effacer)');

/* La ligne d'un mois de depenses, creee si besoin comme « Saisir ce mois »
   (app-08-actions-budget.js:95). */
function ligneDuMois(N, mois, creer) {
  const cle = moisVersCle(mois);
  const liste = N.Store.state.budget.expenses;
  let r = liste.find(x => x.month === cle);
  if (!r && creer) {
    liste.push({ month: cle, note: '', v: {} });
    liste.sort((a, b) => String(a.month).localeCompare(String(b.month)));
    r = liste.find(x => x.month === cle);
  }
  exiger(r, `Aucune dépense saisie pour ${mois}.`, 'reference');
  return r;
}

function categorieConnue(N, cat) {
  exiger(N.expenseCategories().includes(cat), `Catégorie inconnue : « ${cat} ». Ajoute-la d’abord (prepare_add_expense_category).`, 'valeur');
}

/* Les parts saisies, au format du formulaire (part_<id>). */
function partsSaisies(N, parts, montant, charge) {
  const ids = N.contributors().map(g => g.id);
  const v = {};
  for (const id of ids) {
    if (parts && id in parts) v[N.CLE_PART(id)] = parts[id] === null ? '' : parts[id];
    else if (charge && charge.shares && charge.shares[id] !== undefined) v[N.CLE_PART(id)] = charge.shares[id];
  }
  for (const id of Object.keys(parts || {})) exiger(ids.includes(id), 'Personne du partage inconnue : passe l’identifiant pers_… donné par list_editable_objects.', 'reference');
  const err = N.validerPartsSaisies(v, montant, ids);
  exiger(!err, err?.message || 'Parts refusées.', 'valeur');
  return { v, ids };
}

function bienOuVide(N, id) {
  if (!id) return null;
  const { c } = compte(N, id);
  exiger(N.estUnBien(N.typeCompte(c.type)), 'Ce compte n’est pas un bien.', 'valeur');
  return id;
}

function creditOuVide(N, id, sien = null) {
  if (!id) return null;
  const pris = new Set(N.Store.state.budget.fixedCharges.map(c => c.creditId).filter(x => x && x !== sien));
  exiger(N.creditsEnCours().lignes.some(c => c.id === id), 'Ce crédit n’existe pas ou n’est plus en cours.', 'reference');
  exiger(!pris.has(id), 'Une autre charge rembourse déjà ce crédit.', 'valeur');
  return id;
}

export const OPERATIONS_BUDGET = [

  operation({
    nom: 'set_month_expenses',
    titre: 'Saisir les dépenses d’un mois',
    ecran: 'Budget › Dépenses › mois › saisie',
    source: 'app-10-formulaire-generique.js:66 (ecrireDepensesMois), :374 (saisie)',
    description: 'Enregistre les dépenses d’un mois par catégorie. Mode « remplacer » (comme la fenêtre de saisie) : les montants donnés deviennent ceux du mois, les autres catégories sont vidées. Mode « completer » : seules les catégories données changent (0 ou null vide une catégorie). La note du mois peut être posée.',
    /* Remplacer un mois, meme sans en vider une categorie, efface ses montants d'avant. */
    niveau: args => (args.mode === 'remplacer' ? 'renforce' : 'simple'),
    entree: z.object({
      mois: Mois, montants: z.record(Texte(40), Nombre.nullable()).default({}),
      mode: z.enum(['remplacer', 'completer']).default('completer'),
      note: Texte(2000).optional(),
    }).strict(),
    executer(N, a) {
      /* « remplacer » sans aucun montant viderait le mois sans le dire : un
         effacement se demande par clear_month_expenses. */
      exiger(a.mode !== 'remplacer' || Object.keys(a.montants).length, 'Le mode « remplacer » demande les montants du mois ; pour le vider, utilise prepare_clear_month_expenses.', 'valeur');
      const r = ligneDuMois(N, a.mois, true);
      const v = a.mode === 'remplacer' ? {} : { ...(r.v || {}) };
      for (const [cat, m] of Object.entries(a.montants)) {
        if (a.mode === 'completer' && (m === null || m === 0) && !(cat in v)) continue;
        categorieConnue(N, cat);
        if (m === null || m === 0) { delete v[cat]; continue; }
        nombre(N, m, 'signe', `Montant « ${cat} »`);
        exiger(!N.categorieRetiree(cat) || N.num(r.v?.[cat]), `La catégorie « ${cat} » est retirée de la saisie : reprends-la d’abord (prepare_restore_expense_category).`, 'valeur');
        v[cat] = N.round2(m);
      }
      exiger(Object.keys(a.montants).length || a.note !== undefined, 'Rien à enregistrer.', 'valeur');
      r.v = v;
      if (a.note !== undefined) r.note = String(a.note);
      return { resume: `Dépenses de ${a.mois} enregistrées` };
    },
  }),

  operation({
    nom: 'clear_month_expenses',
    titre: 'Effacer les dépenses d’un mois',
    ecran: 'Budget › Dépenses › mois › « Effacer » / « ✕ »',
    source: 'app-08-actions-budget.js:229 (del-expense-month), store-03:1298 (clearMonthRow)',
    description: 'Vide un mois de dépenses (la ligne reste, vide ; `garder_note` garde sa note). Une ligne hors calendrier est supprimée.',
    niveau: 'renforce',
    entree: z.object({ mois: Mois, garder_note: z.boolean().default(false) }).strict(),
    executer(N, a) {
      const lignes = N.Store.state.budget.expenses;
      const index = lignes.findIndex(x => x.month === moisVersCle(a.mois));
      exiger(index >= 0, `Aucune dépense saisie pour ${a.mois}.`, 'reference');
      const ligne = lignes[index];
      if (a.garder_note || N.isCalendarMonth(ligne.month)) {
        if (a.garder_note) ligne.v = {}; else N.clearMonthRow(ligne, 'note');
        delete ligne.avantRegroupement;
      } else lignes.splice(index, 1);
      return { resume: `Dépenses de ${a.mois} effacées` };
    },
  }),

  operation({
    nom: 'set_monthly_spending_goal',
    titre: 'Objectif de dépenses mensuel',
    ecran: 'Budget › « Objectif de dépenses »',
    source: 'app-08-actions-budget.js:77 (regler-objectif-depenses)',
    description: 'Fixe le plafond de dépenses mensuel (0 le retire).',
    entree: z.object({ montant: Nombre }).strict(),
    executer(N, a) {
      nombre(N, a.montant, 'montant', 'Objectif');
      N.Store.state.budget.monthlyTarget = Math.max(0, a.montant);
      return { resume: a.montant > 0 ? 'Objectif de dépenses fixé' : 'Objectif de dépenses retiré' };
    },
  }),

  operation({
    nom: 'add_expense_category',
    titre: 'Ajouter une catégorie de dépenses',
    ecran: 'Budget › Catégories › « Nouvelle catégorie »',
    source: 'store-04-calculs-2.js:1580 (addExpenseCategory)',
    description: 'Ajoute une catégorie de dépenses, vide sur tous les mois.',
    entree: z.object({ nom: Texte(NOM_MAX) }).strict(),
    executer(N, a) {
      const nom = texteNonVide(a.nom, 'Nom de la catégorie', NOM_MAX);
      exiger(N.addExpenseCategory(nom), 'Cette catégorie existe déjà.', 'valeur');
      return { resume: `Catégorie « ${nom} » ajoutée` };
    },
  }),

  operation({
    nom: 'rename_expense_category',
    titre: 'Renommer une catégorie',
    ecran: 'Budget › Catégories › nom',
    source: 'store-04-calculs-2.js:1591 (renameExpenseCategory)',
    description: 'Renomme une catégorie ; ses montants, son retrait éventuel et les règles d’import la suivent.',
    entree: z.object({ nom: Texte(NOM_MAX), nouveau_nom: Texte(NOM_MAX) }).strict(),
    executer(N, a) {
      categorieConnue(N, a.nom);
      const nouveau = texteNonVide(a.nouveau_nom, 'Nouveau nom', NOM_MAX);
      exiger(N.renameExpenseCategory(a.nom, nouveau), 'Renommage impossible : nom identique ou déjà pris.', 'valeur');
      return { resume: `Catégorie « ${a.nom} » renommée « ${nouveau} »` };
    },
  }),

  operation({
    nom: 'move_expense_category',
    titre: 'Déplacer une catégorie',
    ecran: 'Budget › Catégories › « Monter » / « Descendre »',
    source: 'store-04-calculs-2.js:1375 (deplacerCategorie)',
    description: 'Monte ou descend une catégorie dans la liste (ordre des colonnes).',
    entree: z.object({ nom: Texte(NOM_MAX), sens: z.enum(['monter', 'descendre']), pas: z.number().int().min(1).max(50).default(1) }).strict(),
    executer(N, a) {
      categorieConnue(N, a.nom);
      let n = 0;
      for (let k = 0; k < a.pas; k++) if (N.deplacerCategorie(a.nom, a.sens === 'monter' ? -1 : 1)) n++;
      exiger(n, 'La catégorie est déjà à ce bout de la liste.', 'sans_effet');
      return { resume: `Catégorie « ${a.nom} » déplacée` };
    },
  }),

  operation({
    nom: 'retire_expense_category',
    titre: 'Retirer une catégorie de la saisie',
    ecran: 'Budget › Catégories › « Retirer »',
    source: 'store-04-calculs-2.js:1413 (retirerCategorie)',
    description: 'Retire une catégorie de la saisie du mois ; ses montants passés restent dans l’historique.',
    entree: z.object({ nom: Texte(NOM_MAX) }).strict(),
    executer(N, a) {
      categorieConnue(N, a.nom);
      exiger(N.retirerCategorie(a.nom), 'Cette catégorie est déjà retirée.', 'sans_effet');
      return { resume: `Catégorie « ${a.nom} » retirée de la saisie` };
    },
  }),

  operation({
    nom: 'restore_expense_category',
    titre: 'Reprendre une catégorie',
    ecran: 'Budget › Catégories › « Reprendre »',
    source: 'store-04-calculs-2.js:1421 (reprendreCategorie)',
    description: 'Remet une catégorie retirée dans la saisie.',
    entree: z.object({ nom: Texte(NOM_MAX) }).strict(),
    executer(N, a) {
      exiger(N.reprendreCategorie(a.nom), 'Cette catégorie n’est pas retirée.', 'sans_effet');
      return { resume: `Catégorie « ${a.nom} » reprise` };
    },
  }),

  operation({
    nom: 'delete_expense_category',
    titre: 'Supprimer une catégorie',
    ecran: 'Budget › Catégories › « Supprimer la colonne »',
    source: 'app-08-actions-budget.js:199 (del-category), store-04:1620 (removeExpenseCategory)',
    description: 'Supprime une catégorie et efface ses montants de tous les mois (les totaux baissent d’autant).',
    niveau: 'renforce',
    entree: z.object({ nom: Texte(NOM_MAX) }).strict(),
    executer(N, a) {
      categorieConnue(N, a.nom);
      exiger(N.removeExpenseCategory(a.nom), 'Suppression impossible.', 'valeur');
      return { resume: `Catégorie « ${a.nom} » supprimée` };
    },
  }),

  operation({
    nom: 'set_expense_detail',
    titre: 'Une seule case, ou le détail par catégorie',
    ecran: 'Budget › saisie › « Une seule case » / « Remettre le détail »',
    source: 'app-10-formulaire-generique.js:95 (nePlusDetaillerPartout), :127 (remettreLeDetail)',
    description: '« une_seule_case » : une seule catégorie reste à remplir, et le mois donné (par défaut le mois en cours) regroupe ses montants sur elle. « detail » : les catégories reviennent et les mois regroupés retrouvent leur détail.',
    niveau: 'renforce',
    entree: z.object({ mode: z.enum(['une_seule_case', 'detail']), mois: Mois.optional() }).strict(),
    executer(N, a) {
      if (a.mode === 'detail') {
        exiger(!a.mois, '`mois` ne vaut que pour « une_seule_case ».', 'valeur');
        const fait = N.reprendreLeDetail();
        exiger(fait.categories || fait.mois, 'Le détail est déjà en place.', 'sans_effet');
        return { resume: 'Détail des dépenses remis' };
      }
      const cle = a.mois ? moisVersCle(a.mois) : N.todayISO().slice(0, 7) + '-01';
      const ligne = N.Store.state.budget.expenses.find(r => r.month === cle) || null;
      const garde = N.neePlusDetailler();
      if (ligne) N.regrouperMois(ligne, garde);
      return { resume: `Une seule case de dépenses (« ${garde} »)` };
    },
  }),

  operation({
    nom: 'add_income',
    titre: 'Ajouter un revenu',
    ecran: 'Budget › Revenus › « Ajouter » (et « loyer » d’un bien)',
    source: 'app-08-actions-budget.js:538 (add-income), app-08-actions-comptes.js:1687 (ajouter-loyer)',
    description: 'Ajoute une source de revenu récurrente (salaire, loyer d’un bien…), avec sa périodicité.',
    entree: z.object({ libelle: Texte(NOM_MAX), montant: Nombre, periode: Periode.default('mois'), estime: z.boolean().default(false), bien_id: Id.optional() }).strict(),
    executer(N, a) {
      const label = texteNonVide(a.libelle, 'Source', NOM_MAX);
      nombre(N, a.montant, 'signe', 'Montant');
      const r = { label, amount: a.montant, period: a.periode, ...(a.estime ? { estime: true } : {}) };
      if (a.bien_id) { exiger(a.montant > 0, 'Un loyer est positif.', 'valeur'); r.bienId = bienOuVide(N, a.bien_id); }
      N.Store.state.budget.income.push(r);
      return { resume: `Revenu « ${label} » ajouté` };
    },
  }),

  operation({
    nom: 'update_income',
    titre: 'Modifier un revenu',
    ecran: 'Budget › Revenus › ligne',
    source: 'app-08-actions-budget.js:598 (edit-income), :62 (revenu-estime)',
    description: 'Corrige une source de revenu (désignée par son rang et son libellé actuel).',
    entree: z.object({ rang: Rang, libelle_actuel: Texte(200), libelle: Texte(NOM_MAX).optional(), montant: Nombre.optional(), periode: Periode.optional(), estime: z.boolean().optional(), bien_id: z.union([Id, z.literal('')]).optional() }).strict(),
    executer(N, a) {
      const r = parRang(N.Store.state.budget.income, a.rang, a.libelle_actuel, 'label', 'Revenu');
      if (a.libelle !== undefined) r.label = texteNonVide(a.libelle, 'Source', NOM_MAX);
      if (a.montant !== undefined) r.amount = nombre(N, a.montant, 'signe', 'Montant');
      if (a.periode !== undefined) r.period = a.periode;
      if (a.estime !== undefined) r.estime = a.estime;
      if (a.bien_id !== undefined) r.bienId = bienOuVide(N, a.bien_id);
      return { resume: `Revenu « ${r.label} » modifié` };
    },
  }),

  operation({
    nom: 'remove_income',
    titre: 'Supprimer un revenu',
    ecran: 'Budget › Revenus › « Supprimer cette source »',
    source: 'app-08-actions-budget.js:626 et :641 (del-income)',
    description: 'Supprime une source de revenu (rang et libellé actuel).',
    niveau: 'renforce',
    entree: z.object({ rang: Rang, libelle_actuel: Texte(200) }).strict(),
    executer(N, a) {
      const r = parRang(N.Store.state.budget.income, a.rang, a.libelle_actuel, 'label', 'Revenu');
      N.Store.state.budget.income.splice(a.rang, 1);
      return { resume: `Revenu « ${r.label} » supprimé` };
    },
  }),

  operation({
    nom: 'add_fixed_charge',
    titre: 'Ajouter une charge fixe',
    ecran: 'Budget › Charges fixes › « Nouvelle charge fixe »',
    source: 'app-08-actions-budget.js:352 (add-charge)',
    description: 'Ajoute une charge fixe (loyer, assurance, abonnement, mensualité d’un crédit…), saisie telle qu’elle est facturée, avec son organisme, son échéance, son lien à un crédit ou à un bien, et le partage entre personnes.',
    entree: z.object({
      libelle: Texte(NOM_MAX), montant: Nombre, periode: Periode.default('mois'), organisme: Texte(60).optional(),
      echeance_le: DateOuVide.optional(), credit_id: Id.optional(), bien_id: Id.optional(), parts: Parts.optional(),
    }).strict(),
    executer(N, a) {
      const label = texteNonVide(a.libelle, 'Poste', NOM_MAX);
      nombre(N, a.montant, 'signe', 'Montant');
      const { v, ids } = partsSaisies(N, a.parts, a.montant, null);
      const posee = { label, amount: a.montant, period: a.periode, provider: a.organisme || '', shares: {},
        echeanceLe: dateOuVide(N, a.echeance_le, 'Prochaine échéance') || '', creditId: creditOuVide(N, a.credit_id), bienId: bienOuVide(N, a.bien_id) };
      N.ecrirePartsSaisies(posee, v, ids);
      N.Store.state.budget.fixedCharges.push(posee);
      return { resume: `Charge fixe « ${label} » ajoutée` };
    },
  }),

  operation({
    nom: 'update_fixed_charge',
    titre: 'Modifier une charge fixe',
    ecran: 'Budget › Charges fixes › ligne',
    source: 'app-08-actions-budget.js:403 (edit-charge)',
    description: 'Corrige une charge fixe (désignée par son rang et son libellé actuel).',
    entree: z.object({
      rang: Rang, libelle_actuel: Texte(200), libelle: Texte(NOM_MAX).optional(), montant: Nombre.optional(), periode: Periode.optional(),
      organisme: Texte(60).optional(), echeance_le: DateOuVide.optional(), credit_id: z.union([Id, z.literal('')]).optional(),
      bien_id: z.union([Id, z.literal('')]).optional(), parts: Parts.optional(),
    }).strict(),
    executer(N, a) {
      const c = parRang(N.Store.state.budget.fixedCharges, a.rang, a.libelle_actuel, 'label', 'Charge fixe');
      const montant = a.montant !== undefined ? nombre(N, a.montant, 'signe', 'Montant') : c.amount;
      const { v, ids } = partsSaisies(N, a.parts, montant, c);
      if (a.libelle !== undefined) c.label = texteNonVide(a.libelle, 'Poste', NOM_MAX);
      c.amount = montant;
      if (a.periode !== undefined) c.period = a.periode;
      if (a.organisme !== undefined) c.provider = a.organisme;
      if (a.echeance_le !== undefined) c.echeanceLe = dateOuVide(N, a.echeance_le, 'Prochaine échéance') || '';
      N.ecrirePartsSaisies(c, v, ids);
      if (a.credit_id !== undefined) c.creditId = creditOuVide(N, a.credit_id, c.creditId);
      if (a.bien_id !== undefined) c.bienId = bienOuVide(N, a.bien_id);
      return { resume: `Charge fixe « ${c.label} » modifiée` };
    },
  }),

  operation({
    nom: 'remove_fixed_charge',
    titre: 'Supprimer une charge fixe',
    ecran: 'Budget › Charges fixes › « Supprimer cette charge »',
    source: 'app-08-actions-budget.js:451 (edit-charge, supprimer)',
    description: 'Supprime une charge fixe (rang et libellé actuel).',
    niveau: 'renforce',
    entree: z.object({ rang: Rang, libelle_actuel: Texte(200) }).strict(),
    executer(N, a) {
      const c = parRang(N.Store.state.budget.fixedCharges, a.rang, a.libelle_actuel, 'label', 'Charge fixe');
      N.Store.state.budget.fixedCharges.splice(a.rang, 1);
      return { resume: `Charge fixe « ${c.label} » supprimée` };
    },
  }),

  /* Ajouter ou renommer une personne du partage restent dans l'app : la
     reponse (« deja declaree », « sans effet », suffixe de l'identifiant
     tire du nom) laisserait l'IA deviner le nom des personnes, qu'elle ne
     voit que sous un alias. Le retrait et les parts se font par alias. */
  operation({
    nom: 'remove_household_member',
    titre: 'Retirer une personne du partage',
    ecran: 'Budget › Partage › personne › « Retirer »',
    source: 'app-08-actions-budget.js:494 (editer-personne), store-04:969 (retirerPersonne)',
    description: 'Retire une personne du partage (identifiant pers_… de list_editable_objects), avec ou sans ses parts sur les charges. Ajouter ou renommer une personne se fait dans l’app.',
    entree: z.object({ personne_id: Id, effacer_parts: z.boolean().default(true) }).strict(),
    niveau: 'renforce',
    executer(N, a) {
      const g = N.contributors().find(x => x.id === a.personne_id);
      exiger(g, 'Personne introuvable : passe l’identifiant pers_… donné par list_editable_objects.', 'reference');
      N.retirerPersonne(g.id, { effacerParts: !!a.effacer_parts });
      return { resume: 'Personne retirée du partage' };
    },
  }),

  operation({
    nom: 'add_one_off_flow',
    titre: 'Entrée ou dépense exceptionnelle',
    ecran: 'Budget › « Entrée exceptionnelle » / « Dépense exceptionnelle »',
    source: 'app-08-actions-budget.js:262 (ajouter-apport)',
    description: 'Note une entrée (héritage, prime, vente) ou une dépense exceptionnelle (voiture, travaux) ; aucun solde ne bouge, cela explique l’évolution du patrimoine.',
    entree: z.object({ sens: z.enum(['entree', 'sortie']), libelle: Texte(NOM_MAX), montant: Nombre, date: DateJ, note: Texte(500).optional() }).strict(),
    executer(N, a, ctx) {
      const libelle = texteNonVide(a.libelle, 'Libellé', NOM_MAX);
      nombre(N, a.montant, 'montant', 'Montant');
      exiger(a.montant > 0, 'Le montant est positif ; `sens` dit s’il entre ou sort.', 'valeur');
      const id = ctx.nouvelId('a');
      N.APPORTS().push({ id, libelle, montant: a.sens === 'sortie' ? -Math.abs(a.montant) : Math.abs(a.montant), date: date(N, a.date, 'Date'), note: a.note || '' });
      return { resume: `${a.sens === 'sortie' ? 'Dépense' : 'Entrée'} exceptionnelle « ${libelle} » notée`, cree: { flux_id: id } };
    },
  }),

  operation({
    nom: 'update_one_off_flow',
    titre: 'Modifier ou supprimer un flux exceptionnel',
    ecran: 'Budget › flux exceptionnel › « Modifier » / « Supprimer cette ligne »',
    source: 'app-08-actions-budget.js:302 (editer-apport)',
    description: 'Corrige une entrée ou une dépense exceptionnelle, ou la supprime (`supprimer`).',
    entree: z.object({ flux_id: Id, sens: z.enum(['entree', 'sortie']).optional(), libelle: Texte(NOM_MAX).optional(), montant: Nombre.optional(), date: DateJ.optional(), note: Texte(500).optional(), supprimer: z.boolean().default(false) }).strict(),
    niveau: args => (args.supprimer ? 'renforce' : 'simple'),
    executer(N, a) {
      const liste = N.APPORTS();
      const i = liste.findIndex(x => x.id === a.flux_id);
      exiger(i >= 0, `Flux exceptionnel introuvable : ${a.flux_id}.`, 'reference');
      const x = liste[i];
      if (a.supprimer) { liste.splice(i, 1); return { resume: `Flux « ${x.libelle} » supprimé` }; }
      const sortie = a.sens ? a.sens === 'sortie' : N.num(x.montant) < 0;
      const m = a.montant !== undefined ? nombre(N, a.montant, 'montant', 'Montant') : Math.abs(N.num(x.montant));
      if (a.libelle !== undefined) x.libelle = texteNonVide(a.libelle, 'Libellé', NOM_MAX);
      x.montant = sortie ? -Math.abs(m) : Math.abs(m);
      if (a.date !== undefined) x.date = date(N, a.date, 'Date');
      if (a.note !== undefined) x.note = a.note;
      return { resume: `Flux « ${x.libelle} » modifié` };
    },
  }),

  operation({
    nom: 'set_monthly_statement',
    titre: 'Saisir un relevé mensuel',
    ecran: 'Historique › relevé du mois (photo du patrimoine)',
    source: 'app-10-formulaire-generique.js:480 (appliquerReleve), :879 (enregistrer), :466 (indexReleve)',
    description: 'Enregistre le relevé d’un mois : la valeur de chaque compte à cette date (null retire un compte du relevé), les dettes, le commentaire. Le relevé du mois est créé s’il n’existe pas ; la ventilation par poche est recalculée et la date de photo posée, comme dans l’app.',
    entree: z.object({
      releve: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/, 'AAAA-MM ou AAAA-MM-JJ').describe('AAAA-MM pour le relevé de ce mois, ou la date exacte d’un relevé existant'),
      montants: z.record(Id, Nombre.nullable()).default({}), dettes: Nombre.nullable().optional(), commentaire: Texte(2000).optional(),
    }).strict(),
    executer(N, a) {
      const st = N.Store.state;
      let r;
      if (a.releve.length === 7) {
        const cle = moisVersCle(a.releve);
        r = st.monthly.find(x => x.date === cle);
        if (!r) { st.monthly.push({ date: cle, comment: '', v: {} }); st.monthly.sort((x, y) => String(x.date).localeCompare(String(y.date))); r = st.monthly.find(x => x.date === cle); }
      } else {
        r = st.monthly.find(x => x.date === a.releve);
        exiger(r, `Aucun relevé à la date ${a.releve}.`, 'reference');
      }
      const v = { ...(r.v || {}) };
      for (const [id, m] of Object.entries(a.montants)) {
        exiger(N.compteById(id) || st.accounts.some(x => x.id === id), `Compte inconnu : ${id}.`, 'reference');
        if (m === null) { delete v[id]; continue; }
        v[id] = N.round2(nombre(N, m, 'signe', `Montant du compte ${id}`));
      }
      const dettes = a.dettes === undefined ? r.dettes : (a.dettes === null ? '' : nombre(N, a.dettes, 'montant', 'Dettes'));
      exiger(Object.keys(v).length || N.estDeclare(dettes), 'Un relevé vide ne s’enregistre pas.', 'valeur');
      r.v = v;
      r.comment = a.commentaire !== undefined ? a.commentaire : (r.comment || '');
      r.dettes = N.round2(N.num(dettes));
      r.parts = N.partsDuReleve(v);
      r.clotureLe = N.todayISO();
      delete r.poches;
      /* Le connecteur ne prend pas de photo du gain : celle qu'un releve pris
         dans l'app a gardee reste, sauf si cette correction vide le releve. */
      N.noterGainDuReleve(r);
      return { resume: `Relevé du ${r.date} enregistré` };
    },
  }),

  operation({
    nom: 'clear_monthly_statement',
    titre: 'Effacer un relevé',
    ecran: 'Historique › relevé › « Effacer » / « Supprimer la ligne »',
    source: 'app-10-formulaire-generique.js:520 (viderOuSupprimerMois)',
    description: 'Vide les montants d’un relevé du calendrier (il quitte le journal) ou supprime une ligne hors calendrier.',
    niveau: 'renforce',
    entree: z.object({ date: DateJ }).strict(),
    executer(N, a) {
      const st = N.Store.state;
      const index = st.monthly.findIndex(x => x.date === a.date);
      exiger(index >= 0, `Aucun relevé à la date ${a.date}.`, 'reference');
      if (N.isCalendarMonth(st.monthly[index].date)) N.clearMonthRow(st.monthly[index], 'comment');
      else st.monthly.splice(index, 1);
      return { resume: `Relevé du ${a.date} effacé` };
    },
  }),
];
