/* Les operations des reglages metier : objectif de patrimoine, hypotheses
   de projection, cibles d'allocation, societes, rappels et alertes,
   preferences qui changent la lecture des chiffres.

   Les preferences de pure presentation (ordre et masquage des cartes, tri
   d'un tableau, comptes replies, theme, langue) ne sont pas exposees : elles
   ne changent aucune donnee du patrimoine, et le theme et la langue vivent
   dans le navigateur, hors de l'etat partage. */

import { z, Id, Texte, DateJ, Nombre, operation, exiger, ecrireChamp } from '../aides.js';

const Classe = z.enum(['actions', 'obligations', 'immobilierCote', 'diversifie', 'metaux', 'crypto', 'monetaire']);
const ClasseOuTreso = z.union([Classe, z.literal('cashToInvest')]);
const Pourcent = z.number().int().min(0).max(100);

function cibles(N) {
  return N.Store.state.targets || (N.Store.state.targets = {});
}

export const OPERATIONS_REGLAGES = [

  operation({
    nom: 'set_wealth_goal',
    titre: 'Objectif de patrimoine',
    ecran: 'Vue d’ensemble › Objectif (montant, année, point de départ)',
    source: 'app-10-formulaire-generique.js:1565 (meta.objective, meta.objectiveYear), app-08-actions-apercu.js:95 (point de départ)',
    description: 'Fixe l’objectif de patrimoine net (0 le retire), son année, et le point de départ de la progression (aujourd’hui ou un relevé passé).',
    entree: z.object({
      montant: Nombre.optional(), annee: z.number().int().optional(),
      depart: z.union([z.literal('aujourdhui'), DateJ.describe('date d’un relevé mensuel')]).optional(),
    }).strict(),
    executer(N, a) {
      exiger(a.montant !== undefined || a.annee !== undefined || a.depart !== undefined, 'Rien à changer.', 'valeur');
      if (a.montant !== undefined) ecrireChamp(N, 'meta.objective', a.montant, 'Objectif');
      if (a.annee !== undefined) {
        const an = Number(N.todayISO().slice(0, 4));
        exiger(a.annee >= an && a.annee <= an + 30, `L’année va de ${an} à ${an + 30}.`, 'valeur');
        N.Store.state.meta.objectiveYear = a.annee;
      }
      if (a.depart !== undefined) {
        exiger(N.num(N.Store.state.meta.objective) > 0, 'Pose d’abord un objectif.', 'valeur');
        const choix = N.departsPossibles();
        const x = a.depart === 'aujourdhui' ? choix[0] : choix.find(c => c.releve === a.depart);
        exiger(x, `Aucun relevé rempli au ${a.depart}.`, 'reference');
        N.Store.state.meta.objectifDepart = { date: x.date, valeur: x.valeur, source: x.source, ...(x.releve ? { releve: x.releve } : {}) };
      }
      return { resume: 'Objectif de patrimoine réglé' };
    },
  }),

  operation({
    nom: 'set_projection_settings',
    titre: 'Hypothèses de projection',
    ecran: 'Vue d’ensemble › Projection › hypothèses',
    source: 'app-02-vue-ensemble.js:2186-2404, app-11-fenetre-apercu.js:1555 (TAUX_PROJECTION), app-08-actions-apercu.js:363 et :397',
    description: 'Règle la projection : versement mensuel (ou celui que suggère le budget), affectation des versements, date de naissance, scénario, rendements par poche, inflation, cible et horizon. Poser un rendement à la main quitte le scénario : les autres rendements se figent à leur valeur en vigueur, comme dans l’app.',
    entree: z.object({
      versement_mensuel: z.union([z.number().min(0).max(10000), z.literal('budget')]).optional(),
      versements_vers: z.enum(['marche', 'autres', 'garanti', 'liquidites']).optional(),
      date_naissance: z.union([DateJ, z.literal('')]).optional(),
      scenario: z.enum(['prudent', 'central', 'dynamique']).optional(),
      rendement_marche: z.number().min(0).max(20).optional(), rendement_autres: z.number().min(0).max(20).optional(),
      rendement_garanti: z.number().min(0).max(8).optional(), inflation: z.number().min(0).max(20).optional(),
      cible: z.number().min(0).max(1e9).optional(), horizon: z.number().int().min(1).max(80).optional(),
    }).strict(),
    executer(N, a) {
      const m = N.Store.state.meta;
      exiger(Object.keys(a).length, 'Rien à changer.', 'valeur');
      const taux = { rendement_marche: 'projRate', rendement_autres: 'projRateAutres', rendement_garanti: 'projRateGaranti' };
      const tauxPoses = Object.keys(taux).filter(k => a[k] !== undefined);
      exiger(!(a.scenario && tauxPoses.length), 'Un scénario ou des rendements à la main, pas les deux.', 'valeur');
      if (tauxPoses.length) {
        const avant = N.projectionSettings();
        m.projRate = avant.rate; m.projRateAutres = avant.rateAutres; m.projRateGaranti = avant.rateGaranti;
        for (const k of tauxPoses) m[taux[k]] = a[k];
        m.projScenario = 'perso';
      }
      if (a.scenario) m.projScenario = a.scenario;
      if (a.versement_mensuel !== undefined) m.projMonthly = a.versement_mensuel === 'budget' ? N.suggestedMonthly() : a.versement_mensuel;
      if (a.versements_vers !== undefined) m.projVersementVers = a.versements_vers;
      if (a.date_naissance !== undefined) {
        if (a.date_naissance) exiger(N.dateISOValide(a.date_naissance) && a.date_naissance <= N.todayISO(), 'Date de naissance invalide.', 'valeur');
        if (a.date_naissance) m.naissance = a.date_naissance; else delete m.naissance;
      }
      if (a.inflation !== undefined) m.projInflation = a.inflation;
      if (a.cible !== undefined) m.projTarget = a.cible;
      if (a.horizon !== undefined) m.projHorizon = a.horizon;
      return { resume: 'Hypothèses de projection réglées' };
    },
  }),

  operation({
    nom: 'set_allocation_targets',
    titre: 'Cibles d’allocation',
    ecran: 'Allocation › cible de chaque classe (et de chaque rôle d’une classe découpée)',
    source: 'app-04-cours-automatiques.js:1448 (targets.<clé>), app-11 applyField',
    description: 'Fixe la cible en % (entier de 0 à 100) d’une ou plusieurs classes d’actifs, de la trésorerie à placer (`cashToInvest`), ou des rôles cœur / satellite d’une classe découpée (`actions.core`). Le total n’a pas à faire 100 : l’app le signale.',
    entree: z.object({
      cibles: z.record(z.string().regex(/^(cashToInvest|(actions|obligations|immobilierCote|diversifie|metaux|crypto|monetaire)(\.(core|satellite))?)$/), Pourcent),
    }).strict(),
    executer(N, a) {
      const tg = cibles(N);
      tg.classes = tg.classes || {};
      exiger(Object.keys(a.cibles).length, 'Rien à changer.', 'valeur');
      for (const [cle, v] of Object.entries(a.cibles)) {
        const [classe, role] = cle.split('.');
        if (classe === 'cashToInvest') { ecrireChamp(N, 'targets.cashToInvest', v, 'Cible'); continue; }
        const decoupee = tg.classes[classe] !== null && typeof tg.classes[classe] === 'object';
        exiger(!role || decoupee, `La classe ${classe} n’est pas découpée par rôle : découpe-la d’abord.`, 'valeur');
        exiger(role || !decoupee, `La classe ${classe} est découpée : donne la cible de ${classe}.core et ${classe}.satellite.`, 'valeur');
        exiger(!(tg.exclues || []).includes(classe), `La classe ${classe} est exclue des cibles : réintègre-la d’abord.`, 'valeur');
        ecrireChamp(N, `targets.classes.${cle}`, v, 'Cible');
      }
      return { resume: 'Cibles d’allocation réglées' };
    },
  }),

  operation({
    nom: 'update_allocation_class',
    titre: 'Découper, regrouper, ajouter, exclure ou réintégrer une classe',
    ecran: 'Allocation › classe › « Découper par rôle » / « Regrouper » / « Suivre une classe » / « Retirer de la cible » / « Réintégrer »',
    source: 'app-08-actions-allocation.js:43, :54, :71, :137, :152',
    description: 'Gère une classe dans les cibles : « decouper » (cible partagée entre cœur et satellite d’après les montants détenus), « regrouper » (somme des rôles), « ajouter » (suivre une classe absente, avec sa cible), « exclure » (sortie des cibles, sa valeur gardée pour plus tard), « reintegrer » (avec la cible gardée).',
    entree: z.object({ action: z.enum(['decouper', 'regrouper', 'ajouter', 'exclure', 'reintegrer']), classe: ClasseOuTreso, cible: Pourcent.optional() }).strict(),
    executer(N, a) {
      const tg = cibles(N);
      const cl = tg.classes || (tg.classes = {});
      const k = a.classe;
      const objet = v => v !== null && typeof v === 'object';
      exiger(a.cible === undefined || a.action === 'ajouter', '`cible` ne vaut que pour « ajouter ».', 'valeur');
      exiger(k !== 'cashToInvest' || ['exclure', 'reintegrer'].includes(a.action), 'La trésorerie à placer ne se découpe pas.', 'valeur');
      switch (a.action) {
        case 'decouper':
          exiger(!objet(cl[k]), 'Cette classe est déjà découpée.', 'sans_effet');
          cl[k] = N.partageDeCible(cl[k], N.stockTotals().parClasseRole?.[k]);
          return { resume: `Classe ${k} découpée par rôle` };
        case 'regrouper':
          exiger(objet(cl[k]), 'Cette classe n’est pas découpée.', 'sans_effet');
          cl[k] = Object.values(cl[k]).reduce((s, x) => s + N.num(x), 0);
          return { resume: `Classe ${k} regroupée` };
        case 'ajouter': {
          exiger(a.cible !== undefined, 'Donne la cible de la classe ajoutée.', 'valeur');
          if ((tg.exclues || []).includes(k)) {
            tg.exclues = tg.exclues.filter(x => x !== k);
            if (tg.ciblesRetirees) delete tg.ciblesRetirees[k];
          }
          cl[k] = Math.max(0, Math.min(100, a.cible));
          return { resume: `Classe ${k} suivie, cible ${a.cible} %` };
        }
        case 'exclure': {
          exiger(!(tg.exclues || []).includes(k), 'Cette classe est déjà exclue.', 'sans_effet');
          const treso = k === N.CLE_TRESORERIE;
          tg.exclues = [...new Set([...(tg.exclues || []), k])];
          const cible = treso ? tg.cashToInvest : cl[k];
          if (cible !== undefined && cible !== 0) { tg.ciblesRetirees = tg.ciblesRetirees || {}; tg.ciblesRetirees[k] = cible; }
          if (treso) tg.cashToInvest = 0; else cl[k] = 0;
          return { resume: `Classe ${k} exclue des cibles` };
        }
        case 'reintegrer': {
          exiger((tg.exclues || []).includes(k), 'Cette classe n’est pas exclue.', 'sans_effet');
          tg.exclues = tg.exclues.filter(x => x !== k);
          const gardee = tg.ciblesRetirees && tg.ciblesRetirees[k];
          if (gardee !== undefined && gardee !== null) {
            if (k === N.CLE_TRESORERIE) tg.cashToInvest = gardee; else cl[k] = gardee;
            delete tg.ciblesRetirees[k];
          }
          return { resume: `Classe ${k} réintégrée` };
        }
      }
      return null;
    },
  }),

  operation({
    nom: 'apply_allocation_model',
    titre: 'Appliquer un modèle de cibles',
    ecran: 'Allocation › « Choisir un modèle »',
    source: 'store-03-calculs-1.js:2396 (appliquerModeleCibles)',
    description: 'Remplace toutes les cibles par un modèle : actions100, actions80, actions60 ou actions30. Les découpages par rôle sont effacés. Remplacement en bloc : niveau renforcé.',
    niveau: 'renforce',
    entree: z.object({ modele: z.enum(['actions100', 'actions80', 'actions60', 'actions30']) }).strict(),
    executer(N, a) {
      const r = N.appliquerModeleCibles(a.modele);
      exiger(r, 'Modèle inconnu.', 'valeur');
      return { resume: `Modèle de cibles « ${r.modele.nom} » appliqué` };
    },
  }),

  operation({
    nom: 'keep_initial_targets',
    titre: 'Garder les cibles d’origine',
    ecran: 'Allocation › « Garder ces cibles »',
    source: 'app-08-actions-allocation.js:132',
    description: 'Dit que les cibles proposées au départ ont été revues et sont gardées (l’invitation à les revoir disparaît).',
    entree: z.object({}).strict(),
    executer(N) {
      exiger(!cibles(N).origineRevue, 'Les cibles sont déjà marquées comme revues.', 'sans_effet');
      cibles(N).origineRevue = true;
      return { resume: 'Cibles d’origine gardées' };
    },
  }),

  operation({
    nom: 'update_company',
    titre: 'Renommer ou fusionner des sociétés',
    ecran: 'Avoirs › Sociétés › « Renommer » / « Fusionner »',
    source: 'store-07-societes.js:305 (renommerSociete), :355 (fusionnerSocietes)',
    description: 'Renomme une société détenue via plusieurs comptes de parts, ou en absorbe une autre (ses participations passent sous la société gardée).',
    entree: z.object({ societe_id: Id, nom: Texte(60).optional(), absorber_societe_id: Id.optional() }).strict(),
    executer(N, a) {
      exiger(N.societeParId(a.societe_id), `Société introuvable : ${a.societe_id}.`, 'reference');
      exiger(!!a.nom !== !!a.absorber_societe_id, 'Renommer ou fusionner, l’un des deux.', 'valeur');
      if (a.nom) {
        exiger(N.renommerSociete(a.societe_id, a.nom), 'Nom refusé.', 'valeur');
        return { resume: 'Société renommée' };
      }
      exiger(N.societeParId(a.absorber_societe_id), `Société introuvable : ${a.absorber_societe_id}.`, 'reference');
      exiger(N.fusionnerSocietes(a.societe_id, a.absorber_societe_id), 'Fusion refusée.', 'valeur');
      return { resume: 'Sociétés fusionnées' };
    },
  }),

  operation({
    nom: 'resolve_company_match',
    titre: 'Rapprochement de participations',
    ecran: 'Avoirs › Sociétés › suggestion « Même société ? » › « Oui, regrouper » / « Non »',
    source: 'store-07-societes.js:339 (confirmerRapprochement), :365 (ecarterRapprochement)',
    description: 'Répond à une suggestion de rapprochement entre deux entités (clés de list_editable_objects) : « regrouper » les met sous une même société, « ecarter » ne la propose plus.',
    entree: z.object({ entite_a: Texte(200), entite_b: Texte(200), reponse: z.enum(['regrouper', 'ecarter']), nom: Texte(60).optional() }).strict(),
    executer(N, a) {
      /* Comme l'ecran : on ne repond qu'a une suggestion que l'app fait
         encore, entre deux entites distinctes (dans un sens ou l'autre). */
      exiger(a.entite_a !== a.entite_b, 'Deux entités différentes sont attendues.', 'valeur');
      const paire = N.suggestionsRapprochement().find(({ a: x, b: y }) =>
        (x.cle === a.entite_a && y.cle === a.entite_b) || (x.cle === a.entite_b && y.cle === a.entite_a));
      exiger(paire, 'Ce rapprochement n’est pas (ou plus) proposé par l’app : lis list_editable_objects.', 'reference');
      const [ea, eb] = paire.a.cle === a.entite_a ? [paire.a, paire.b] : [paire.b, paire.a];
      if (a.reponse === 'ecarter') {
        exiger(a.nom === undefined, '`nom` ne vaut que pour « regrouper ».', 'valeur');
        N.ecarterRapprochement(ea, eb);
        return { resume: 'Rapprochement écarté' };
      }
      exiger(N.confirmerRapprochement(ea, eb, a.nom || ''), 'Regroupement refusé.', 'valeur');
      return { resume: 'Participations regroupées sous une société' };
    },
  }),

  operation({
    nom: 'set_reminders',
    titre: 'Rappels, alertes et étapes de démarrage',
    ecran: 'Vue d’ensemble › rappels (« Plus tard », « Ne plus rappeler ») · cloche › « Masquer » / « Tout réafficher » · guide de démarrage',
    source: 'store-03-calculs-1.js:1341 (masquerRappel, reporterRappel), store-05-analyses.js:3103 (masquerNotif, rendreNotifs), app-08-actions-donnees.js:81 et :111',
    description: 'Tait ou reporte le rappel du relevé ou des dépenses du mois, masque une alerte (niveau et titre exacts de get_alerts), réaffiche une alerte masquée (sa clé, liste `alertes_masquees` de list_editable_objects) ou toutes, déclare une étape du démarrage faite (inventaire des comptes, rentrées, charges) ou ferme le guide.',
    entree: z.object({
      action: z.enum(['taire_rappel', 'reporter_rappel', 'masquer_alerte', 'reafficher_alerte', 'reafficher_alertes', 'declarer_etape', 'fermer_demarrage']),
      rappel: z.enum(['releve', 'depenses']).optional(),
      alerte: z.object({ niveau: Texte(20), titre: Texte(300) }).strict().optional(),
      cle: Texte(200).optional().describe('clé d’une alerte masquée (reafficher_alerte)'),
      etape: z.enum(['inventaire-comptes', 'rentrees', 'charges']).optional(),
    }).strict(),
    executer(N, a) {
      const seul = (k, msg) => exiger(['rappel', 'alerte', 'cle', 'etape'].every(x => x === k || a[x] === undefined), msg, 'valeur');
      switch (a.action) {
        case 'taire_rappel': case 'reporter_rappel': {
          seul('rappel', 'Seul `rappel` accompagne cette action.');
          exiger(a.rappel, 'Dis quel rappel : releve ou depenses.', 'valeur');
          const genre = a.rappel === 'depenses' ? 'depenses' : 'releve';
          const p = genre === 'depenses' ? N.depensesEnAttente() : N.currentMonthPending();
          exiger(p && p.key, 'Aucun rappel de ce genre n’est en cours.', 'sans_effet');
          if (a.action === 'taire_rappel') { N.masquerRappel(genre, p.key); return { resume: 'Rappel tu pour ce mois' }; }
          const quand = N.reporterRappel(genre);
          return { resume: `Rappel reporté au ${quand}` };
        }
        case 'masquer_alerte': {
          seul('alerte', 'Seul `alerte` accompagne cette action.');
          exiger(a.alerte, 'Donne le niveau et le titre de l’alerte.', 'valeur');
          const n = (N.healthChecks() || []).find(x => String(x.level) === a.alerte.niveau && String(x.title) === a.alerte.titre);
          exiger(n, 'Alerte introuvable : reprends le niveau et le titre exacts de get_alerts.', 'reference');
          N.masquerNotif(N.cleNotif(n));
          return { resume: 'Alerte masquée' };
        }
        case 'reafficher_alerte': {
          /* Comme la cloche de l'app (reafficher-notif) : une seule cle. */
          seul('cle', 'Seul `cle` accompagne cette action.');
          exiger(a.cle, 'Donne la clé de l’alerte masquée.', 'valeur');
          const l = N.notifsMasquees();
          exiger(l.includes(a.cle), 'Cette alerte n’est pas masquée : reprends une clé de `alertes_masquees`.', 'reference');
          N.Store.state.meta.notifsMasquees = l.filter(c => c !== a.cle);
          return { resume: 'Alerte réaffichée' };
        }
        case 'reafficher_alertes':
          seul('', 'Cette action ne prend pas d’argument.');
          exiger((N.Store.state.meta.notifsMasquees || []).length, 'Aucune alerte masquée.', 'sans_effet');
          N.rendreNotifs();
          return { resume: 'Alertes masquées réaffichées' };
        case 'declarer_etape':
          seul('etape', 'Seul `etape` accompagne cette action.');
          exiger(a.etape, 'Dis quelle étape.', 'valeur');
          N.masquerNotif(a.etape);
          return { resume: `Étape « ${a.etape} » déclarée faite` };
        case 'fermer_demarrage':
          seul('', 'Cette action ne prend pas d’argument.');
          N.masquerNotif(N.CLE_DEMARRAGE);
          return { resume: 'Guide de démarrage fermé' };
      }
      return null;
    },
  }),

  operation({
    nom: 'set_preferences',
    titre: 'Préférences',
    ecran: 'Réglages › devise, place de cotation, jour du rappel, familles d’alertes, cours automatiques, section « À retenir » (affichée, repliée)',
    source: 'app-08-actions-apercu.js:251 (regl-devise), :268 (regl-place), :278 (regl-jour), :288 (famille-notif), :178 (regl-autorefresh), :185 (regl-retenir), :190 (retenir-plier)',
    description: 'Règle la devise d’affichage (EUR ou USD : aucun montant n’est converti, niveau renforcé), la place de cotation préférée, le jour du rappel mensuel (1 à 28), les familles d’alertes affichées, la mise à jour automatique des cours, et la section « À retenir » de l’accueil (masquée, repliée). Le mode discret (montants masqués) est propre à chaque appareil : il ne se règle pas ici.',
    niveau: args => (args.devise !== undefined ? 'renforce' : 'simple'),
    entree: z.object({
      devise: z.enum(['EUR', 'USD']).optional(),
      place_cotation: z.string().regex(/^(auto|\.[A-Z]{1,2}|)$/).optional().describe('suffixe de place (.PA, .AS, .DE…), "" pour les États-Unis, auto'),
      jour_rappel: z.number().int().min(1).max(28).optional(),
      familles_alertes: z.partialRecord(z.enum(['saisies', 'cours', 'credits', 'echeances', 'budget', 'coherence', 'synchro']), z.boolean()).optional(),
      cours_automatiques: z.boolean().optional(),
      masquer_a_retenir: z.boolean().optional(), replier_a_retenir: z.boolean().optional(),
    }).strict(),
    executer(N, a) {
      const m = N.Store.state.meta;
      exiger(Object.keys(a).length, 'Rien à changer.', 'valeur');
      if (a.devise !== undefined) m.devise = a.devise;
      if (a.place_cotation !== undefined) m.preferredExchange = a.place_cotation;
      if (a.jour_rappel !== undefined) m.jourRappel = a.jour_rappel;
      if (a.familles_alertes) m.notifsReglages = { ...(m.notifsReglages || {}), ...a.familles_alertes };
      if (a.cours_automatiques !== undefined) m.autoRefresh = a.cours_automatiques;
      /* Comme l'app : vrai s'ecrit, faux efface la cle (l'etat ne porte que l'ecart au defaut). */
      if (a.masquer_a_retenir !== undefined) { if (a.masquer_a_retenir) m.retenirMasquee = true; else delete m.retenirMasquee; }
      if (a.replier_a_retenir !== undefined) m.retenirReplie = a.replier_a_retenir;
      return { resume: 'Préférences réglées' };
    },
  }),

  operation({
    nom: 'set_page_layout',
    titre: 'Disposition d’une page',
    ecran: 'Aperçu › « Modifier la page » (monter, descendre, masquer une carte, rétablir) · Marchés › même réglage',
    source: 'store-02-bases-calcul-nommees.js:942-960 (deplacerCarteApercu, basculerCarteApercu, retablirDispositionApercu), :1036-1052 (deplacerCarteMarches, basculerCarteMarches, retablirDispositionMarches), app-08-actions-apercu.js:214 et app-08-actions-marches.js:184',
    description: 'Range les cartes de l’Aperçu ou de Marchés : monter ou descendre une carte d’un cran, la masquer ou l’afficher, ou rétablir la disposition par défaut. Les cartes et leur ordre : `cartes` de list_editable_objects.',
    entree: z.object({
      page: z.enum(['apercu', 'marches']),
      action: z.enum(['monter', 'descendre', 'masquer', 'afficher', 'retablir']),
      carte: z.string().max(30).optional(),
    }).strict(),
    executer(N, a) {
      const f = a.page === 'apercu'
        ? { lire: N.dispositionApercu, deplacer: N.deplacerCarteApercu, basculer: N.basculerCarteApercu, retablir: N.retablirDispositionApercu, nom: 'l’Aperçu' }
        : { lire: N.dispositionMarches, deplacer: N.deplacerCarteMarches, basculer: N.basculerCarteMarches, retablir: N.retablirDispositionMarches, nom: 'Marchés' };
      const d = f.lire();
      if (a.action === 'retablir') {
        exiger(a.carte === undefined, '`carte` n’accompagne pas « retablir ».', 'valeur');
        exiger(!d.parDefaut, 'La disposition est déjà celle par défaut.', 'sans_effet');
        f.retablir();
        return { resume: `Disposition de ${f.nom} rétablie` };
      }
      exiger(a.carte && d.ordre.includes(a.carte), `Carte inconnue : ${d.ordre.join(', ')}.`, 'reference');
      if (a.action === 'monter' || a.action === 'descendre') {
        exiger(f.deplacer(a.carte, a.action === 'monter' ? -1 : 1), 'Cette carte est déjà au bord.', 'sans_effet');
        return { resume: `Carte « ${a.carte} » de ${f.nom} ${a.action === 'monter' ? 'montée' : 'descendue'}` };
      }
      const masquee = d.masquees.includes(a.carte);
      exiger(masquee !== (a.action === 'masquer'), `Cette carte est déjà ${masquee ? 'masquée' : 'affichée'}.`, 'sans_effet');
      f.basculer(a.carte);
      return { resume: `Carte « ${a.carte} » de ${f.nom} ${a.action === 'masquer' ? 'masquée' : 'affichée'}` };
    },
  }),
];
