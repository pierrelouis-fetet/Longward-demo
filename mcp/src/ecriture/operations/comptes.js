/* Les operations de l'ecran Actifs : comptes, etablissements, parts de cash,
   placements et biens, credits.

   Chaque operation reprend l'action de l'app qu'elle remplace (le fichier et
   la ligne sont donnes dans `source`) : memes refus, memes champs ecrits, et
   les fonctions du store quand l'action en appelle une. */

import {
  z, Id, Texte, DateJ, DateOuVide, Nombre, operation, refuser, exiger,
  nombre, nombreOuVide, date, dateOuVide, texteNonVide, compte, etab, credit, ligne, position,
  partDeCash, ecrireChamp,
} from '../aides.js';

const NOM_MAX = 30;
const Affectation = z.enum(['courant', 'precaution', 'projet', 'investir']);
const Poche = z.enum(['cash', 'bourse', 'pe']);

/* Le slug d'un nouvel etablissement, comme l'app (app-08-actions-comptes.js:250). */
function nouvelEtab(N, nom) {
  const propre = texteNonVide(nom, 'Nom de l’établissement', 60);
  const slug = propre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'etab';
  let id = 'e_' + slug, n = 2;
  while (N.etabById(id)) id = 'e_' + slug + (n++);
  N.Store.state.etabs.push({ id, nom: propre, notes: '', dettes: [] });
  return id;
}

const typeChoisi = (N, id) => {
  const t = N.typesCompteChoix().find(x => x.id === id);
  exiger(t, `Type de compte inconnu : ${id}. Types possibles : ${N.typesCompteChoix().map(x => x.id).join(', ')}.`, 'valeur');
  return N.typeCompte(id);
};

/* Les champs d'un placement (champsPlacement, app-07) sous leur nom d'outil. */
const ChampsPlacement = {
  libelle: Texte(NOM_MAX).optional(),
  valeur: Nombre.optional().describe('valeur actuelle, dans la devise de l’app'),
  prix_de_revient: Nombre.nullable().optional().describe('montant investi ; null pour l’effacer'),
  date_acquisition: DateOuVide.optional(),
  parts: Nombre.nullable().optional(),
  estime_le: DateOuVide.optional().describe('date de la valeur. Par défaut, comme dans l’app : à la création, le jour même pour une valeur qui se date ; '
    + 'à une modification, le jour même pour une estimation, mais la VL d’un fonds non coté ou la valeur d’un support de contrat '
    + 'changée sans sa date devient non datée et revient dans « À mettre à jour ». Passe la date que porte la valeur '
    + '(celle de la VL, du relevé ou de la valorisation affichée) ; si la source n’en montre aucune, demande-la au propriétaire'),
  vl_periode: z.enum(['mois', 'trimestre', 'semestre', 'an']).optional(),
  taux: Nombre.nullable().optional(),
  echeance: DateOuVide.optional(),
  statut: z.enum(['encours', 'retard', 'defaut', 'rembourse']).optional(),
  projet: z.boolean().optional(),
  projet_le: DateOuVide.optional(),
};

/* A l'ajout, la date de la valeur se pre-remplit du jour, comme le formulaire
   de l'app (champsPlacement), et seulement pour un type dont la valeur se
   date : estimee ou detenue en direct, a VL, relevee sur un contrat, au prix
   de retrait (les predicats `datee` de l'app, lus sur les memes drapeaux). */
const seDate = t => !!t && !!(t.estimee || t.direct || t.vl || t.melange || t.prixRetrait);
const avecDateDuJour = (N, t, a) => (a.estime_le === undefined && seDate(t) ? { ...a, estime_le: N.todayISO() } : a);

/* La saisie au format du formulaire de l'app, pour `litPlacement`. Seuls les
   champs fournis y figurent : un champ absent garde sa valeur. */
function saisiePlacement(N, a, base = {}) {
  const v = {
    libelle: a.libelle !== undefined ? texteNonVide(a.libelle, 'Nom', NOM_MAX) : base.libelle,
    valeur: a.valeur !== undefined ? nombre(N, a.valeur, 'montant', 'Valeur') : base.valeur,
    prixDeRevient: a.prix_de_revient !== undefined ? (a.prix_de_revient === null ? '' : nombre(N, a.prix_de_revient, 'montant', 'Prix de revient'))
      : (base.prixDeRevient ?? ''),
    dateAcquisition: a.date_acquisition !== undefined ? dateOuVide(N, a.date_acquisition, 'Date d’acquisition') : (base.dateAcquisition || ''),
  };
  if (a.parts !== undefined) v.parts = a.parts === null ? '' : nombre(N, a.parts, 'quantite', 'Parts');
  if (a.estime_le !== undefined || a.valeur !== undefined) v.estimeLe = a.estime_le !== undefined ? dateOuVide(N, a.estime_le, 'Date de la valeur') : (base.estimeLe || '');
  if (a.vl_periode !== undefined) v.vlPeriode = a.vl_periode;
  if (a.taux !== undefined) v.taux = a.taux === null ? '' : nombre(N, a.taux, 'taux', 'Taux');
  if (a.echeance !== undefined) v.echeance = dateOuVide(N, a.echeance, 'Échéance');
  if (a.statut !== undefined) v.statut = a.statut;
  if (a.projet !== undefined) v.projet = a.projet;
  if (a.projet_le !== undefined) v.projetLe = dateOuVide(N, a.projet_le, 'Date du projet');
  exiger(v.libelle, 'Nom du placement obligatoire.', 'valeur');
  return v;
}

/* Les bornes que le formulaire d'un credit impose par genre (askForm) :
   validerCreditSaisi ne regarde que les signes et la coherence. */
function bornesCredit(N, v) {
  const genres = { montant: 'montant', initial: 'montant', mensualite: 'flux', taux: 'taux', tauxAssurance: 'taux' };
  for (const [k, g] of Object.entries(genres)) {
    if (N.estDeclare(v[k])) nombre(N, Number(v[k]), g, { montant: 'Restant dû', initial: 'Montant emprunté', mensualite: 'Mensualité', taux: 'Taux', tauxAssurance: 'Taux d’assurance' }[k]);
  }
}

