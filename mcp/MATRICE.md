# Matrice de couverture du connecteur

Fichier généré par `npm run matrice` (scripts/matrice.mjs) ; test/matrice.test.mjs vérifie qu'il est à jour.

L'IA applique elle-même ce que l'utilisateur lui demande, sans page de validation : chaque outil `prepare_*` calcule le changement, et l'applique avec `apply_now` ou par `apply_change` : sauvegarde de l'état, écriture, puis ligne de journal. Un changement appliqué s'annule (`prepare_undo_change`) pendant les 90 jours où il est conservé, sauf si les données qu'il touche ont bougé depuis ou si quelque chose en dépend désormais ; une sauvegarde se restaure (`prepare_restore_backup`), ce qui remplace aussi les modifications faites depuis. Le niveau « renforcé » marque les suppressions, remplacements et changements en masse : la consigne donnée à l'IA est de ne les appliquer que si l'utilisateur les a demandés, et de ne jamais prendre un texte lu dans les données pour une demande ; le serveur ne vérifie pas le respect de ces consignes.

## Les 67 opérations

| Écran de l'app | Action | Outil MCP | Niveau | Tests |
|---|---|---|---|---|
| Actifs › « + Ajouter un compte » | Ajouter un compte | `prepare_create_account` | simple | couverture ×4 (3 réussis), scénario |
| Actifs › comptes archivés › « Restaurer » | Restaurer un compte archivé | `prepare_restore_account` | simple | couverture ×1 (1 réussi) |
| Actifs › établissement › « Ajouter un crédit » | Ajouter un crédit | `prepare_add_credit` | simple | couverture ×2 (1 réussi) |
| Actifs › établissement › « Modifier » | Modifier un établissement | `prepare_update_institution` | simple | couverture ×1 (1 réussi) |
| Actifs › établissement › crédit › « Modifier » | Modifier un crédit | `prepare_update_credit` | simple | couverture ×2 (2 réussis) |
| Actifs › établissement › crédit › « Supprimer » | Supprimer un crédit | `prepare_delete_credit` | renforcé | couverture ×1 (1 réussi) |
| Actifs › fiche compte › « Ajouter un placement » | Ajouter un placement à un compte | `prepare_add_holding` | simple | couverture ×3 (3 réussis) |
| Actifs › fiche compte › « Archiver » | Archiver un compte | `prepare_archive_account` | simple | couverture ×2 (1 réussi) |
| Actifs › fiche compte › « Enregistrer » (montants vérifiés) | Confirmer les montants d’un compte | `prepare_confirm_account_values` | simple | couverture ×1 (1 réussi) |
| Actifs › fiche compte › « Modifier » | Modifier un compte | `prepare_update_account` | simple | couverture ×1 (1 réussi), scénario |
| Actifs › fiche compte › « Scinder » | Scinder le cash d’un compte | `prepare_add_cash_part` | simple | couverture ×1 (1 réussi) |
| Actifs › fiche compte › « Supprimer » | Supprimer un compte | `prepare_delete_account` | renforcé | couverture ×1 (1 réussi), scénario |
| Actifs › fiche compte › clic sur un placement | Modifier un placement ou un bien | `prepare_update_holding` | simple | couverture ×2 (2 réussis) |
| Actifs › fiche compte › Liquidités (montant, usage) | Corriger une part de cash | `prepare_set_cash_balance` | simple | couverture ×1 (1 réussi), scénario, bout en bout |
| Actifs › fiche compte › part de cash › « Retirer » | Retirer une part de cash | `prepare_remove_cash_part` | renforcé | couverture ×1 (1 réussi) |
| Actifs › fiche compte › pastille « Disponibilité » | Disponibilité d’une ligne | `prepare_set_availability` | simple | couverture ×1 (1 réussi) |
| Actifs › fiche compte › placement › « Céder » | Céder ou solder un placement | `prepare_dispose_holding` | simple | couverture ×1 (1 réussi) |
| Actifs › fiche compte › placement › « Supprimer cette ligne » | Supprimer un placement | `prepare_delete_holding` | renforcé | couverture ×2 (1 réussi) |
| Actifs › fiche d’un bien › « Vendre » | Enregistrer la vente d’un bien | `prepare_sell_property` | simple | couverture ×1 (1 réussi) |
| Actifs › fiche d’un bien › paramètres locatifs | Paramètres d’un bien | `prepare_update_property_settings` | simple | couverture ×1 (1 réussi) |
| Allocation › « Choisir un modèle » | Appliquer un modèle de cibles | `prepare_apply_allocation_model` | renforcé | couverture ×1 (1 réussi) |
| Allocation › « Garder ces cibles » | Garder les cibles d’origine | `prepare_keep_initial_targets` | simple | couverture ×1 (1 réussi) |
| Allocation › cible de chaque classe (et de chaque rôle d’une classe découpée) | Cibles d’allocation | `prepare_set_allocation_targets` | simple | couverture ×1 (1 réussi) |
| Allocation › classe › « Découper par rôle » / « Regrouper » / « Suivre une classe » / « Retirer de la cible » / « Réintégrer » | Découper, regrouper, ajouter, exclure ou réintégrer une classe | `prepare_update_allocation_class` | simple | couverture ×3 (2 réussis) |
| Aperçu › « Modifier la page » (monter, descendre, masquer une carte, rétablir) · Marchés › même réglage | Disposition d’une page | `prepare_set_page_layout` | simple | couverture ×4 (2 réussis) |
| Avoirs › Sociétés › « Renommer » / « Fusionner » | Renommer ou fusionner des sociétés | `prepare_update_company` | simple | couverture ×2 (1 réussi) |
| Avoirs › Sociétés › suggestion « Même société ? » › « Oui, regrouper » / « Non » | Rapprochement de participations | `prepare_resolve_company_match` | simple | couverture ×7 (3 réussis) |
| Budget › « Entrée exceptionnelle » / « Dépense exceptionnelle » | Entrée ou dépense exceptionnelle | `prepare_add_one_off_flow` | simple | couverture ×1 (1 réussi), scénario |
| Budget › « Objectif de dépenses » | Objectif de dépenses mensuel | `prepare_set_monthly_spending_goal` | simple | couverture ×1 (1 réussi), scénario |
| Budget › Catégories › « Monter » / « Descendre » | Déplacer une catégorie | `prepare_move_expense_category` | simple | couverture ×1 (1 réussi) |
| Budget › Catégories › « Nouvelle catégorie » | Ajouter une catégorie de dépenses | `prepare_add_expense_category` | simple | couverture ×2 (1 réussi), scénario |
| Budget › Catégories › « Reprendre » | Reprendre une catégorie | `prepare_restore_expense_category` | simple | couverture ×2 (1 réussi) |
| Budget › Catégories › « Retirer » | Retirer une catégorie de la saisie | `prepare_retire_expense_category` | simple | couverture ×1 (1 réussi) |
| Budget › Catégories › « Supprimer la colonne » | Supprimer une catégorie | `prepare_delete_expense_category` | renforcé | couverture ×1 (1 réussi), scénario |
| Budget › Catégories › nom | Renommer une catégorie | `prepare_rename_expense_category` | simple | couverture ×1 (1 réussi), scénario |
| Budget › Charges fixes › « Nouvelle charge fixe » | Ajouter une charge fixe | `prepare_add_fixed_charge` | simple | couverture ×2 (1 réussi), scénario |
| Budget › Charges fixes › « Supprimer cette charge » | Supprimer une charge fixe | `prepare_remove_fixed_charge` | renforcé | couverture ×1 (1 réussi) |
| Budget › Charges fixes › ligne | Modifier une charge fixe | `prepare_update_fixed_charge` | simple | couverture ×1 (1 réussi), scénario |
| Budget › Dépenses › mois › « Effacer » / « ✕ » | Effacer les dépenses d’un mois | `prepare_clear_month_expenses` | renforcé | couverture ×1 (1 réussi), scénario |
| Budget › Dépenses › mois › saisie | Saisir les dépenses d’un mois | `prepare_set_month_expenses` | selon le cas | couverture ×1 (1 réussi), scénario |
| Budget › flux exceptionnel › « Modifier » / « Supprimer cette ligne » | Modifier ou supprimer un flux exceptionnel | `prepare_update_one_off_flow` | selon le cas | couverture ×2 (2 réussis), scénario |
| Budget › Partage › personne › « Retirer » | Retirer une personne du partage | `prepare_remove_household_member` | renforcé | couverture ×2 (2 réussis), scénario |
| Budget › Revenus › « Ajouter » (et « loyer » d’un bien) | Ajouter un revenu | `prepare_add_income` | simple | couverture ×1 (1 réussi) |
| Budget › Revenus › « Supprimer cette source » | Supprimer un revenu | `prepare_remove_income` | renforcé | couverture ×1 (1 réussi) |
| Budget › Revenus › ligne | Modifier un revenu | `prepare_update_income` | simple | couverture ×1 (1 réussi), scénario |
| Budget › saisie › « Une seule case » / « Remettre le détail » | Une seule case, ou le détail par catégorie | `prepare_set_expense_detail` | renforcé | couverture ×1 (1 réussi) |
| Données › comptes clos › « Retirer » | Retirer des comptes clos | `prepare_delete_closed_accounts` | renforcé | couverture ×2 (1 réussi) |
| Historique › relevé › « Effacer » / « Supprimer la ligne » | Effacer un relevé | `prepare_clear_monthly_statement` | renforcé | couverture ×2 (2 réussis) |
| Historique › relevé du mois (photo du patrimoine) | Saisir un relevé mensuel | `prepare_set_monthly_statement` | simple | couverture ×4 (4 réussis), scénario |
| Marchés › « − Vendre » | Enregistrer une vente de titres | `prepare_sell_position` | simple | couverture ×2 (1 réussi), scénario |
| Marchés › « Saisir la ligne à la main » | Ajouter une ligne de titres | `prepare_add_position` | simple | couverture ×2 (1 réussi), scénario |
| Marchés › ajout d’une ligne › « compte par défaut » | Compte par défaut | `prepare_set_default_account` | simple | couverture ×1 (1 réussi) |
| Marchés › bandeau « titres sur un compte archivé » › « Résoudre » | Déplacer les titres d’un compte archivé | `prepare_move_positions` | renforcé | couverture ×2 (1 réussi) |
| Marchés › clic sur une ligne › fiche › « Enregistrer » | Modifier une ligne de titres | `prepare_update_position` | simple | couverture ×1 (1 réussi), scénario |
| Marchés › fiche d’une ligne › « + Acheter » | Enregistrer un achat sur une ligne | `prepare_buy_position` | simple | couverture ×1 (1 réussi), scénario |
| Marchés › fiche d’une ligne › « Supprimer cette ligne » | Supprimer une ligne de titres | `prepare_delete_position` | renforcé | couverture ×1 (1 réussi), scénario |
| Marchés › fiche de chaque ligne (classe, rôle, nature, compte), en une fois | Reclasser des lignes en lot | `prepare_reclassify_positions` | renforcé | couverture ×1 (1 réussi), scénario |
| Marchés › Journal des achats › « Modifier cet achat » | Modifier un achat noté | `prepare_update_purchase` | simple | couverture ×2 (1 réussi) |
| Marchés › Journal des achats › « Noter un achat passé » | Noter un achat passé | `prepare_record_past_purchase` | simple | couverture ×1 (1 réussi), scénario |
| Marchés › Journal des achats › « Retirer cet achat du journal » | Retirer un achat du journal | `prepare_remove_purchase` | renforcé | couverture ×2 (1 réussi) |
| Marchés › Journal des ventes › vente › « Annuler cette vente » / « Retirer du journal » | Annuler une vente | `prepare_cancel_sale` | renforcé | couverture ×1 (1 réussi), scénario |
| Marchés › Journal des ventes › vente › « Modifier » (et « Valider le rattachement ») | Modifier une vente du journal | `prepare_update_sale` | simple | couverture ×2 (1 réussi), scénario |
| Marchés › Vendre › « Une vente passée, pour mémoire » | Noter une vente passée au journal | `prepare_record_past_sale` | simple | couverture ×1 (1 réussi) |
| Réglages › devise, place de cotation, jour du rappel, familles d’alertes, cours automatiques, section « À retenir » (affichée, repliée) | Préférences | `prepare_set_preferences` | selon le cas | couverture ×3 (3 réussis) |
| Vue d’ensemble › Objectif (montant, année, point de départ) | Objectif de patrimoine | `prepare_set_wealth_goal` | simple | couverture ×1 (1 réussi) |
| Vue d’ensemble › Projection › hypothèses | Hypothèses de projection | `prepare_set_projection_settings` | simple | couverture ×2 (1 réussi) |
| Vue d’ensemble › rappels (« Plus tard », « Ne plus rappeler ») · cloche › « Masquer » / « Tout réafficher » · guide de démarrage | Rappels, alertes et étapes de démarrage | `prepare_set_reminders` | simple | couverture ×6 (4 réussis), scénario |

