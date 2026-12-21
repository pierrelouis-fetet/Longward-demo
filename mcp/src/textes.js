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
    consentement_demande: '{client} demande à lire ton patrimoine Longward.',
    consentement_retour: 'Après ton accord, tu seras renvoyé vers {hote}.',
    consentement_portee: 'Accès en lecture seule : comptes, positions, budget, historique. Aucune modification possible.',
    consentement_prudence: 'N’autorise que si tu viens toi-même d’ajouter ce connecteur dans ton IA. Si tu n’as rien demandé, refuse.',
    bouton_autoriser: 'Autoriser la lecture',
    bouton_refuser: 'Refuser',
    erreur_titre: 'Connexion impossible',
    erreur_requete: 'La demande de connexion n’est pas valable. Recommence depuis ton IA.',
    erreur_client: 'Cette application n’est pas autorisée à se connecter à Longward.',
    erreur_expire: 'La connexion a expiré ou a été ouverte dans un autre navigateur. Recommence depuis ton IA.',
    erreur_identite: 'Ce compte n’a pas accès à ce connecteur.',
    erreur_fournisseur: 'Le service de connexion ne répond pas. Réessaie dans quelques minutes.',
    erreur_refus: 'La connexion a été refusée.',
    erreur_configuration: 'Le connecteur n’est pas encore configuré.',
  },
  en: {
    titre_connecteur: 'Longward connector',
    accueil: 'This connector links Longward to an AI (Claude, ChatGPT, Codex). It is reserved for its owner and shows no data without signing in.',
    consentement_titre: 'Allow access to Longward?',
    consentement_demande: '{client} is asking to read your Longward wealth data.',
    consentement_retour: 'Once you agree, you will be sent back to {hote}.',
    consentement_portee: 'Read-only access: accounts, positions, budget, history. Nothing can be changed.',
    consentement_prudence: 'Only allow this if you have just added this connector in your AI yourself. If you did not ask for anything, refuse.',
    bouton_autoriser: 'Allow read access',
    bouton_refuser: 'Refuse',
    erreur_titre: 'Cannot connect',
    erreur_requete: 'This sign-in request is not valid. Start again from your AI.',
    erreur_client: 'This application is not allowed to connect to Longward.',
    erreur_expire: 'The sign-in expired or was opened in another browser. Start again from your AI.',
    erreur_identite: 'This account does not have access to this connector.',
    erreur_fournisseur: 'The sign-in service is not responding. Try again in a few minutes.',
    erreur_refus: 'The sign-in was refused.',
    erreur_configuration: 'The connector is not configured yet.',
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
