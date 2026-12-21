/* Les operations de l'ecran Marches : titres, achats et ventes enregistres,
   journal des ventes et journal des achats.

   RIEN N'EST PASSE EN BOURSE. Une « vente » ou un « achat » est
   l'enregistrement, dans Longward, d'une operation deja faite chez le
   courtier : les quantites, le prix de revient et le cash suivi bougent
   comme lorsqu'on les saisit dans l'app. Aucun outil ne
   contacte un courtier, une banque ou une place de cotation. */

import {
  z, Id, Texte, DateJ, DateOuVide, Nombre, Devise, operation, exiger,
  nombre, date, dateOuVide, texteNonVide, compte, position, vente, ecrireChamp,
} from '../aides.js';

const NOM_MAX = 30;
const Classe = z.enum(['actions', 'obligations', 'immobilierCote', 'diversifie', 'metaux', 'crypto', 'monetaire']);
const Role = z.enum(['core', 'satellite']);
const Nature = z.enum(['', 'fonds', 'titre']);
const DeviseTitre = z.enum(['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'CAD', 'JPY']);
const Affectation = z.enum(['courant', 'precaution', 'projet', 'investir']);

/* Un compte qui peut porter des titres, ouvert (la liste de la fiche d'un
   titre, accountsWhere(holdings)). L'app ne verifie pas ici que la classe
   convient au compte ; le connecteur refuse en plus un compte archive, que
   la fiche de l'app ne propose pas. */
function compteATitres(N, id) {
  const { c } = compte(N, id);
  exiger(c.statut !== 'archive', 'Ce compte est archivé.', 'valeur');
  exiger(N.typeCompte(c.type).titres, 'Ce compte ne porte pas de titres de Marchés.', 'valeur');
  return c;
}

/* La destination du produit d'une vente ou de la source d'un achat. */
const Destination = z.union([
  z.literal('auto').describe('le cash du compte titres, s’il en porte'),
  z.literal('aucune').describe('aucun compte suivi ne bouge'),
  z.object({ compte_id: Id, affectation: Affectation }).strict(),
]);

function destination(N, d, compteTitres) {
  if (d === 'aucune') return { cashAccount: '', cashPart: '' };
  if (d === 'auto') {
    const auto = N.destinationAuto(compteTitres);
    exiger(auto, 'Ce compte titres ne porte pas de cash : choisis le compte et la part qui reçoivent l’argent, ou « aucune ».', 'valeur');
    const c = N.compteById(auto);
    const t = N.typeCompte(c.type);
    const part = (c.cash || []).find(e => e.affectation === t.defaut) || (c.cash || [])[0];
    return { cashAccount: auto, cashPart: part ? part.affectation : (t.defaut || 'investir') };
  }
  compte(N, d.compte_id);
  return { cashAccount: d.compte_id, cashPart: d.affectation };
}

export const OPERATIONS_MARCHES = [

  operation({
    nom: 'add_position',
    titre: 'Ajouter une ligne de titres',
    ecran: 'Marchés › « Saisir la ligne à la main »',
    source: 'app-08-actions-marches.js:122 (add-position)',
    description: 'Ajoute une ligne de titres (action, ETF, obligation, or, crypto…) sur un compte titres, sans mouvement de cash (pour un achat qui débite le cash suivi, ajoute la ligne puis prepare_buy_position). Le cours arrive au prochain rafraîchissement de l’app.',
    entree: z.object({
      nom: Texte(NOM_MAX), compte_id: Id, classe: Classe.default('actions'), role: Role.default('satellite'),
      isin: Texte(12).optional(), devise: DeviseTitre.default('EUR'),
      quantite: Nombre.optional(), prix_de_revient_unitaire: Nombre.optional(),
      date_achat: DateOuVide.optional(), saisie_manuelle: z.boolean().default(false),
      valeur: Nombre.optional().describe('ligne saisie à la main : sa valeur'), investi: Nombre.optional().describe('ligne saisie à la main : le montant investi'),
    }).strict(),
    executer(N, a, ctx) {
      const name = texteNonVide(a.nom, 'Nom', NOM_MAX);
      compteATitres(N, a.compte_id);
      exiger(N.comptesPourCategorie(a.classe).some(c => c.id === a.compte_id), 'Ce compte ne peut pas porter cette classe d’actifs.', 'valeur');
      const isin = String(a.isin || '').trim().toUpperCase();
      if (isin) exiger(/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin) && N.isinIsValid(isin), 'ISIN invalide (clé de contrôle fausse).', 'valeur');
      const qty = a.quantite === undefined ? '' : nombre(N, a.quantite, 'quantite', 'Quantité');
      const buyPrice = a.prix_de_revient_unitaire === undefined ? '' : nombre(N, a.prix_de_revient_unitaire, 'prix', 'Prix de revient unitaire');
      if (!a.saisie_manuelle) exiger(!(Number(qty) > 0) || Number(buyPrice) > 0, 'Une ligne détenue a besoin de son prix de revient unitaire.', 'valeur');
      else exiger(a.quantite === undefined && a.prix_de_revient_unitaire === undefined, 'Une ligne saisie à la main se décrit par `valeur` et `investi`.', 'valeur');
      const id = ctx.nouvelId('p');
      const p = { id, name, isin, symbol: '', currency: a.devise, qty, buyPrice, price: 0, fx: 1,
        assetClass: a.classe, role: a.role, account: a.compte_id, manual: a.saisie_manuelle,
        dateAchat: dateOuVide(N, a.date_achat, 'Date d’achat') ?? N.todayISO() };
      if (a.saisie_manuelle) {
        if (a.valeur !== undefined) p.value = nombre(N, a.valeur, 'montant', 'Valeur');
        if (a.investi !== undefined) p.invested = nombre(N, a.investi, 'montant', 'Investi');
      } else exiger(a.valeur === undefined && a.investi === undefined, '`valeur` et `investi` ne valent que pour une ligne saisie à la main.', 'valeur');
      N.Store.state.positions.push(p);
      return { resume: `Ligne « ${name} » ajoutée`, cree: { position_id: id } };
    },
  }),

  operation({
    nom: 'update_position',
    titre: 'Modifier une ligne de titres',
    ecran: 'Marchés › clic sur une ligne › fiche › « Enregistrer »',
    source: 'app-09 askPosition (fiche d’une ligne), app-11-fenetre-apercu.js:2029 (applyField)',
    description: 'Corrige une ligne de titres : quantité, prix de revient unitaire, nom, compte, classe, rôle, nature, date d’achat, ISIN, symbole, cours (ligne sans cotation), valeur et investi (ligne saisie à la main). La devise ne se change pas (elle suit la cotation).',
    entree: z.object({
      position_id: Id,
      quantite: Nombre.nullable().optional(), prix_de_revient_unitaire: Nombre.nullable().optional(),
      nom: Texte(NOM_MAX).optional(), compte_id: Id.optional(), classe: Classe.optional(), role: Role.optional(),
      nature: Nature.optional(), date_achat: DateOuVide.optional(), isin: Texte(12).optional(), symbole: Texte(30).optional(),
      cours: Nombre.nullable().optional(), saisie_manuelle: z.boolean().optional(),
      valeur: Nombre.nullable().optional(), investi: Nombre.nullable().optional(),
    }).strict(),
    executer(N, a) {
      const { p, index } = position(N, a.position_id);
      const ch = k => `positions.${index}.${k}`;
      const manuelle = a.saisie_manuelle ?? !!p.manual;
      if (a.saisie_manuelle !== undefined) ecrireChamp(N, ch('manual'), a.saisie_manuelle);
      if (a.nom !== undefined) ecrireChamp(N, ch('name'), texteNonVide(a.nom, 'Nom', NOM_MAX));
      if (a.compte_id !== undefined) { compteATitres(N, a.compte_id); ecrireChamp(N, ch('account'), a.compte_id); }
      if (a.classe !== undefined) ecrireChamp(N, ch('assetClass'), a.classe);
      if (a.role !== undefined) ecrireChamp(N, ch('role'), a.role);
      if (a.nature !== undefined) ecrireChamp(N, ch('nature'), a.nature);
      if (a.date_achat !== undefined) ecrireChamp(N, ch('dateAchat'), dateOuVide(N, a.date_achat, 'Date d’achat'));
      if (a.isin !== undefined) {
        const isin = String(a.isin).trim().toUpperCase();
        if (isin) exiger(/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin) && N.isinIsValid(isin), 'ISIN invalide (clé de contrôle fausse).', 'valeur');
        ecrireChamp(N, ch('isin'), isin);
      }
      if (a.symbole !== undefined) ecrireChamp(N, ch('symbol'), String(a.symbole).trim());
      if (a.quantite !== undefined) ecrireChamp(N, ch('qty'), a.quantite === null ? '' : a.quantite, 'Quantité');
      if (a.prix_de_revient_unitaire !== undefined) ecrireChamp(N, ch('buyPrice'), a.prix_de_revient_unitaire === null ? '' : a.prix_de_revient_unitaire, 'Prix de revient unitaire');
      if (a.cours !== undefined) {
        exiger(!manuelle && !p.quoteTime, 'Le cours de cette ligne vient de la cotation : il ne se saisit pas.', 'valeur');
        ecrireChamp(N, ch('price'), a.cours === null ? '' : a.cours, 'Cours');
      }
      if (a.valeur !== undefined || a.investi !== undefined) exiger(manuelle, '`valeur` et `investi` ne valent que pour une ligne saisie à la main.', 'valeur');
      if (a.valeur !== undefined) ecrireChamp(N, ch('value'), a.valeur === null ? '' : a.valeur, 'Valeur');
      if (a.investi !== undefined) ecrireChamp(N, ch('invested'), a.investi === null ? '' : a.investi, 'Investi');
      /* baseManquante : une quantite detenue sans prix de revient est refusee. */
      if (!N.Store.state.positions[index].manual) {
        const q = N.num(N.Store.state.positions[index].qty), pru = N.num(N.Store.state.positions[index].buyPrice);
        exiger(!(q > 0) || pru > 0, 'Une ligne détenue a besoin de son prix de revient unitaire.', 'valeur');
      }
      return { resume: `Ligne « ${N.Store.state.positions[index].name} » modifiée` };
    },
  }),

  operation({
    nom: 'reclassify_positions',
    titre: 'Reclasser des lignes en lot',
    ecran: 'Marchés › fiche de chaque ligne (classe, rôle, nature, compte), en une fois',
    source: 'app-09 askPosition, répété ligne par ligne',
    description: 'Change en une seule fois la classe d’actifs, le rôle, la nature ou le compte de plusieurs lignes de titres. Opération en masse : niveau renforcé.',
    niveau: 'renforce',
    entree: z.object({
      position_ids: z.array(Id).min(1).max(200),
      classe: Classe.optional(), role: Role.optional(), nature: Nature.optional(), compte_id: Id.optional(),
    }).strict(),
    executer(N, a) {
      exiger(a.classe || a.role || a.nature !== undefined || a.compte_id, 'Dis ce qui change : classe, rôle, nature ou compte.', 'valeur');
      exiger(new Set(a.position_ids).size === a.position_ids.length, 'Un même titre est cité deux fois.', 'valeur');
      if (a.compte_id) compteATitres(N, a.compte_id);
      let n = 0;
      for (const id of a.position_ids) {
        const { index } = position(N, id);
        const ch = k => `positions.${index}.${k}`;
        if (a.classe) ecrireChamp(N, ch('assetClass'), a.classe);
        if (a.role) ecrireChamp(N, ch('role'), a.role);
        if (a.nature !== undefined) ecrireChamp(N, ch('nature'), a.nature);
        if (a.compte_id) ecrireChamp(N, ch('account'), a.compte_id);
        n++;
      }
      return { resume: `${n} ligne${n > 1 ? 's' : ''} reclassée${n > 1 ? 's' : ''}` };
    },
  }),

  operation({
    nom: 'delete_position',
    titre: 'Supprimer une ligne de titres',
    ecran: 'Marchés › fiche d’une ligne › « Supprimer cette ligne »',
    source: 'app-08-actions-marches.js:448',
    description: 'Supprime une ligne de titres saisie par erreur : aucune vente, rien d’encaissé, rien au journal. Pour une vente, prepare_sell_position.',
    niveau: 'renforce',
    entree: z.object({ position_id: Id }).strict(),
    executer(N, a) {
      const { p, index } = position(N, a.position_id);
      N.Store.state.positions.splice(index, 1);
      return { resume: `Ligne « ${p.name} » supprimée` };
    },
  }),

  operation({
    nom: 'buy_position',
    titre: 'Enregistrer un achat sur une ligne',
    ecran: 'Marchés › fiche d’une ligne › « + Acheter »',
    source: 'store-05-analyses.js:466 (acheterTitres, verifierAchat)',
    description: 'Enregistre un achat déjà passé chez le courtier : la quantité augmente, le prix de revient devient la moyenne pondérée, et le coût peut être débité d’une part de cash suivie. Aucun ordre n’est passé.',
    entree: z.object({
      position_id: Id, quantite: Nombre, prix_unitaire: Nombre,
      prix_de_revient_existant: Nombre.optional().describe('seulement si la ligne détenue n’a pas de prix de revient'),
      debit: z.union([z.literal('aucun'), z.object({ compte_id: Id, affectation: Affectation }).strict()]).default('aucun'),
    }).strict(),
    executer(N, a) {
      const { p, index } = position(N, a.position_id);
      const source = a.debit === 'aucun' ? null : (compte(N, a.debit.compte_id), { compteId: a.debit.compte_id, partie: a.debit.affectation });
      const r = N.acheterTitres({ index, qty: a.quantite, price: a.prix_unitaire, base: a.prix_de_revient_existant, source });
      exiger(!r.erreur, r.erreur, 'valeur');
      return { resume: `Achat de ${a.quantite} « ${p.name} » enregistré${source ? ', cash débité' : ''}` };
    },
  }),

  operation({
    nom: 'sell_position',
    titre: 'Enregistrer une vente de titres',
    ecran: 'Marchés › « − Vendre »',
    source: 'store-05-analyses.js:672 (sellPosition, verifierVente)',
    description: 'Enregistre une vente déjà exécutée chez le courtier : la ligne est réduite (ou retirée si tout est vendu), le produit crédité sur le cash suivi choisi, la vente entre au journal avec son résultat. Aucun ordre n’est passé.',
    entree: z.object({
      position_id: Id, date: DateJ, quantite: Nombre, prix_unitaire: Nombre,
      change: Nombre.optional().describe('titre en devise étrangère seulement : 1 unité = combien en devise de l’app ; sans lui, le change de la ligne pour une vente du jour'),
      change_date: DateJ.optional(), change_source: Texte(60).optional(),
      destination: Destination.default('auto'), note: Texte(500).optional(),
    }).strict(),
    executer(N, a) {
      const { p, index } = position(N, a.position_id);
      if (a.change !== undefined) nombre(N, a.change, 'change', 'Change');
      if (a.change_date !== undefined) date(N, a.change_date, 'Date du change');
      const d = destination(N, a.destination, p.account);
      date(N, a.date, 'Date');
      /* Le change comme la fenetre de vente (askSale, changePropose) : un
         change donne est une saisie, datee du jour de la vente ; sans lui, une
         ligne en devise de base vend a 1, une ligne en devise etrangere au
         change de la ligne pour une vente du jour (sinon l'app le demande). */
      const etrangere = (p.currency || N.deviseBase()) !== N.deviseBase();
      const saisi = a.change !== undefined;
      /* Sur une ligne en devise de base, la fenetre n'a pas de champ de
         change (elle passe 1) : un change donne fausserait le produit. Une
         date ou une source sans change seraient ignorees. */
      exiger(etrangere || [a.change, a.change_date, a.change_source].every(x => x === undefined),
        `Une ligne en ${N.deviseBase()} se vend sans change : retire change, change_date et change_source.`, 'valeur');
      exiger(saisi || (a.change_date === undefined && a.change_source === undefined),
        'change_date et change_source accompagnent un change saisi : donne aussi change, ou retire-les.', 'valeur');
      const fxSell = saisi ? a.change : !etrangere ? 1 : (a.date >= N.todayISO() && N.num(p.fx) > 0 ? N.num(p.fx) : undefined);
      const r = N.sellPosition({ index, qty: a.quantite, price: a.prix_unitaire, fxSell,
        fxDate: saisi ? (a.change_date ?? a.date) : undefined, fxSource: a.change_source ?? (saisi ? 'saisi' : 'position'),
        ...d, date: a.date, note: a.note || '' });
      exiger(r && !r.erreur, r?.erreur || 'Vente refusée par le contrôle de l’application.', 'valeur');
      return { resume: `Vente de ${a.quantite} « ${p.name} » enregistrée` };
    },
  }),

  operation({
    nom: 'record_past_sale',
    titre: 'Noter une vente passée au journal',
    ecran: 'Marchés › Vendre › « Une vente passée, pour mémoire »',
    source: 'store-05-analyses.js:1294 (declarerVente)',
    description: 'Ajoute au journal des ventes une vente passée, pour mémoire : ni cash, ni ligne, ni patrimoine ne bougent.',
    entree: z.object({
      date: DateJ, nom: Texte(NOM_MAX), montant_brut: Nombre, resultat: Nombre.describe('plus-value (négative pour une moins-value)'),
      base_resultat: z.enum(['net', 'brut', 'inconnu']).optional(), frais: Nombre.nullable().optional(),
      compte_journal_id: Id.optional(), reference_ordre: Texte(100).optional(), note: Texte(500).optional(),
    }).strict(),
    executer(N, a) {
      if (a.frais !== undefined && a.frais !== null) nombre(N, a.frais, 'montant', 'Frais');
      if (a.compte_journal_id) exiger(N.comptesJournalVentes().some(c => c.id === a.compte_journal_id), 'Ce compte ne peut pas porter le journal des ventes.', 'valeur');
      const r = N.declarerVente({ date: a.date, name: a.nom, gross: a.montant_brut, realised: a.resultat, note: a.note || '',
        compteJournal: a.compte_journal_id, realisedBasis: a.base_resultat, feesEUR: a.frais ?? '', orderId: a.reference_ordre });
      exiger(r && !r.erreur, r?.erreur || 'Vente refusée par le contrôle de l’application.', 'valeur');
      return { resume: `Vente passée « ${a.nom} » notée au journal`, cree: { vente_id: r.id } };
    },
  }),

  operation({
    nom: 'update_sale',
    titre: 'Modifier une vente du journal',
    ecran: 'Marchés › Journal des ventes › vente › « Modifier » (et « Valider le rattachement »)',
    source: 'app-08-actions-marches.js:342 (edit-sale), :311 (rattacher-vente)',
    description: 'Corrige une vente du journal : date, nom, note ; pour une vente notée pour mémoire, aussi montant, résultat, base, devise d’origine et change, compte du journal ; frais et référence d’ordre hors créances. Les montants d’une vente réelle ne se corrigent pas : annule-la puis ressaisis-la.',
    entree: z.object({
      vente_id: Id, date: DateJ.optional(), nom: Texte(NOM_MAX).optional(), note: Texte(500).optional(),
      montant_brut: Nombre.optional(), resultat: Nombre.optional(), base_resultat: z.enum(['net', 'brut', 'inconnu']).optional(),
      compte_journal_id: z.union([Id, z.literal('')]).optional(),
      devise_origine: z.union([DeviseTitre, z.literal('')]).optional(), montant_origine: Nombre.nullable().optional(),
      change: Nombre.nullable().optional(), change_date: DateOuVide.optional(), change_source: Texte(60).optional(),
      frais: Nombre.nullable().optional(), reference_ordre: Texte(100).optional(),
    }).strict(),
    executer(N, a) {
      const { v } = vente(N, a.vente_id);
      const creance = N.estReglementCreance(v);
      const montants = a.montant_brut !== undefined || a.resultat !== undefined;
      const journal = ['base_resultat', 'compte_journal_id', 'devise_origine', 'montant_origine', 'change', 'change_date', 'change_source'].some(k => a[k] !== undefined);
      exiger(v.declaree || (!montants && !journal), 'Les montants d’une vente réelle ne se corrigent pas : annule-la (prepare_cancel_sale) puis ressaisis-la.', 'valeur');
      exiger(!creance || (a.frais === undefined && a.reference_ordre === undefined), 'Un règlement de créance n’a ni frais ni référence d’ordre.', 'valeur');
      if (a.date !== undefined) date(N, a.date, 'Date');
      if (a.frais !== undefined && a.frais !== null) nombre(N, a.frais, 'montant', 'Frais');
      if (a.change !== undefined && a.change !== null) nombre(N, a.change, 'change', 'Change');
      if (a.montant_origine !== undefined && a.montant_origine !== null) nombre(N, a.montant_origine, 'montant', 'Montant d’origine');
      if (a.change_date) date(N, a.change_date, 'Date du change');
      /* Ramenee a la devise de base, une vente n'a plus de change : en donner
         un serait l'oublier en silence. */
      const versBase = a.devise_origine === '' || a.devise_origine === N.deviseBase();
      exiger(!versBase || [a.montant_origine, a.change, a.change_date, a.change_source].every(x => x === undefined || x === null || x === ''),
        `Une vente en ${N.deviseBase()} n’a ni montant d’origine ni change : retire ces champs.`, 'valeur');
      if (a.compte_journal_id) exiger(N.comptesJournalVentes().some(c => c.id === a.compte_journal_id), 'Ce compte ne peut pas porter le journal des ventes.', 'valeur');
      const dev = N.deviseVenteOrigine(v);
      /* Absent : la valeur enregistree ; null ou vide : effacee. Un champ de
         change donne seul vaut pour la devise deja enregistree (l'app ne lit
         le change qu'avec sa devise) ; sur une vente en devise de base, il
         n'a pas de sens : refus plutot qu'oubli. */
      const garde = (x, ancien) => (x === undefined ? ancien : x);
      const changeSeul = a.devise_origine === undefined && ['montant_origine', 'change', 'change_date', 'change_source'].some(k => a[k] !== undefined);
      exiger(!changeSeul || dev !== N.deviseBase(), `Cette vente est en ${N.deviseBase()} : indique sa devise d’origine (devise_origine) avec le change.`, 'valeur');
      const saisi = {
        date: a.date ?? v.date, name: a.nom ?? v.name, note: a.note ?? v.note ?? '',
        gross: a.montant_brut ?? v.gross, realised: a.resultat ?? v.realised,
        compteJournal: a.compte_journal_id, realisedBasis: a.base_resultat,
        deviseOrigine: a.devise_origine !== undefined ? a.devise_origine : (changeSeul ? dev : undefined),
        grossOriginal: garde(a.montant_origine, v.grossOriginal), fxSell: garde(a.change, v.fxSell),
        fxDate: garde(a.change_date, v.fxDate), fxSource: garde(a.change_source, v.fxSource),
        feesEUR: a.frais === undefined ? v.feesEUR ?? '' : (a.frais ?? ''), orderId: a.reference_ordre ?? v.orderId,
      };
      if (v.declaree && saisi.deviseOrigine) {
        const devise = saisi.deviseOrigine;
        if (devise !== N.deviseBase()) {
          const taux = N.montantVenteConnu(saisi.fxSell);
          exiger(taux === null || taux > 0, 'Indique le taux de change de la vente.', 'valeur');
          if (taux !== null && (taux !== N.changeVenteEnregistre(v) || devise !== dev)) exiger(saisi.fxDate || String(saisi.fxSource || '').trim(), 'Indique la date ou la source du change.', 'valeur');
        }
      }
      if (v.declaree && montants && (N.montantVenteConnu(saisi.gross) !== N.montantVenteConnu(v.gross) || N.montantVenteConnu(saisi.realised) !== N.montantVenteConnu(v.realised))) {
        const err = N.verifierDeclaration(saisi);
        exiger(!err, err, 'valeur');
        v.gross = N.round2(N.num(saisi.gross));
        v.realised = N.round2(N.num(saisi.realised));
        v.invested = N.round2(v.gross - v.realised);
      }
      v.date = saisi.date || v.date;
      v.name = String(saisi.name || '').trim() || v.name;
      v.note = saisi.note || '';
      if (!creance) N.renseignerVenteJournal(v, saisi);
      return { resume: `Vente « ${v.name} » du ${v.date} modifiée` };
    },
  }),

  operation({
    nom: 'cancel_sale',
    titre: 'Annuler une vente',
    ecran: 'Marchés › Journal des ventes › vente › « Annuler cette vente » / « Retirer du journal »',
    source: 'store-05-analyses.js:1363 (annulerVente), app-08-actions-comptes.js:579 et :621 (annulations des ventes de biens et cessions)',
    description: 'Annule une vente du journal. Vente de titres : la ligne est reconstituée (prix de revient moyen) et le cash crédité repris. Vente notée pour mémoire : elle est retirée du journal. Vente d’un bien ou cession : bien, crédits, flux et cash sont restaurés.',
    niveau: 'renforce',
    entree: z.object({ vente_id: Id }).strict(),
    executer(N, a) {
      const { v, index } = vente(N, a.vente_id);
      /* del-sale (app-08-actions-marches.js:38) : la verification d'abord,
         puis annulerVente, qui route lui-meme vers la vente d'un bien ou la
         cession d'un placement. */
      const refus = v.declaree ? null : N.verifierAnnulation(index);
      exiger(!refus, refus, 'valeur');
      const r = N.annulerVente(index);
      exiger(r && !r.erreur, r?.erreur || 'Annulation refusée par le contrôle de l’application (le cash à reprendre n’est peut-être plus sur la part).', 'valeur');
      return { resume: `Vente « ${v.name} » du ${v.date} annulée` };
    },
  }),

  operation({
    nom: 'record_past_purchase',
    titre: 'Noter un achat passé',
    ecran: 'Marchés › Journal des achats › « Noter un achat passé »',
    source: 'store-02-bases-calcul-nommees.js:1088 (declarerAchat)',
    description: 'Ajoute au journal des achats un achat passé, pour mémoire : ni ligne, ni cash ne bougent.',
    entree: z.object({ date: DateJ, nom: Texte(NOM_MAX), quantite: Nombre, prix_unitaire: Nombre, devise: z.enum(['EUR', 'USD']), note: Texte(500).optional() }).strict(),
    executer(N, a) {
      nombre(N, a.quantite, 'quantite', 'Quantité'); nombre(N, a.prix_unitaire, 'prix', 'Prix');
      const r = N.declarerAchat({ date: a.date, name: a.nom, qty: a.quantite, price: a.prix_unitaire, currency: a.devise, note: a.note || '' });
      exiger(!r.erreur, r.erreur, 'valeur');
      return { resume: `Achat passé « ${a.nom} » noté`, cree: { achat_id: r.achat.id } };
    },
  }),

  operation({
    nom: 'update_purchase',
    titre: 'Modifier un achat noté',
    ecran: 'Marchés › Journal des achats › « Modifier cet achat »',
    source: 'store-02-bases-calcul-nommees.js:1099 (modifierAchat)',
    description: 'Corrige un achat du journal des achats.',
    entree: z.object({ achat_id: Id, date: DateJ.optional(), nom: Texte(NOM_MAX).optional(), quantite: Nombre.optional(), prix_unitaire: Nombre.optional(), devise: z.enum(['EUR', 'USD']).optional(), note: Texte(500).optional() }).strict(),
    executer(N, a) {
      const x = (N.Store.state.purchases || []).find(y => y.id === a.achat_id);
      exiger(x, `Achat introuvable : ${a.achat_id}.`, 'reference');
      if (a.quantite !== undefined) nombre(N, a.quantite, 'quantite', 'Quantité');
      if (a.prix_unitaire !== undefined) nombre(N, a.prix_unitaire, 'prix', 'Prix');
      const r = N.modifierAchat(a.achat_id, { date: a.date ?? x.date, name: a.nom ?? x.name, qty: a.quantite ?? x.qty, price: a.prix_unitaire ?? x.price, currency: a.devise ?? x.currency, note: a.note ?? x.note });
      exiger(!r.erreur, r.erreur, 'valeur');
      return { resume: `Achat « ${r.achat.name} » modifié` };
    },
  }),

  operation({
    nom: 'remove_purchase',
    titre: 'Retirer un achat du journal',
    ecran: 'Marchés › Journal des achats › « Retirer cet achat du journal »',
    source: 'store-02-bases-calcul-nommees.js:1107 (retirerAchat)',
    description: 'Retire un achat du journal des achats.',
    niveau: 'renforce',
    entree: z.object({ achat_id: Id }).strict(),
    executer(N, a) {
      const r = N.retirerAchat(a.achat_id);
      exiger(r, `Achat introuvable : ${a.achat_id}.`, 'reference');
      return { resume: `Achat « ${r.name} » retiré du journal` };
    },
  }),
];