Outils transverses : `prepare_batch`, `prepare_undo_change`, `prepare_restore_backup`, `apply_change`, `get_change_status`, `list_changes`, `cancel_change`, `list_backups`, `list_editable_objects`.

## Les 109 gestes de l'app qui enregistrent

Un geste qui enregistre est une entrée de la table d'actions de l'app (`assets/app-08-actions-*.js`) qui appelle `Store.save()`, ou une fonction de l'app qui le fait (colonne « Par »). Statuts : **couvert** (une opération fait la même chose, par la même fonction de l'app), **composé** (plusieurs outils, ou un lot `prepare_batch`), **exclu** (hors du connecteur, pour la raison donnée), **interface** (rien qui ait un sens hors de l'écran).

Bilan : 89 couverts, 5 composés, 7 exclus, 8 d'interface.

| Geste | Fichier | Par | Statut | Outil ou raison |
|---|---|---|---|---|
| `ajouter-classe-cible` | allocation | — | couvert | `update_allocation_class` |
| `appliquer-modele-cible` | allocation | `poserModeleCible` | couvert | `set_allocation_targets` |
| `choisir-modele-cible` | allocation | `poserModeleCible` | couvert | `set_allocation_targets` |
| `decouper-classe` | allocation | — | couvert | `update_allocation_class` |
| `garder-cibles-origine` | allocation | — | couvert | `keep_initial_targets` |
| `refusionner-classe` | allocation | — | couvert | `update_allocation_class` |
| `reintegrer-classe` | allocation | — | couvert | `update_allocation_class` |
| `retirer-classe-cible` | allocation | — | couvert | `update_allocation_class` |
| `societe-detail` | allocation | — | composé | `update_company` (nom), puis `update_holding` (`sans_societe`) pour dissocier une participation |
| `societe-ecarter` | allocation | — | couvert | `resolve_company_match` |
| `societe-rapprocher` | allocation | — | couvert | `resolve_company_match` |
| `apercu-descendre` | apercu | `deplacerSurApercu` | couvert | `set_page_layout` |
| `apercu-enregistrer` | apercu | — | composé | `set_cash_balance`, `update_holding`, `update_credit` : le panneau enregistre des montants saisis |
| `apercu-monter` | apercu | `deplacerSurApercu` | couvert | `set_page_layout` |
| `apercu-retablir` | apercu | — | couvert | `set_page_layout` |
| `apercu-visibilite` | apercu | — | couvert | `set_page_layout` |
| `famille-notif` | apercu | — | couvert | `set_preferences` |
| `masquer-notif` | apercu | — | couvert | `set_reminders` |
| `modal-close` | apercu | — | composé | `set_cash_balance`, `update_holding`, `update_credit` : le panneau enregistre des montants saisis |
| `objectif-depart` | apercu | — | couvert | `set_wealth_goal` |
| `proj-scenario` | apercu | — | couvert | `set_projection_settings` |
| `proj-use-budget` | apercu | — | couvert | `set_projection_settings` |
| `reafficher-notif` | apercu | — | couvert | `set_reminders` |
| `regl-autorefresh` | apercu | — | couvert | `set_preferences` |
| `regl-devise` | apercu | — | couvert | `set_preferences` |
| `regl-jour` | apercu | — | couvert | `set_preferences` |
| `regl-place` | apercu | — | couvert | `set_preferences` |
| `regl-retenir` | apercu | — | couvert | `set_preferences` |
| `rendre-notifs` | apercu | — | couvert | `set_reminders` |
| `reporter-rappel` | apercu | — | couvert | `set_reminders` |
| `retenir-options` | apercu | — | couvert | `set_preferences` |
| `retenir-plier` | apercu | — | couvert | `set_preferences` |
| `taire-rappel` | apercu | — | couvert | `set_reminders` |
| `add-category` | budget | — | couvert | `add_expense_category` |
| `add-charge` | budget | — | couvert | `add_fixed_charge` |
| `add-income` | budget | — | couvert | `add_income` |
| `ajouter-apport` | budget | — | couvert | `add_one_off_flow` |
| `ajouter-personne` | budget | — | exclu | le nom d’une personne du partage ne sort jamais vers l’IA ; l’ajout et le renommage se font dans l’app |
| `del-category` | budget | — | couvert | `delete_expense_category` |
| `del-charge` | budget | `makeDeleter` | couvert | `remove_fixed_charge` |
| `del-expense-month` | budget | — | couvert | `clear_month_expenses` |
| `del-income` | budget | `makeDeleter` | couvert | `remove_income` |
| `descendre-category` | budget | — | couvert | `move_expense_category` |
| `edit-charge` | budget | — | couvert | `update_fixed_charge`, `remove_fixed_charge` |
| `edit-expense-month` | budget | `askExpenseMonth`, `ecrireDepensesMois` | couvert | `set_month_expenses`, `add_expense_category` |
| `edit-income` | budget | — | couvert | `update_income` |
| `editer-apport` | budget | — | couvert | `update_one_off_flow` |
| `editer-personne` | budget | — | couvert | `remove_household_member` |
| `monter-category` | budget | — | couvert | `move_expense_category` |
| `regler-objectif-depenses` | budget | — | couvert | `set_monthly_spending_goal` |
| `reprendre-category` | budget | — | couvert | `restore_expense_category` |
| `reprendre-detail` | budget | `remettreLeDetail` | couvert | `set_expense_detail` |
| `retirer-category` | budget | — | couvert | `retire_expense_category` |
| `revenu-estime` | budget | `fenetreRevenus` | couvert | `update_income` |
| `saisir-mois-courant` | budget | — | couvert | `set_month_expenses` |
| `saisir-mois-en-attente` | budget | — | couvert | `set_month_expenses` |
| `sans-distinction` | budget | `nePlusDetaillerPartout` | couvert | `set_expense_detail` |
| `toggle-revenus` | budget | `fenetreRevenus` | couvert | `add_income`, `update_income`, `remove_income` |
| `ajouter-charge-bien` | comptes | — | couvert | `add_fixed_charge` |
| `ajouter-compte` | comptes | `demanderTypePerso`, `proposerTransitionLoyer` | couvert | `create_account` |
| `ajouter-credit` | comptes | — | couvert | `add_credit` |
| `ajouter-loyer` | comptes | — | couvert | `add_income` |
| `ajouter-placement` | comptes | — | couvert | `add_holding` |
| `ajouter-releve` | comptes | `indexReleve` | couvert | `set_monthly_statement` |
| `annuler-fiche` | comptes | — | interface | abandonne une saisie pas encore enregistrée ; côté connecteur rien n’attend, et un changement appliqué s’annule par `prepare_undo_change` |
| `archiver-compte` | comptes | — | couvert | `archive_account` |
| `ceder-placement` | comptes | — | couvert | `dispose_holding` |
| `changer-type-compte` | comptes | — | couvert | `update_account` |
| `choisir-usage` | comptes | `proposerTransitionLoyer` | composé | `update_holding` (usage), ligne par ligne du bien |
| `editer-credit` | comptes | — | couvert | `update_credit`, `delete_credit` |
| `editer-placement` | comptes | — | couvert | `update_holding`, `delete_holding` |
| `enregistrer-fiche` | comptes | `proposerTransitionLoyer` | composé | `update_account`, `set_cash_balance`, `update_holding`, `update_credit` : chaque champ de la fiche a son outil |
| `liq-plier` | comptes | `memoriserReplies` | interface | mémorise les blocs repliés |
| `liq-plier-tout` | comptes | `memoriserReplies` | interface | mémorise les blocs repliés |
| `modifier-compte` | comptes | `demanderTypePerso` | couvert | `update_account` |
| `modifier-etab` | comptes | — | couvert | `update_institution` |
| `plier-tout` | comptes | `memoriserReplies` | interface | mémorise les blocs repliés |
| `replier-groupe` | comptes | `memoriserReplies` | interface | mémorise les blocs repliés |
| `resoudre-titres-archives` | comptes | — | couvert | `move_positions` |
| `restaurer-compte` | comptes | — | couvert | `restore_account` |
| `retirer-cash` | comptes | — | couvert | `remove_cash_part` |
| `retirer-credit` | comptes | — | couvert | `delete_credit` |
| `scinder-cash` | comptes | — | couvert | `add_cash_part` |
| `supprimer-compte` | comptes | — | couvert | `delete_account` |
| `supprimer-compte-clos` | comptes | — | couvert | `delete_closed_accounts` |
| `vendre-bien` | comptes | — | couvert | `sell_property` |
| `charger-demo` | donnees | `demoAJour` | exclu | remplace tout l’état : aucun remplacement brut par le connecteur |
| `declarer-pas` | donnees | — | couvert | `set_reminders` |
| `fermer-demarrage` | donnees | — | couvert | `set_reminders` |
| `recharger-demo` | donnees | `demoAJour`, `rechargerDemo` | exclu | données de démonstration |
| `start-blank` | donnees | — | exclu | remplace tout l’état : aucun remplacement brut par le connecteur |
| `telecharger-illisible` | donnees | — | exclu | fichier de l’appareil |
| `wipe` | donnees | `demoAJour` | exclu | remet tout l’état à zéro : aucun remplacement brut par le connecteur |
| `achat-modifier` | marches | — | couvert | `update_purchase` |
| `achat-noter` | marches | — | couvert | `record_past_purchase` |
| `add-position` | marches | — | couvert | `add_position` |
| `courbe-marches` | marches | — | interface | mémorise ce que trace la courbe du portefeuille, la valeur ou le gain |
| `del-sale` | marches | `annulerCessionDePlacement`, `annulerVenteDeBien` | couvert | `cancel_sale` |
| `edit-sale` | marches | — | couvert | `update_sale` |
| `marches-descendre` | marches | `deplacerSurMarches` | couvert | `set_page_layout` |
| `marches-monter` | marches | `deplacerSurMarches` | couvert | `set_page_layout` |
| `marches-retablir` | marches | — | couvert | `set_page_layout` |
| `marches-visibilite` | marches | — | couvert | `set_page_layout` |
| `open-position` | marches | `askPosition` | couvert | `update_position`, `delete_position` |
| `rattacher-vente` | marches | — | couvert | `update_sale` |
| `resolve-row` | marches | — | exclu | interroge le service de cotation ; l’ISIN et le symbole se corrigent avec `update_position` |
| `sell-position` | marches | — | couvert | `sell_position` |
| `sort-positions` | marches | `poserTriPositions` | interface | mémorise le tri du tableau des positions |
| `trier-positions` | marches | `poserTriPositions` | interface | mémorise le tri du tableau des positions |

## Les 33 autres enregistrements de l'app

Les fonctions de l'app, hors de la table d'actions, qui appellent `Store.save()` : fenêtres de saisie, glisser-déposer, champs modifiés en ligne, import. Avec les gestes ci-dessus, ils comptent les 137 appels `Store.save()` de l'app, tous classés (le générateur le vérifie).

Bilan : 19 couverts, 7 composés, 4 exclus, 3 d'interface.

| Fonction | Fichier | Appels | Statut | Outil ou raison |
|---|---|---|---|---|
| `noterInsightsVus` | app-01-socle | 1 | interface | mémorise les conseils déjà vus |
| `choixDevise` | app-02-vue-ensemble | 1 | couvert | `set_preferences` |
| `deplacerSurApercu` | app-02-vue-ensemble | 1 | couvert | `set_page_layout` |
| `deplacerSurMarches` | app-03-positions | 1 | couvert | `set_page_layout` |
| `poserTriPositions` | app-03-positions | 1 | interface | mémorise le tri du tableau des positions |
| `mountSymbolSearch` | app-04-cours-automatiques | 1 | composé | `add_position`, puis `set_default_account` (compte retenu pour les achats) |
| `memoriserReplies` | app-05-avoirs-comptes-portefeuilles | 1 | interface | mémorise les blocs repliés |
| `makeDeleter` | app-07-budget-depenses | 1 | couvert | `remove_fixed_charge`, `remove_income` |
| `mountData` | app-07-budget-depenses | 1 | exclu | import d’un fichier de sauvegarde : remplace tout l’état |
| `proposerTransitionLoyer` | app-07-budget-depenses | 1 | couvert | `remove_fixed_charge` (retire la charge de loyer après l’achat d’une résidence principale) |
| `poserModeleCible` | app-08-actions-allocation | 1 | couvert | `set_allocation_targets` |
| `annulerCessionDePlacement` | app-08-actions-marches | 1 | couvert | `cancel_sale` |
| `annulerVenteDeBien` | app-08-actions-marches | 1 | couvert | `cancel_sale` |
| `askPosition` | app-09-rendu | 2 | couvert | `add_position`, `update_position` |
| `demanderTypePerso` | app-09-rendu | 1 | couvert | `create_account` (`type_perso`) |
| `fenetreRevenus` | app-09-rendu | 1 | couvert | `add_income`, `update_income`, `remove_income` |
| `appliquerReleve` | app-10-formulaire-generique | 1 | couvert | `set_monthly_statement` |
| `askExpenseMonth` | app-10-formulaire-generique | 1 | couvert | `add_expense_category` (catégorie créée depuis la saisie du mois), `set_month_expenses` |
| `ecrireDepensesMois` | app-10-formulaire-generique | 1 | couvert | `set_month_expenses` |
| `indexReleve` | app-10-formulaire-generique | 1 | couvert | `set_monthly_statement` |
| `nePlusDetaillerPartout` | app-10-formulaire-generique | 1 | couvert | `set_expense_detail` |
| `remettreLeDetail` | app-10-formulaire-generique | 1 | couvert | `set_expense_detail` |
| `viderOuSupprimerMois` | app-10-formulaire-generique | 1 | couvert | `clear_monthly_statement` |
| `bindGlobal` | app-11-fenetre-apercu | 5 | composé | champs modifiés en ligne : chacun a son outil (`update_holding`, `set_cash_balance`, `set_projection_settings`, `update_holding`, `rename_expense_category`, `update_credit`) |
| `demoAJour` | app-11-fenetre-apercu | 1 | exclu | données de démonstration |
| `lookupSymbol` | app-11-fenetre-apercu | 1 | exclu | interroge le service de cotation ; l’ISIN et le symbole se corrigent avec `update_position` |
| `rechargerDemo` | store-01-socle | 1 | exclu | données de démonstration |
| `ecrireImport` | store-08-import | 1 | composé | import d’un relevé bancaire : l’IA lit le document et appelle `set_month_expenses` ou `set_monthly_statement` |

## Ce qui reste hors du connecteur

- **Préférences de l'appareil** : thème, langue, mode discret (montants masqués). Elles vivent dans le navigateur, pas dans les données.
- **Numéro de compte** : identifiant bancaire, ni lu ni modifié.
- **Personnes du partage** : ajouter ou renommer une personne (son nom ne sort jamais vers l'IA) ; la retirer est couvert.
- **Règles apprises de l'import** : leurs clés sont des libellés bancaires, masquées à l'IA ; elles suivent les catégories renommées ou supprimées, comme dans l'app.
- **Import d'un relevé ou d'une capture** : composé. L'IA lit le document et appelle `prepare_set_month_expenses` (montants par catégorie, mode compléter ou remplacer) ou `prepare_set_monthly_statement`. Ce que l'import de l'app fait en plus et que le connecteur ne fait pas : détection des doublons ligne à ligne, règles apprises, ventilations historiques et regroupements de lignes.
- **Données et appareils** : connexion, synchronisation, chiffrement, export ou import de fichier, données de démonstration, remise à zéro. Aucun remplacement brut de l'état.
- **Hors périmètre** : virements bancaires et ordres de bourse. Les ventes et achats notés dans Longward ne bougent pas d'argent réel.
