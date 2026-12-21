/* Les textes des pages du connecteur, en francais et en anglais.

   Le connecteur ne charge pas le `trad()` de l'app : ses pages sont servies
   par le Worker, sans les scripts de Longward. Ce dictionnaire suit la meme
   regle que l'app (regles/ecriture.md) : les deux langues dans le meme
   commit, un texte qui dit ce qui se passe et ce qu'il faut faire. */

const TEXTES = {
  fr: {
    titre_connecteur: 'Connecteur Longward',
    accueil: 'Ce connecteur relie Longward à une IA (Claude, ChatGPT, Codex). Il est réservé à son propriétaire et ne montre aucune donnée sans connexion.',
    consentement_titre: 'Autoriser l’accès à Longward ?',
    consentement_demande: '{client} demande à accéder à ton patrimoine Longward.',
    consentement_retour: 'Après ton accord, tu seras renvoyé vers {hote}.',
    consentement_portee: 'Lecture seule : comptes, positions, budget, historique. Rien ne peut être modifié.',
    consentement_prudence: 'N’autorise que si tu viens toi-même d’ajouter ce connecteur dans ton IA. Si tu n’as rien demandé, refuse.',
    bouton_autoriser: 'Autoriser la lecture seule',
    bouton_refuser: 'Refuser',
    erreur_titre: 'Connexion impossible',
    erreur_requete: 'La demande de connexion n’est pas valable. Recommence depuis ton IA.',
    erreur_client: 'Cette application n’est pas autorisée à se connecter à Longward.',
    erreur_expire: 'La connexion a expiré ou a été ouverte dans un autre navigateur. Recommence depuis ton IA.',
    erreur_identite: 'Ce compte n’a pas accès à ce connecteur.',
    erreur_fournisseur: 'Le service de connexion ne répond pas. Réessaie dans quelques minutes.',
    erreur_refus: 'La connexion a été refusée.',
    erreur_configuration: 'Le connecteur n’est pas encore configuré.',

    consentement_portee_ecriture: 'Lecture et écriture : l’IA peut en plus créer, modifier, supprimer et restaurer tes données Longward, directement, sans te redemander confirmation. Une sauvegarde est prise avant chaque modification, et chacune s’annule. Aucun virement, aucun ordre de bourse. Suspension et révocation à tout moment sur la page Autorisations du connecteur.',
    bouton_autoriser_ecriture: 'Autoriser lecture et écriture',
    v_titre: 'Une modification de Longward faite par l’IA',
    v_attente: 'Préparée par l’IA, pas encore appliquée.',
    v_applique_le: 'Appliquée le {date} (UTC).',
    v_niveau_renforce: 'Opération destructive : suppression définitive, remplacement ou opération en masse. Une sauvegarde restaurable est prise juste avant.',
    v_tout_voir: 'tout voir',
    v_perime: 'Les données ont changé depuis cet aperçu : il ne peut plus être appliqué tel quel.',
    v_applique: 'Changement appliqué. Recharge Longward pour le voir. Une sauvegarde a été prise juste avant ; l’IA peut l’annuler (prepare_undo_change).',
    v_annule_par: 'Ce changement a été annulé : voir l’annulation',
    v_refuse: 'Changement refusé. Rien n’a été modifié.',
    v_expire: 'Cet aperçu a expiré (30 minutes) sans être appliqué : demande à l’IA de le préparer de nouveau.',
    v_introuvable: 'Changement introuvable ou expiré.',
    v_remplace: 'Cet aperçu a été remplacé par un autre.',
    v_incertain: 'L’application de cet aperçu a été interrompue. Vérifie dans l’app s’il y figure ; sinon, demande un nouvel aperçu.',
    v_ouvrir_nouveau: 'Ouvrir le nouvel aperçu',
    v_effets: 'Effets sur les totaux',
    v_changements: 'Ce qui change',
    v_col_objet: 'Objet',
    v_col_champ: 'Champ',
    v_col_avant: 'Avant',
    v_col_apres: 'Après',
    v_patrimoine_net: 'Patrimoine net',
    v_patrimoine_brut: 'Patrimoine brut',
    v_dettes: 'Dettes',
    v_financier: 'Patrimoine financier',
    v_depenses_de: 'Dépenses de {mois}',
    v_migration: 'L’app mettra aussi {n} valeur(s) au format actuel, comme elle le fait à son chargement.',
    a_titre: 'Autorisations du connecteur',
    a_acces: 'Accès accordés',
    a_aucun: 'Aucun accès accordé.',
    a_revoquer: 'Révoquer',
    a_lecture: 'lecture seule',
    a_ecriture: 'lecture et écriture',
    a_ecritures: 'Écritures',
    a_suspension_on: 'Les écritures sont suspendues : l’IA ne peut plus rien préparer ni appliquer.',
    a_suspension_off: 'Les écritures sont actives : l’IA applique directement ses modifications, avec une sauvegarde avant chacune.',
    a_suspendre: 'Suspendre les écritures',
    a_reprendre: 'Reprendre les écritures',
    a_suspendu: 'Écritures suspendues.',
    a_repris: 'Écritures reprises.',
    a_journal: 'Derniers changements appliqués',
    a_journal_indispo: 'Le journal est momentanément illisible ; la suspension et la révocation restent possibles.',
    a_annule: 'annulé',
    a_revoque: 'Accès révoqué : l’IA devra se reconnecter.',
  },
  en: {
    titre_connecteur: 'Longward connector',
    accueil: 'This connector links Longward to an AI (Claude, ChatGPT, Codex). It is reserved for its owner and shows no data without signing in.',
    consentement_titre: 'Allow access to Longward?',
    consentement_demande: '{client} is asking to access your Longward wealth data.',
    consentement_retour: 'Once you agree, you will be sent back to {hote}.',
    consentement_portee: 'Read-only: accounts, positions, budget, history. Nothing can be changed.',
    consentement_prudence: 'Only allow this if you have just added this connector in your AI yourself. If you did not ask for anything, refuse.',
    bouton_autoriser: 'Allow read-only',
    bouton_refuser: 'Refuse',
    erreur_titre: 'Cannot connect',
    erreur_requete: 'This sign-in request is not valid. Start again from your AI.',
    erreur_client: 'This application is not allowed to connect to Longward.',
    erreur_expire: 'The sign-in expired or was opened in another browser. Start again from your AI.',
    erreur_identite: 'This account does not have access to this connector.',
    erreur_fournisseur: 'The sign-in service is not responding. Try again in a few minutes.',
    erreur_refus: 'The sign-in was refused.',
    erreur_configuration: 'The connector is not configured yet.',

    consentement_portee_ecriture: 'Read and write: the AI can also create, change, delete and restore your Longward data, directly, without asking you to confirm again. A backup is taken before each change, and each one can be undone. No transfers, no stock orders. Suspend or revoke at any time on the connector’s Authorizations page.',
    bouton_autoriser_ecriture: 'Allow read and write',
    v_titre: 'A Longward change made by the AI',
    v_attente: 'Prepared by the AI, not applied yet.',
    v_applique_le: 'Applied on {date} (UTC).',
    v_niveau_renforce: 'Destructive operation: permanent deletion, replacement or bulk change. A restorable backup is taken just before.',
    v_tout_voir: 'show all',
    v_perime: 'The data changed since this preview: it can no longer be applied as is.',
    v_applique: 'Change applied. Reload Longward to see it. A backup was taken just before; the AI can undo it (prepare_undo_change).',
    v_annule_par: 'This change was undone: see the undo',
    v_refuse: 'Change refused. Nothing was changed.',
    v_expire: 'This preview expired (30 minutes) without being applied: ask the AI to prepare it again.',
    v_introuvable: 'Change not found or expired.',
    v_remplace: 'This preview was replaced by another one.',
    v_incertain: 'Applying this preview was interrupted. Check in the app whether it is there; if not, ask for a new preview.',
    v_ouvrir_nouveau: 'Open the new preview',
    v_effets: 'Effect on totals',
    v_changements: 'What changes',
    v_col_objet: 'Item',
    v_col_champ: 'Field',
    v_col_avant: 'Before',
    v_col_apres: 'After',
    v_patrimoine_net: 'Net worth',
    v_patrimoine_brut: 'Gross assets',
    v_dettes: 'Debts',
    v_financier: 'Financial assets',
    v_depenses_de: 'Spending for {mois}',
    v_migration: 'The app will also bring {n} value(s) to the current format, as it does when it loads.',
    a_titre: 'Connector authorizations',
    a_acces: 'Granted access',
    a_aucun: 'No access granted.',
    a_revoquer: 'Revoke',
    a_lecture: 'read-only',
    a_ecriture: 'read and write',
    a_ecritures: 'Writes',
    a_suspension_on: 'Writes are suspended: the AI can no longer prepare or apply anything.',
    a_suspension_off: 'Writes are active: the AI applies its changes directly, with a backup before each one.',
    a_suspendre: 'Suspend writes',
    a_reprendre: 'Resume writes',
    a_suspendu: 'Writes suspended.',
    a_repris: 'Writes resumed.',
    a_journal: 'Latest applied changes',
    a_journal_indispo: 'The log cannot be read right now; suspending and revoking still work.',
    a_annule: 'undone',
    a_revoque: 'Access revoked: the AI will have to reconnect.',
  },
};

/* La langue de la page : l'anglais si le navigateur le prefere au
   francais, le francais sinon. */
export function langueDe(request) {
  const entete = request.headers.get('Accept-Language') || '';
  const langues = entete.split(',').map(x => x.trim().slice(0, 2).toLowerCase());
  const fr = langues.indexOf('fr');
  const en = langues.indexOf('en');
  return en >= 0 && (fr < 0 || en < fr) ? 'en' : 'fr';
}

export function texteDe(langue, cle, valeurs = {}) {
  const t = (TEXTES[langue] || TEXTES.fr)[cle] ?? TEXTES.fr[cle] ?? cle;
  return t.replace(/\{(\w+)\}/g, (_, k) => String(valeurs[k] ?? ''));
}

export const LANGUES = Object.keys(TEXTES);
export const CLES = Object.keys(TEXTES.fr);
export const _TEXTES = TEXTES;