export const OPERATIONS_COMPTES = [

  operation({
    nom: 'create_account',
    titre: 'Ajouter un compte',
    ecran: 'Actifs › « + Ajouter un compte »',
    source: 'app-08-actions-comptes.js:414 (ajouter-compte)',
    description: 'Crée un compte (courant, livret, PEA, CTO, assurance-vie, bien immobilier, placement…) chez un établissement existant ou nouveau. '
      + 'Un compte de liquidités ou de titres reçoit une part de cash ; un bien ou un placement détenu chez un tiers reçoit sa ligne initiale. '
      + 'Les titres cotés s’ajoutent ensuite avec prepare_add_position, un crédit avec prepare_add_credit.',
    entree: z.object({
      type: Id.optional().describe('identifiant du type (courant, livret, pel, pea, cto, av, per, immo, crowdfunding…) ; voir list_editable_objects'),
      type_perso: z.object({ libelle: Texte(40), poche: Poche }).strict().optional().describe('à la place de `type` : un type personnalisé (créé s’il n’existe pas)'),
      libelle: Texte(NOM_MAX).optional(),
      etablissement_id: Id.optional(),
      nouvel_etablissement: Texte(60).optional().describe('nom d’un établissement à créer ; répété dans un même changement, il ne se crée qu’une fois'),
      ouvert_le: DateOuVide.optional(),
      debloque_le: DateOuVide.optional(),
      cash: z.array(z.object({ montant: Nombre, affectation: Affectation }).strict()).max(4).optional()
        .describe('parts de cash initiales (comptes qui portent des liquidités)'),
      apport: Nombre.nullable().optional().describe('apport personnel d’un bien'),
      ligne_initiale: z.object({
        ...ChampsPlacement,
        prix_achat: Nombre.optional(), frais_acquisition: Nombre.optional(), travaux_initiaux: Nombre.optional(),
        usage: z.enum(['locative', 'principale', 'secondaire']).optional(),
        part: Nombre.optional().describe('quote-part détenue, 0 à 100'),
      }).strict().optional().describe('bien ou placement détenu chez un tiers : sa ligne'),
    }).strict(),
    executer(N, a, ctx) {
      exiger(!!a.type !== !!a.type_perso, 'Donne soit `type`, soit `type_perso`.', 'valeur');
      const typeId = a.type_perso ? N.creerTypePerso(texteNonVide(a.type_perso.libelle, 'Nom du type', 40), a.type_perso.poche) : a.type;
      const t = typeChoisi(N, typeId);
      exiger(!t.interne, 'Les espèces existent déjà pour tout le monde : mets leur montant à jour plutôt que d’en créer un compte.', 'valeur');
      let etabId = null;
      if (!t.sansEtab) {
        exiger(!!a.etablissement_id !== !!a.nouvel_etablissement, 'Donne soit `etablissement_id`, soit `nouvel_etablissement`.', 'valeur');
        if (a.etablissement_id) {
          exiger(!N.estDetenuEnDirect(t), 'Un bien détenu en direct a son propre contenant : donne `nouvel_etablissement`.', 'valeur');
          etab(N, a.etablissement_id);
          exiger(N.etablissementAccepte(a.etablissement_id, t.id), `${t.label} ne se tient pas chez cet établissement, qui porte des comptes d’une autre nature.`, 'valeur');
          etabId = a.etablissement_id;
        }
      } else exiger(!a.etablissement_id && !a.nouvel_etablissement, 'Ce type de compte n’a pas d’établissement.', 'valeur');
      const bien = N.estUnBien(t);
      const placementTiers = N.estActifTerminal(t) && !N.estDetenuEnDirect(t);
      const classeDuBien = t.classes.find(c => c !== 'liquidites') || 'nonCote';
      const cash = [], lignes = [];
      const li = a.ligne_initiale;
      /* Pour un bien ou un placement chez un tiers, le formulaire de l'app n'a
         qu'une date : l'acquisition de la ligne EST l'ouverture du compte.
         Les deux donnees et differentes : refus, plutot que d'en ignorer une. */
      let ouvertLe = dateOuVide(N, a.ouvert_le, 'Date d’ouverture') || '';
      if ((bien || placementTiers) && li && li.date_acquisition !== undefined) {
        const acquisition = dateOuVide(N, li.date_acquisition, 'Date d’acquisition') || '';
        exiger(!ouvertLe || !acquisition || ouvertLe === acquisition, 'Pour un bien ou un placement, la date d’acquisition est la date d’ouverture du compte : donne l’une des deux, ou la même.', 'valeur');
        ouvertLe = ouvertLe || acquisition;
      }
      if (placementTiers) {
        exiger(li && li.valeur !== undefined, 'Un placement se crée avec sa ligne initiale et sa valeur (`ligne_initiale`).', 'valeur');
        const v = saisiePlacement(N, avecDateDuJour(N, t,
          { libelle: li.libelle ?? a.libelle ?? a.nouvel_etablissement, ...li, date_acquisition: ouvertLe }));
        lignes.push(N.litPlacement(v, { id: ctx.nouvelId('l'), classe: classeDuBien }, t));
      } else if (bien) {
        exiger(li && li.valeur !== undefined, 'Un bien se crée avec sa valeur (`ligne_initiale.valeur`).', 'valeur');
        const l = {
          id: ctx.nouvelId('l'), classe: classeDuBien,
          libelle: li.libelle !== undefined ? texteNonVide(li.libelle, 'Nom du bien', NOM_MAX) : (a.libelle || a.nouvel_etablissement || t.label),
          valeur: nombre(N, li.valeur, 'montant', 'Valeur du bien'),
        };
        if (li.prix_achat !== undefined) l.prixAchat = nombre(N, li.prix_achat, 'montant', 'Prix d’achat');
        if (li.frais_acquisition !== undefined) l.fraisAcquisition = nombre(N, li.frais_acquisition, 'montant', 'Frais d’acquisition');
        if (li.travaux_initiaux !== undefined) l.travauxInitiaux = nombre(N, li.travaux_initiaux, 'montant', 'Travaux initiaux');
        if (li.prix_de_revient !== undefined && li.prix_de_revient !== null) l.prixDeRevient = nombre(N, li.prix_de_revient, 'montant', 'Montant investi');
        if (li.parts !== undefined && li.parts !== null) l.parts = nombre(N, li.parts, 'quantite', 'Parts');
        l.dateAcquisition = ouvertLe;
        l.estimeLe = li.estime_le ? date(N, li.estime_le, 'Date de l’estimation') : N.todayISO();
        if (li.usage) l.usage = li.usage;
        if (li.part !== undefined) { exiger(N.partEstValide(li.part), 'Quote-part : entre 0 et 100.', 'valeur'); l.part = li.part; }
        lignes.push(l);
      } else {
        exiger(!li, 'Ce type de compte n’a pas de ligne initiale : ses placements s’ajoutent ensuite.', 'valeur');
        if (!t.sansCash) {
          const parts = a.cash && a.cash.length ? a.cash : [{ montant: 0, affectation: t.defaut || 'courant' }];
          exiger(new Set(parts.map(p => p.affectation)).size === parts.length, 'Deux parts de cash ne peuvent pas porter la même affectation.', 'valeur');
          for (const p of parts) {
            nombre(N, p.montant, 'montant', 'Montant de la part');
            cash.push({ montant: p.montant, affectation: p.affectation, ...(p.montant ? { saisiLe: N.todayISO() } : {}) });
          }
        } else exiger(!a.cash || !a.cash.length, 'Ce contrat ne porte pas de cash : l’argent versé est sur un support.', 'valeur');
      }
      if (a.nouvel_etablissement) {
        /* Un bien detenu en direct a son propre contenant, jamais partage. */
        const partage = !N.estDetenuEnDirect(t);
        const nom = a.nouvel_etablissement.trim().toLowerCase();
        etabId = (partage && ctx.etabsNeufs.find(e => e.nom === nom && N.etablissementAccepte(e.id, t.id))?.id) || null;
        if (!etabId) {
          etabId = nouvelEtab(N, a.nouvel_etablissement);
          if (partage) ctx.etabsNeufs.push({ nom, id: etabId });
        }
      }
      const id = ctx.nouvelId('c_');
      const libelle = String(a.libelle ?? (bien ? li.libelle : '') ?? '').trim();
      exiger(libelle.length <= NOM_MAX, `Nom du compte : ${NOM_MAX} caractères au plus.`, 'valeur');
      const debloque = dateOuVide(N, a.debloque_le, 'Déblocage prévu');
      const apport = a.apport === undefined || a.apport === null ? null : nombre(N, a.apport, 'montant', 'Apport');
      N.Store.state.comptes.push({
        id, etabId, type: t.id, statut: 'ouvert', libelle, ouvertLe, numero: '', notes: '',
        ...(debloque ? { debloqueLe: debloque } : {}), ...(apport === null ? {} : { apport }), cash, lignes,
      });
      return { resume: `Nouveau compte ${t.label}${libelle ? ' « ' + libelle + ' »' : ''}`, cree: { compte_id: id, etablissement_id: etabId } };
    },
  }),

  operation({
    nom: 'update_account',
    titre: 'Modifier un compte',
    ecran: 'Actifs › fiche compte › « Modifier »',
    source: 'app-08-actions-comptes.js:123 (modifier-compte)',
    description: 'Change le nom, le type (si ses avoirs le permettent), l’établissement, le plafond d’un livret, les dates d’ouverture, de déblocage et de clôture, ou les notes d’un compte. Le numéro de compte, identifiant bancaire, n’est pas modifiable par le connecteur.',
    entree: z.object({
      compte_id: Id,
      libelle: Texte(NOM_MAX).optional(),
      type: Id.optional(),
      etablissement_id: Id.optional(),
      nouvel_etablissement: Texte(60).optional(),
      plafond: Nombre.nullable().optional(),
      ouvert_le: DateOuVide.optional(),
      debloque_le: DateOuVide.optional(),
      cloture_le: DateOuVide.optional(),
      notes: Texte(2000).optional(),
    }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      const t = N.typeCompte(c.type);
      const pose = (cle, val) => { if (val === '' || val == null || val === 0) delete c[cle]; else c[cle] = val; };
      if (t.interne) exiger(a.type === undefined && a.etablissement_id === undefined && a.nouvel_etablissement === undefined && a.ouvert_le === undefined, 'Les espèces n’ont ni type, ni établissement, ni date à modifier.', 'valeur');
      if (a.type !== undefined && a.type !== c.type) {
        typeChoisi(N, a.type);
        const verdict = N.changementDeTypePossible(c, a.type);
        exiger(verdict.ok, verdict.raison || 'Changement de type impossible.', 'valeur');
      }
      exiger(!(a.etablissement_id && a.nouvel_etablissement), 'Donne soit `etablissement_id`, soit `nouvel_etablissement`.', 'valeur');
      const typeFinal = a.type || c.type;
      if (a.etablissement_id !== undefined) {
        exiger(!N.typeCompte(typeFinal).sansEtab, 'Ce type de compte n’a pas d’établissement.', 'valeur');
        etab(N, a.etablissement_id);
      }
      const etabFinal = a.etablissement_id !== undefined ? a.etablissement_id : c.etabId;
      const bouge = etabFinal !== c.etabId || typeFinal !== c.type;
      if (etabFinal && !a.nouvel_etablissement && bouge) {
        exiger(N.etablissementAccepte(etabFinal, typeFinal, c.id), `${N.typeCompte(typeFinal).label} ne se tient pas chez ${N.etabById(etabFinal)?.nom || 'cet établissement'}, qui porte des comptes d’une autre nature.`, 'valeur');
      }
      if (a.plafond !== undefined) exiger(t.id === 'livret' || typeFinal === 'livret', 'Seul un livret a un plafond de versement.', 'valeur');
      if (a.cloture_le !== undefined) exiger(c.statut === 'archive', 'Seul un compte archivé a une date de clôture.', 'valeur');
      if (a.debloque_le !== undefined) exiger(N.typeCompte(typeFinal).echeanceUnique, 'Ce type de compte n’a pas de date de déblocage.', 'valeur');
      if (a.nouvel_etablissement) c.etabId = nouvelEtab(N, a.nouvel_etablissement);
      else if (a.etablissement_id !== undefined) c.etabId = a.etablissement_id;
      if (a.libelle !== undefined) {
        const lib = String(a.libelle).trim();
        pose('libelle', lib);
        if (N.compteEstUnPlacement(N.typeCompte(c.type)) && (c.lignes || []).length === 1 && !(c.cash || []).length && lib) {
          c.lignes[0].libelle = lib;
          const e = N.estDetenuEnDirect(N.typeCompte(c.type)) ? N.etabById(c.etabId) : null;
          if (e && N.COMPTES().filter(x => x.etabId === e.id).length === 1) e.nom = lib;
        }
      }
      if (a.type !== undefined) c.type = a.type;
      if (a.plafond !== undefined) pose('plafond', a.plafond === null ? 0 : nombre(N, a.plafond, 'montant', 'Plafond'));
      if (a.ouvert_le !== undefined) {
        pose('ouvertLe', dateOuVide(N, a.ouvert_le, 'Date d’ouverture'));
        if (N.compteEstUnPlacement(N.typeCompte(c.type)) && (c.lignes || []).length === 1 && !(c.cash || []).length) {
          c.lignes[0].dateAcquisition = a.ouvert_le || '';
        }
      }
      if (a.cloture_le !== undefined) pose('clotureLe', dateOuVide(N, a.cloture_le, 'Date de clôture'));
      if (a.debloque_le !== undefined) pose('debloqueLe', dateOuVide(N, a.debloque_le, 'Déblocage prévu'));
      if (a.notes !== undefined) pose('notes', String(a.notes).trim());
      return { resume: `Compte ${N.nomCompteV2(c)} modifié` };
    },
  }),

  operation({
    nom: 'set_cash_balance',
    titre: 'Corriger une part de cash',
    ecran: 'Actifs › fiche compte › Liquidités (montant, usage)',
    source: 'app-11-fenetre-apercu.js:2029 (applyField, comptes.N.cash.N.*)',
    description: 'Met à jour le montant d’une part de cash d’un compte (sa date de saisie suit, comme dans l’app), et éventuellement son usage. La part se désigne par son usage actuel (courant, precaution, projet, investir), unique sur un compte.',
    entree: z.object({
      compte_id: Id, affectation: Affectation,
      montant: Nombre.optional(), nouvelle_affectation: Affectation.optional(),
      saisi_le: DateJ.optional().describe('date du solde, si elle n’est pas celle du jour'),
    }).strict(),
    executer(N, a) {
      const { c, ic, i } = partDeCash(N, a.compte_id, a.affectation);
      exiger(a.montant !== undefined || a.nouvelle_affectation !== undefined || a.saisi_le !== undefined, 'Rien à modifier.', 'valeur');
      if (a.montant !== undefined) ecrireChamp(N, `comptes.${ic}.cash.${i}.montant`, nombre(N, a.montant, 'montant', 'Montant'), 'Montant');
      if (a.saisi_le !== undefined) N.setPath(`comptes.${ic}.cash.${i}.saisiLe`, date(N, a.saisi_le, 'Date du solde'));
      if (a.nouvelle_affectation !== undefined) ecrireChamp(N, `comptes.${ic}.cash.${i}.affectation`, a.nouvelle_affectation, 'Usage');
      return { resume: `Cash « ${a.affectation} » de ${N.nomCompteV2(c)} mis à jour` };
    },
  }),

  operation({
    nom: 'add_cash_part',
    titre: 'Scinder le cash d’un compte',
    ecran: 'Actifs › fiche compte › « Scinder »',
    source: 'app-08-actions-comptes.js (scinder-cash)',
    description: 'Ajoute une part de cash à un compte, avec un autre usage que ses parts existantes.',
    entree: z.object({ compte_id: Id, affectation: Affectation, montant: Nombre.default(0) }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      const t = N.typeCompte(c.type);
      exiger(!t.sansCash && t.classes.includes('liquidites'), 'Ce compte ne porte pas de cash.', 'valeur');
      exiger(c.statut !== 'archive', 'Ce compte est archivé : restaure-le d’abord.', 'valeur');
      exiger(!(c.cash || []).some(e => e.affectation === a.affectation), 'Une part de ce compte porte déjà cet usage.', 'valeur');
      nombre(N, a.montant, 'montant', 'Montant');
      c.cash = c.cash || [];
      c.cash.push({ montant: a.montant, affectation: a.affectation, ...(a.montant ? { saisiLe: N.todayISO() } : {}) });
      return { resume: `Nouvelle part « ${a.affectation} » sur ${N.nomCompteV2(c)}` };
    },
  }),

  operation({
    nom: 'remove_cash_part',
    titre: 'Retirer une part de cash',
    ecran: 'Actifs › fiche compte › part de cash › « Retirer »',
    source: 'app-08-actions-comptes.js (retirer-cash)',
    description: 'Retire une part de cash d’un compte. Son montant sort du patrimoine.',
    niveau: 'renforce',
    entree: z.object({ compte_id: Id, affectation: Affectation }).strict(),
    executer(N, a) {
      const { c, i } = partDeCash(N, a.compte_id, a.affectation);
      c.cash.splice(i, 1);
      return { resume: `Part « ${a.affectation} » retirée de ${N.nomCompteV2(c)}` };
    },
  }),

  operation({
    nom: 'confirm_account_values',
    titre: 'Confirmer les montants d’un compte',
    ecran: 'Actifs › fiche compte › « Enregistrer » (montants vérifiés)',
    source: 'store-01-socle.js:2063 (confirmerSolde, confirmerBien)',
    description: 'Déclare à jour, à la date du jour, les soldes de cash d’un compte et, pour un bien, son estimation et ses crédits, sans changer de montant.',
    entree: z.object({ compte_id: Id }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      const n = N.confirmerSolde(c) + (N.estUnBien(N.typeCompte(c.type)) ? N.confirmerBien(c, null) : 0);
      exiger(n > 0, 'Ce compte n’a aucun montant à dater.', 'sans_effet');
      return { resume: `Montants de ${N.nomCompteV2(c)} confirmés à jour` };
    },
  }),

  operation({
    nom: 'archive_account',
    titre: 'Archiver un compte',
    ecran: 'Actifs › fiche compte › « Archiver »',
    source: 'app-08-actions-comptes.js:1076 (archiver-compte), store-02:1312 (archiverParTransfert)',
    description: 'Archive un compte clos. Motif : transfert (son solde part sur une part de cash d’un autre compte suivi, patrimoine inchangé), sortie (l’argent quitte le patrimoine suivi) ou correction (compte qui n’aurait pas dû exister). Refusé tant que le compte porte des titres.',
    entree: z.object({
      compte_id: Id,
      motif: z.enum(['transfert', 'sortie', 'correction']).optional().describe('obligatoire si le compte n’est pas vide'),
      vers_compte_id: Id.optional(), vers_affectation: Affectation.optional(), montant: Nombre.optional().describe('transfert : montant transféré, par défaut tout le solde'),
      cloture_le: DateOuVide.optional(),
    }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      exiger(c.statut !== 'archive', 'Ce compte est déjà archivé.', 'sans_effet');
      exiger(!N.typeCompte(c.type).interne, 'Les espèces ne s’archivent pas : mets leur montant à 0.', 'valeur');
      const imp = N.impactArchivage(c.id);
      exiger(imp, 'Archivage impossible.', 'valeur');
      exiger(!imp.lignesTitres, 'Ce compte porte encore des lignes de titres : déplace-les (prepare_move_positions) ou enregistre leur vente, puis archive-le.', 'valeur');
      const vide = Math.abs(imp.valeur) < 0.005;
      exiger(vide || a.motif, 'Dis ce que devient cet argent : transfert, sortie ou correction.', 'valeur');
      const cloture = a.cloture_le === undefined ? N.todayISO() : dateOuVide(N, a.cloture_le, 'Date de clôture');
      if (a.motif === 'transfert') {
        exiger(a.vers_compte_id && a.vers_affectation, 'Un transfert dit vers quel compte et quelle part de cash.', 'valeur');
        const solde = N.soldeTransferable(c);
        exiger(solde != null, 'Ce compte n’a pas de solde en espèces à transférer.', 'valeur');
        const montant = a.montant === undefined ? solde : nombre(N, a.montant, 'montant', 'Montant transféré');
        const r = N.archiverParTransfert({ source: c.id, destination: a.vers_compte_id, partie: a.vers_affectation, montant, clotureLe: cloture });
        exiger(r.ok, { pasDEspeces: 'Ce compte n’a pas de solde à transférer.', destination: 'Ce compte ne peut pas recevoir le solde.', montant: 'Le montant transféré doit être positif et ne pas dépasser le solde.', partie: 'Cette part ne peut pas recevoir ce montant.' }[r.erreur] || 'Transfert refusé par le contrôle de l’application.', 'valeur');
        return { resume: `Compte ${N.nomCompteV2(c)} archivé, solde transféré` };
      }
      c.statut = 'archive';
      N.oublierCompteParDefaut(c.id);
      if (cloture) c.clotureLe = cloture; else delete c.clotureLe;
      if (a.motif) c.archiveMotif = a.motif; else delete c.archiveMotif;
      return { resume: `Compte ${N.nomCompteV2(c)} archivé (${a.motif || 'vide'})` };
    },
  }),

  operation({
    nom: 'restore_account',
    titre: 'Restaurer un compte archivé',
    ecran: 'Actifs › comptes archivés › « Restaurer »',
    source: 'app-08-actions-comptes.js:1209 (restaurer-compte)',
    description: 'Rouvre un compte archivé : il revient dans tous les totaux, sa date de clôture est retirée.',
    entree: z.object({ compte_id: Id }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      exiger(c.statut === 'archive', 'Ce compte n’est pas archivé.', 'sans_effet');
      c.statut = 'ouvert';
      delete c.clotureLe; delete c.archiveMotif; delete c.archiveVers; delete c.venduPar;
      return { resume: `Compte ${N.nomCompteV2(c)} restauré` };
    },
  }),

  operation({
    nom: 'delete_account',
    titre: 'Supprimer un compte',
    ecran: 'Actifs › fiche compte › « Supprimer »',
    source: 'app-08-actions-comptes.js:1373 (supprimer-compte)',
    description: 'Supprime définitivement un compte (ses relevés passés gardent leurs montants). S’il est le dernier de son établissement, ses crédits partent avec lui ; sinon, les crédits du bien sont supprimés ou rattachés à un autre compte (`credits`). Refusé tant que des titres y sont rattachés.',
    niveau: 'renforce',
    entree: z.object({
      compte_id: Id,
      credits: z.union([z.literal('supprimer'), Id]).optional().describe('crédits de ce bien quand d’autres comptes restent chez le prêteur : « supprimer » ou l’identifiant du compte qui les reprend'),
    }).strict(),
    executer(N, a) {
      const st = N.Store.state;
      const { c } = compte(N, a.compte_id);
      exiger(!N.typeCompte(c.type).interne, 'Les espèces ne se suppriment pas : mets leur montant à 0.', 'valeur');
      exiger(!st.positions.some(p => p.account === c.id), 'Des titres sont rattachés à ce compte : déplace-les ou supprime-les d’abord.', 'valeur');
      const e = N.etabById(c.etabId);
      const dernier = e && N.COMPTES().filter(x => x.etabId === e.id && x.id !== c.id).length === 0;
      const credits = dernier ? (e.dettes || []) : [];
      const orphelins = dernier ? [] : N.creditsDuBien(c);
      if (orphelins.length) {
        exiger(a.credits, 'Un crédit finance ce bien : dis s’il faut le supprimer (`credits: "supprimer"`) ou le rattacher à un autre compte.', 'valeur');
        if (a.credits !== 'supprimer') {
          const cible = compte(N, a.credits).c;
          exiger(cible.etabId === c.etabId && cible.id !== c.id, 'Le compte qui reprend le crédit doit être chez le même prêteur.', 'valeur');
        }
      }
      if (credits.length) { for (const d of credits) N.delierChargeDuCredit(d.id); e.dettes = []; }
      if (orphelins.length) {
        if (a.credits === 'supprimer') {
          for (const d of orphelins) N.delierChargeDuCredit(d.id);
          e.dettes = (e.dettes || []).filter(d => !orphelins.includes(d));
        } else for (const d of orphelins) N.rattacherCredit(d, a.credits);
      }
      N.delierDuBien(c.id);
      if (!st.accounts.some(x => x.id === c.id)) {
        st.accounts.push({ id: c.id, label: N.nomCompteV2(c), short: c.court || '', broker: N.nomEtabDe(c), type: c.type, group: N.typeCompte(c.type).groupe, legacy: true });
      }
      const nom = N.nomCompteV2(c);
      st.comptes = st.comptes.filter(x => x.id !== c.id);
      N.oublierCompteParDefaut(c.id);
      return { resume: `Compte ${nom} supprimé` };
    },
  }),

  operation({
    nom: 'delete_closed_accounts',
    titre: 'Retirer des comptes clos',
    ecran: 'Données › comptes clos › « Retirer »',
    source: 'app-08-actions-comptes.js:9 (supprimer-compte-clos), store-02:1459 (supprimerCompteClos)',
    description: 'Supprime définitivement des comptes CLOS (sans fiche à rouvrir, liste `comptes_clos` de list_editable_objects) ; les relevés qui les mentionnent gardent leur total. Un compte archivé se rouvre et ne se supprime pas ici.',
    niveau: 'renforce',
    entree: z.object({ compte_ids: z.array(Id).min(1).max(100) }).strict(),
    executer(N, a) {
      /* Toutes les cibles verifiees avant de retirer quoi que ce soit, puis
         la porte de l'app, compte par compte (supprimerCompteClos) : jamais
         un compte archive, qui se rouvre. */
      const permis = new Set(N.comptesAnciens().clos.map(x => x.id));
      const refuses = a.compte_ids.filter(id => !permis.has(id));
      exiger(!refuses.length, `Ces comptes ne sont pas des comptes clos : ${refuses.join(', ')}. Un compte archivé se rouvre (prepare_restore_account) ou se supprime avec prepare_delete_account.`, 'valeur');
      let n = 0;
      for (const id of new Set(a.compte_ids)) n += N.supprimerCompteClos(id);
      exiger(n > 0, 'Aucun compte retiré.', 'sans_effet');
      return { resume: `${n} compte${n > 1 ? 's' : ''} clos retiré${n > 1 ? 's' : ''}` };
    },
  }),

  operation({
    nom: 'move_positions',
    titre: 'Déplacer les titres d’un compte archivé',
    ecran: 'Marchés › bandeau « titres sur un compte archivé » › « Résoudre »',
    source: 'store-02-bases-calcul-nommees.js:1362 (deplacerLignesArchivees)',
    description: 'Déplace toutes les lignes de titres d’un compte archivé vers un compte titres ouvert (opération en lot, sous contrôle de l’app : le total Marchés ne bouge pas).',
    niveau: 'renforce',
    entree: z.object({ depuis_compte_id: Id, vers_compte_id: Id }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.depuis_compte_id);
      exiger(c.statut === 'archive', 'Seuls les titres d’un compte archivé se déplacent ainsi ; un titre seul change de compte avec prepare_update_position.', 'valeur');
      const r = N.deplacerLignesArchivees(a.depuis_compte_id, a.vers_compte_id);
      exiger(r.ok, r.erreur === 'rien' ? 'Ce compte ne porte aucun titre.' : r.erreur === 'destination' ? 'Le compte de destination doit être un compte titres ouvert.' : 'Déplacement refusé par le contrôle de l’application.', 'valeur');
      return { resume: `${r.lignes} titre${r.lignes > 1 ? 's' : ''} déplacé${r.lignes > 1 ? 's' : ''}` };
    },
  }),

  operation({
    nom: 'add_holding',
    titre: 'Ajouter un placement à un compte',
    ecran: 'Actifs › fiche compte › « Ajouter un placement »',
    source: 'app-08-actions-comptes.js:1527 (ajouter-placement)',
    description: 'Ajoute un support ou un placement (fonds euros, SCPI, part de crowdfunding…) sur la fiche d’un compte. Les titres cotés de Marchés s’ajoutent avec prepare_add_position.',
    entree: z.object({ compte_id: Id, classe: Id.optional().describe('classe du support, parmi celles du type de compte'), ...ChampsPlacement, libelle: Texte(NOM_MAX), valeur: Nombre }).strict(),
    executer(N, a, ctx) {
      const { c } = compte(N, a.compte_id);
      const t = N.typeCompte(c.type);
      exiger(c.statut !== 'archive', 'Ce compte est archivé : restaure-le d’abord.', 'valeur');
      const possibles = (t.classes || []).filter(x => x !== 'liquidites' || t.sansCash);
      exiger(possibles.length, 'Ce compte ne porte pas de placements.', 'valeur');
      const parDefaut = possibles.find(x => x !== 'liquidites') || possibles[0] || 'nonCote';
      const classe = a.classe || parDefaut;
      exiger(possibles.includes(classe), `Classe impossible sur ce compte. Possibles : ${possibles.join(', ')}.`, 'valeur');
      const v = saisiePlacement(N, avecDateDuJour(N, t, a));
      c.lignes = c.lignes || [];
      const id = ctx.nouvelId('l');
      c.lignes.push(N.litPlacement(v, { id, classe }, t));
      return { resume: `Placement « ${v.libelle} » ajouté à ${N.nomCompteV2(c)}`, cree: { ligne_id: id } };
    },
  }),

  operation({
    nom: 'update_holding',
    titre: 'Modifier un placement ou un bien',
    ecran: 'Actifs › fiche compte › clic sur un placement',
    source: 'app-08-actions-comptes.js:1628 (editer-placement), app-08-actions-allocation.js:340 (appliquerChoixSociete)',
    description: 'Corrige un placement ou la ligne d’un bien (nom, valeur et sa date, montant investi, parts, VL, taux, échéance, statut, projet, et pour un bien : prix d’achat, frais, travaux, quote-part, usage, surface, adresse). Société sous-jacente : `societe_id`, `nouvelle_societe` ou `sans_societe`.',
    entree: z.object({
      compte_id: Id, ligne_id: Id, ...ChampsPlacement,
      prix_achat: Nombre.nullable().optional(), frais_acquisition: Nombre.nullable().optional(), travaux_initiaux: Nombre.nullable().optional(),
      part: Nombre.nullable().optional(), usage: z.enum(['locative', 'principale', 'secondaire', '']).optional(),
      surface: Nombre.nullable().optional(), adresse: Texte(200).optional(),
      societe_id: Id.optional(), nouvelle_societe: Texte(40).optional(), sans_societe: z.literal(true).optional(),
    }).strict(),
    executer(N, a) {
      const { c, ic, l, i } = ligne(N, a.compte_id, a.ligne_id);
      const t = N.typeCompte(c.type);
      const placement = ['libelle', 'valeur', 'prix_de_revient', 'date_acquisition', 'parts', 'estime_le', 'vl_periode', 'taux', 'echeance', 'statut', 'projet', 'projet_le'].some(k => a[k] !== undefined);
      if (placement) {
        const v = saisiePlacement(N, a, l);
        Object.assign(l, N.litPlacement(v, l, t));
        if (N.compteEstUnPlacement(t) && (c.lignes || []).length === 1 && !(c.cash || []).length) {
          if (a.libelle !== undefined && String(a.libelle).trim()) c.libelle = String(a.libelle).trim();
          if (a.date_acquisition !== undefined) { if (a.date_acquisition) c.ouvertLe = a.date_acquisition; else delete c.ouvertLe; }
        }
      }
      const chemin = k => `comptes.${ic}.lignes.${i}.${k}`;
      const num = (k, cle, genre, champ) => { if (a[k] !== undefined) ecrireChamp(N, chemin(cle), a[k] === null ? '' : nombre(N, a[k], genre, champ), champ); };
      num('prix_achat', 'prixAchat', 'montant', 'Prix d’achat');
      num('frais_acquisition', 'fraisAcquisition', 'montant', 'Frais d’acquisition');
      num('travaux_initiaux', 'travauxInitiaux', 'montant', 'Travaux initiaux');
      num('part', 'part', 'pct', 'Quote-part');
      num('surface', 'surface', 'montant', 'Surface');
      if (a.usage !== undefined) {
        exiger((l.classe || '') === 'immobilier', 'Seul un bien immobilier a un usage.', 'valeur');
        for (const x of c.lignes) if ((x.classe || '') === 'immobilier') { if (a.usage) x.usage = a.usage; else delete x.usage; }
      }
      if (a.adresse !== undefined) ecrireChamp(N, chemin('adresse'), String(a.adresse).trim(), 'Adresse');
      const choix = [a.societe_id !== undefined, a.nouvelle_societe !== undefined, a.sans_societe !== undefined].filter(Boolean).length;
      exiger(choix <= 1, 'Une seule consigne de société à la fois.', 'valeur');
      if (choix) {
        exiger(N.estCompteDeParts(c), 'Ce placement ne se rattache pas à une société sous-jacente.', 'valeur');
        const cle = N.clesDeLignes(c)[i];
        if (a.nouvelle_societe !== undefined) {
          const id = N.creerSociete(texteNonVide(a.nouvelle_societe, 'Nom de la société', 40));
          exiger(id, 'Société impossible à créer.', 'valeur');
          N.rattacherASociete([cle], id);
        } else if (a.societe_id !== undefined) {
          exiger(N.societeParId(a.societe_id), `Société introuvable : ${a.societe_id}.`, 'reference');
          if (a.societe_id !== l.societeId) N.rattacherASociete([cle], a.societe_id);
        } else if (l.societeId) N.dissocierParticipation(cle);
      }
      return { resume: `Placement « ${l.libelle || a.ligne_id} » modifié` };
    },
  }),

  operation({
    nom: 'delete_holding',
    titre: 'Supprimer un placement',
    ecran: 'Actifs › fiche compte › placement › « Supprimer cette ligne »',
    source: 'app-08-actions-comptes.js:1648 (editer-placement, supprimer)',
    description: 'Supprime une ligne de placement d’un compte, sans vente ni encaissement (pour une vente, prepare_dispose_holding).',
    niveau: 'renforce',
    entree: z.object({ compte_id: Id, ligne_id: Id }).strict(),
    executer(N, a) {
      const { c, l, i } = ligne(N, a.compte_id, a.ligne_id);
      /* Comme l'app : sur un bien ou une SCPI, le compte EST ce placement ; ses
         sorties sont « Céder » et « Archiver », pas une ligne qu'on efface. */
      exiger(!N.typeCompte(c.type).bienImmo, 'Ce compte est un bien : on ne supprime pas sa ligne. Utilise prepare_sell_property (cession) ou prepare_archive_account.', 'valeur');
      c.lignes.splice(i, 1);
      N.nettoyerSocietes();
      return { resume: `Placement « ${l.libelle || a.ligne_id} » supprimé de ${N.nomCompteV2(c)}` };
    },
  }),

  operation({
    nom: 'dispose_holding',
    titre: 'Céder ou solder un placement',
    ecran: 'Actifs › fiche compte › placement › « Céder »',
    source: 'store-05-analyses.js:844 (cederPlacement)',
    description: 'Enregistre la cession d’un placement (vente, remboursement, défaut) : la ligne est réduite ou retirée, le produit peut être crédité sur une part de cash suivie, la cession entre au journal des ventes. Rien n’est exécuté auprès d’une banque : c’est un enregistrement dans Longward.',
    entree: z.object({
      compte_id: Id, ligne_id: Id, date: DateJ,
      nature: z.enum(['vente', 'remboursement', 'defaut']).default('vente'),
      produit: Nombre.describe('montant reçu, 0 s’il n’y en a pas'),
      parts: Nombre.optional().describe('parts cédées, pour une cession partielle'),
      capital: Nombre.optional().describe('capital remboursé, s’il diffère'),
      credite_compte_id: Id.optional(), credite_affectation: Affectation.optional(),
      note: Texte(500).optional(),
      retirer_flux: z.boolean().default(true).describe('retirer du budget les flux liés à ce placement'),
    }).strict(),
    executer(N, a) {
      const { c, i, l } = ligne(N, a.compte_id, a.ligne_id);
      exiger(!a.credite_compte_id === !a.credite_affectation, 'Pour créditer le produit, donne le compte et la part.', 'valeur');
      const r = N.cederPlacement({
        compteId: c.id, index: i, nature: a.nature, parts: a.parts, produit: a.produit, capital: a.capital,
        cashAccount: a.credite_compte_id || '', cashPart: a.credite_affectation || '', date: a.date, note: a.note || '', retirerFlux: a.retirer_flux,
      });
      exiger(r && !r.erreur, r?.erreur || 'Cession refusée par le contrôle de l’application.', 'valeur');
      return { resume: `Cession de « ${l.libelle || a.ligne_id} » enregistrée` };
    },
  }),

  operation({
    nom: 'sell_property',
    titre: 'Enregistrer la vente d’un bien',
    ecran: 'Actifs › fiche d’un bien › « Vendre »',
    source: 'store-05-analyses.js:1109 (vendreBien)',
    description: 'Enregistre la vente d’un bien immobilier détenu en direct : prix de chaque lot, remboursement de chaque crédit, frais ; le bien est archivé, ses crédits soldés, le net crédité sur une part de cash si demandé. Un enregistrement dans Longward, pas une transaction.',
    entree: z.object({
      compte_id: Id, date: DateJ,
      prix: z.record(Id, Nombre).describe('prix de vente par identifiant de lot (ligne)'),
      remboursements: z.record(Id, Nombre).default({}).describe('montant remboursé par identifiant de crédit'),
      frais: Nombre.optional(),
      credite_compte_id: Id.optional(), credite_affectation: Affectation.optional(),
      note: Texte(500).optional(),
    }).strict(),
    executer(N, a) {
      const { c } = compte(N, a.compte_id);
      exiger(!a.credite_compte_id === !a.credite_affectation, 'Pour créditer le produit, donne le compte et la part.', 'valeur');
      const r = N.vendreBien({ compteId: c.id, prix: a.prix, remboursements: a.remboursements, frais: a.frais, date: a.date,
        cashAccount: a.credite_compte_id || '', cashPart: a.credite_affectation || '', note: a.note || '' });
      exiger(r && !r.erreur, r?.erreur || 'Vente refusée par le contrôle de l’application.', 'valeur');
      return { resume: `Vente du bien ${N.nomCompteV2(c)} enregistrée` };
    },
  }),

  operation({
    nom: 'update_property_settings',
    titre: 'Paramètres d’un bien',
    ecran: 'Actifs › fiche d’un bien › paramètres locatifs',
    source: 'app-06-fiche-compte-page.js (comptes.N.apport, moisLoues, fiscaliteEstimeeAnnuelle, tauxImpot)',
    description: 'Apport personnel, mois loués par an, fiscalité estimée annuelle et taux d’imposition d’un bien.',
    entree: z.object({
      compte_id: Id, apport: Nombre.nullable().optional(), mois_loues: Nombre.nullable().optional(),
      fiscalite_estimee_annuelle: Nombre.nullable().optional(), taux_impot: Nombre.nullable().optional(),
    }).strict(),
    executer(N, a) {
      const { c, index } = compte(N, a.compte_id);
      exiger(N.estUnBien(N.typeCompte(c.type)), 'Ce compte n’est pas un bien.', 'valeur');
      const champs = [['apport', 'apport', 'Apport'], ['mois_loues', 'moisLoues', 'Mois loués'], ['fiscalite_estimee_annuelle', 'fiscaliteEstimeeAnnuelle', 'Fiscalité estimée'], ['taux_impot', 'tauxImpot', 'Taux d’imposition']];
      let n = 0;
      for (const [k, cle, champ] of champs) {
        if (a[k] === undefined) continue;
        if (k === 'mois_loues' && a[k] !== null) exiger(Number.isInteger(a[k]) && a[k] >= 0 && a[k] <= 12, 'Mois loués : de 0 à 12.', 'valeur');
        ecrireChamp(N, `comptes.${index}.${cle}`, a[k] === null ? '' : a[k], champ); n++;
      }
      exiger(n, 'Rien à modifier.', 'valeur');
      return { resume: `Paramètres du bien ${N.nomCompteV2(c)} modifiés` };
    },
  }),

  operation({
    nom: 'set_availability',
    titre: 'Disponibilité d’une ligne',
    ecran: 'Actifs › fiche compte › pastille « Disponibilité »',
    source: 'app-05 (pastille mobilite, lignesDe store-01:1792)',
    description: 'Règle le délai de disponibilité d’un placement ou d’un titre (auto, immediat, differe, lent, bloque, aRecuperer), qui alimente la réserve de sécurité.',
    entree: z.object({
      compte_id: Id.optional(), ligne_id: Id.optional(), position_id: Id.optional(),
      mobilite: z.enum(['auto', 'immediat', 'differe', 'lent', 'bloque', 'aRecuperer']),
    }).strict(),
    executer(N, a) {
      if (a.position_id) {
        exiger(!a.ligne_id && !a.compte_id, 'Donne soit un titre, soit une ligne de compte.', 'valeur');
        const { p } = position(N, a.position_id);
        if (a.mobilite === 'auto') delete p.mobilite; else p.mobilite = a.mobilite;
        return { resume: `Disponibilité de « ${p.name} » : ${a.mobilite}` };
      }
      exiger(a.compte_id && a.ligne_id, 'Donne `position_id`, ou `compte_id` et `ligne_id`.', 'valeur');
      const { l } = ligne(N, a.compte_id, a.ligne_id);
      if (a.mobilite === 'auto') delete l.mobilite; else l.mobilite = a.mobilite;
      return { resume: `Disponibilité de « ${l.libelle} » : ${a.mobilite}` };
    },
  }),

  operation({
    nom: 'add_credit',
    titre: 'Ajouter un crédit',
    ecran: 'Actifs › établissement › « Ajouter un crédit »',
    source: 'app-08-actions-comptes.js:1811 (ajouter-credit), store-02:65 (validerCreditSaisi), store-02:187 (creerChargeDuCredit)',
    description: 'Déclare un crédit chez un établissement (capital restant dû, emprunté, mensualité, taux, assurance, quote-part, bien financé) ; peut créer la charge fixe de la mensualité.',
    entree: z.object({
      etablissement_id: Id, libelle: Texte(NOM_MAX), restant_du: Nombre,
      initial: Nombre.nullable().optional(), mensualite: Nombre.nullable().optional(),
      taux: Nombre.nullable().optional(), taux_assurance: Nombre.nullable().optional(),
      part: Nombre.nullable().optional().describe('quote-part, entre 0 et 100 exclus'),
      bien_id: Id.optional(), preteur: Texte(60).optional(),
      creer_charge: z.boolean().default(false),
    }).strict(),
    executer(N, a, ctx) {
      const { e } = etab(N, a.etablissement_id);
      const v = { libelle: texteNonVide(a.libelle, 'Intitulé', NOM_MAX), montant: a.restant_du, initial: a.initial ?? '', mensualite: a.mensualite ?? '',
        taux: a.taux ?? '', tauxAssurance: a.taux_assurance ?? '', partCredit: a.part ?? '', preteur: a.preteur || '', bienId: a.bien_id || '' };
      bornesCredit(N, v);
      const err = N.validerCreditSaisi(v);
      exiger(!err, typeof err === 'string' ? err : err?.message || 'Crédit refusé par le contrôle de l’application.', 'valeur');
      const candidats = N.COMPTES().filter(c => c.etabId === e.id);
      if (a.bien_id) exiger(candidats.some(c => c.id === a.bien_id), 'Le bien financé doit être un compte de cet établissement.', 'valeur');
      const seul = candidats.length === 1 ? candidats[0].id : null;
      e.dettes = e.dettes || [];
      const id = ctx.nouvelId('d');
      const d = { id, libelle: v.libelle, montant: N.num(v.montant),
        initial: N.estDeclare(v.initial) ? N.num(v.initial) : null, mensualite: N.estDeclare(v.mensualite) ? N.num(v.mensualite) : null,
        taux: N.estDeclare(v.taux) ? N.num(v.taux) : null, tauxAssurance: N.estDeclare(v.tauxAssurance) ? N.num(v.tauxAssurance) : null,
        part: N.lirePartCredit(v.partCredit), bienId: a.bien_id || seul, preteur: v.preteur, note: '', verifieLe: N.todayISO() };
      e.dettes.push(d);
      if (a.creer_charge) exiger(N.creerChargeDuCredit(d), 'La charge de mensualité demande une mensualité.', 'valeur');
      return { resume: `Crédit « ${v.libelle} » ajouté`, cree: { credit_id: id } };
    },
  }),

  operation({
    nom: 'update_credit',
    titre: 'Modifier un crédit',
    ecran: 'Actifs › établissement › crédit › « Modifier »',
    source: 'app-08-actions-comptes.js:1910 (editer-credit)',
    description: 'Corrige un crédit : restant dû (sa date de vérification suit), emprunté, mensualité, taux, assurance, quote-part, bien financé, prêteur ; peut créer la charge de mensualité.',
    entree: z.object({
      credit_id: Id, libelle: Texte(NOM_MAX).optional(), restant_du: Nombre.optional(), verifie_le: DateJ.optional(),
      initial: Nombre.nullable().optional(), mensualite: Nombre.nullable().optional(),
      taux: Nombre.nullable().optional(), taux_assurance: Nombre.nullable().optional(), part: Nombre.nullable().optional(),
      bien_id: z.union([Id, z.literal('')]).optional(), preteur: Texte(60).optional(),
      creer_charge: z.boolean().default(false),
    }).strict(),
    executer(N, a) {
      const { e, d } = credit(N, a.credit_id);
      const lire = (k, cle) => (a[k] !== undefined ? (a[k] ?? '') : (N.estDeclare(d[cle]) ? d[cle] : ''));
      const v = { libelle: a.libelle !== undefined ? texteNonVide(a.libelle, 'Intitulé', NOM_MAX) : d.libelle, montant: a.restant_du ?? d.montant,
        initial: lire('initial', 'initial'), mensualite: lire('mensualite', 'mensualite'), taux: lire('taux', 'taux'), tauxAssurance: lire('taux_assurance', 'tauxAssurance'),
        partCredit: lire('part', 'part'), preteur: a.preteur ?? d.preteur ?? '' };
      bornesCredit(N, v);
      const err = N.validerCreditSaisi(v);
      exiger(!err, typeof err === 'string' ? err : err?.message || 'Crédit refusé par le contrôle de l’application.', 'valeur');
      if (a.bien_id) exiger(N.COMPTES().some(c => c.etabId === e.id && c.id === a.bien_id), 'Le bien financé doit être un compte de cet établissement.', 'valeur');
      d.verifieLe = N.dateApresSaisie({ avant: d.montant, apres: N.num(v.montant), dateAvant: d.verifieLe || '', dateSaisie: a.verifie_le !== undefined ? date(N, a.verifie_le, 'Vérifié le') : (d.verifieLe || ''), genre: 'credit' });
      d.libelle = v.libelle || d.libelle;
      d.montant = N.num(v.montant);
      d.initial = N.estDeclare(v.initial) ? N.num(v.initial) : null;
      d.mensualite = N.estDeclare(v.mensualite) ? N.num(v.mensualite) : null;
      d.taux = N.estDeclare(v.taux) ? N.num(v.taux) : null;
      d.tauxAssurance = N.estDeclare(v.tauxAssurance) ? N.num(v.tauxAssurance) : null;
      if (a.part !== undefined) d.part = N.lirePartCredit(v.partCredit);
      if (a.bien_id !== undefined) N.rattacherCredit(d, a.bien_id);
      d.preteur = v.preteur || '';
      if (a.creer_charge) exiger(N.creerChargeDuCredit(d), 'Charge de mensualité impossible : mensualité absente ou charge déjà liée.', 'valeur');
      return { resume: `Crédit « ${d.libelle} » modifié` };
    },
  }),

  operation({
    nom: 'delete_credit',
    titre: 'Supprimer un crédit',
    ecran: 'Actifs › établissement › crédit › « Supprimer »',
    source: 'app-08-actions-comptes.js:2005 (editer-credit, supprimer)',
    description: 'Supprime un crédit (remboursé, ou saisi par erreur). Sa charge de mensualité est déliée, ou retirée du budget si `retirer_charge`.',
    niveau: 'renforce',
    entree: z.object({ credit_id: Id, retirer_charge: z.boolean().default(false) }).strict(),
    executer(N, a) {
      const { e, d, i } = credit(N, a.credit_id);
      N.delierChargeDuCredit(d.id, { retirer: !!a.retirer_charge });
      e.dettes.splice(i, 1);
      return { resume: `Crédit « ${d.libelle} » supprimé` };
    },
  }),

  operation({
    nom: 'update_institution',
    titre: 'Modifier un établissement',
    ecran: 'Actifs › établissement › « Modifier »',
    source: 'app-08-actions-comptes.js:57 (modifier-etab)',
    description: 'Renomme un établissement ou change ses notes.',
    entree: z.object({ etablissement_id: Id, nom: Texte(60).optional(), notes: Texte(2000).optional() }).strict(),
    executer(N, a) {
      const { e } = etab(N, a.etablissement_id);
      exiger(a.nom !== undefined || a.notes !== undefined, 'Rien à modifier.', 'valeur');
      if (a.nom !== undefined) e.nom = texteNonVide(a.nom, 'Nom', 60);
      if (a.notes !== undefined) e.notes = String(a.notes).trim();
      return { resume: `Établissement « ${e.nom} » modifié` };
    },
  }),

  operation({
    nom: 'set_default_account',
    titre: 'Compte par défaut',
    ecran: 'Marchés › ajout d’une ligne › « compte par défaut »',
    source: 'store-02-bases-calcul-nommees.js:1532 (poserCompteParDefaut)',
    description: 'Choisit le compte proposé par défaut pour une classe d’actifs (ou l’oublie).',
    entree: z.object({ classe: z.enum(['actions', 'obligations', 'immobilierCote', 'diversifie', 'metaux', 'crypto', 'monetaire']), compte_id: Id.optional(), oublier: z.literal(true).optional() }).strict(),
    executer(N, a) {
      exiger(!!a.compte_id !== !!a.oublier, 'Donne `compte_id`, ou `oublier: true`.', 'valeur');
      if (a.compte_id) {
        compte(N, a.compte_id);
        exiger(N.compteAdmissibleParDefaut(a.classe, a.compte_id), 'Ce compte ne peut pas porter cette classe.', 'valeur');
        N.poserCompteParDefaut(a.classe, a.compte_id, true);
      } else {
        const actuel = N.compteParDefaut(a.classe);
        exiger(actuel, 'Aucun compte par défaut pour cette classe.', 'sans_effet');
        N.poserCompteParDefaut(a.classe, actuel, false);
      }
      return { resume: `Compte par défaut (${a.classe}) ${a.compte_id ? 'choisi' : 'oublié'}` };
    },
  }),
];
