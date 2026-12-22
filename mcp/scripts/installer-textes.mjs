/* Ce que l'installation guidee dit, en francais et en anglais. `{nom}` est
   remplace par la valeur du meme nom. */
const TEXTES = {
  fr: {
    node: 'Node {version} est trop ancien ou trop récent pour ce connecteur. Installe Node 24 depuis nodejs.org, puis relance.',
    dependances: 'Il manque les dépendances. Lance d’abord : npm ci',
    choix_invalide: 'Tape un nombre entre 1 et {max}.',
    wrangler_echec: 'Cloudflare n’a pas répondu comme prévu ({quoi}).\n{detail}\nRien n’a été défait. Corrige, puis relance la même commande : elle reprend où elle s’est arrêtée.',

    etape_compte: '\n1. Ton compte Cloudflare',
    connexion_cloudflare: 'Tu n’es pas connecté à Cloudflare. Appuie sur Entrée : une page s’ouvre dans ton navigateur, accepte, puis reviens ici.',
    connexion_echec: 'La connexion à Cloudflare n’a pas abouti. Relance la commande pour réessayer.',
    quel_compte: 'Quel compte porte ton app Longward ? (numéro)',
    compte: 'Compte : {nom}',

    etape_app: '\n2. Ton app Longward',
    aucun_projet: 'Ce compte n’a aucun projet Pages. Mets d’abord ton app Longward en ligne : le connecteur lit ses données.',
    quel_projet: 'Lequel est ton app Longward ? (numéro)',
    app_d1: '« {projet} » range ses données dans une base D1 (app à plusieurs comptes). Cette installation ne sait lire que l’espace KV d’une app à une seule personne.',
    app_sans_kv: '« {projet} » n’a pas d’espace KV nommé WEALTH en production. Vérifie que c’est bien ton app Longward et qu’elle enregistre en ligne.',

    etape_controle: '\n3. Vérification de l’existant',
    nom_invalide: '« {nom} » n’est pas un nom de Worker valide : minuscules, chiffres et tirets seulement.',
    point_compte: 'le compte Cloudflare', point_worker: 'le nom du Worker', point_kv: 'l’espace KV', point_etat: 'la clé de tes données',
    marqueur_different: 'Une installation existe déjà pour cette app, sous le nom « {worker} », mais elle diffère sur : {points}. Je n’ai rien écrit.',
    fichier_different: 'Le fichier {fichier} ne correspond pas à l’installation trouvée en ligne. Je n’ai rien écrit. Renomme ce fichier, puis relance avec : node scripts/installer.mjs --reprendre',
    fichier_orphelin: 'Le fichier {fichier} vient d’une autre installation. Je n’ai rien écrit. Renomme-le, puis relance.',
    reprendre: 'Le connecteur « {worker} » est déjà installé, mais pas depuis ce dossier. Pour le reprendre ici : node scripts/installer.mjs --reprendre',
    retaper: 'Pour confirmer, retape le nom du connecteur ({worker}) :',
    retaper_faux: 'Ce n’est pas le même nom. Je n’ai rien écrit.',
    reprise: 'Installation « {worker} » trouvée : je reprends, sans refaire ce qui est fait.',
    worker_existe: 'Un Worker « {worker} » existe déjà et n’a pas été installé par ce programme. Je n’y touche pas. Choisis un autre nom : node scripts/installer.mjs --nom longward-ia',
    worker_change: 'Un Worker « {worker} » existe, mais ce n’est pas celui de cette installation : quelqu’un ou un autre programme l’a mis à cette place. Je n’y touche pas. S’il ne sert à rien, supprime-le dans Cloudflare (Workers), puis relance.',
    acces_restants: 'Le connecteur n’est plus là, mais des accès donnés avant existent encore : ils se rouvriraient avec lui. Efface-les d’abord : npm run couper. Puis relance.',
    worker_disparu: 'Le Worker « {worker} » vient de disparaître de Cloudflare. Je n’ai posé aucun secret. Relance la même commande pour le remettre.',
    coupure_en_cours: 'Une coupure a commencé et n’est pas finie. Termine-la d’abord : npm run couper. Puis relance.',
    rien_a_couper: 'Aucune installation faite par ce programme pour cette app. Je n’ai rien changé.',
    couper_resume: '\nVoici ce que je vais fermer :\n  Compte Cloudflare : {compte}\n  App               : {projet}\n  Connecteur        : {worker}, avec tous les accès donnés à tes IA\nTes données et ton app ne bougent pas.',
    couper_attente: 'J’efface les accès, puis j’attends une minute que Cloudflare l’applique partout.',
    couper_incertain: 'Cloudflare n’a pas encore confirmé que tout est coupé. Attends quelques minutes, puis relance : npm run couper',
    couper_fini: '\nC’est coupé : « {worker} » ne répond plus, et aucune IA n’a encore accès.\nPour le remettre : npm run installer. Avec une autre adresse e-mail, change-la d’abord dans la règle de l’application Access.\nPour t’en passer tout à fait, supprime dans Cloudflare le Worker « {worker} » (Workers) et l’application Longward (Zero Trust > Access controls > Applications).',
    autre_connecteur: 'Un connecteur installé autrement utilise déjà les données de cette app. Je n’y touche pas. Si c’est le tien, garde-le, et mets-le à jour comme tu l’as installé. Pour repartir de zéro, suis d’abord « Tout couper » dans mcp/README.md.',

    aucun_etat: '« {projet} » n’a encore rien enregistré en ligne. Ouvre ton app, fais une modification, attends l’enregistrement, puis relance.',
    quel_etat: 'Plusieurs jeux de données existent. Lequel est le tien ? (numéro)',
    resume: '\nVoici ce que je vais relier :\n  Compte Cloudflare : {compte}\n  App               : {projet}\n  Tes données       : {etat}\n  Connecteur        : {worker}',
    accord: 'On installe ? (oui/non)',
    accord_reprise: 'On continue et on met à jour ? (oui/non)',
    refuse: 'D’accord, je n’ai rien changé.',
    entete_fichier: 'Écrit par « npm run installer ». Aucun secret ici. Pour mettre à jour le connecteur, relance cette commande.',

    etape_adresse: '\n4. Premier envoi, fermé : il sert à connaître l’adresse de ton connecteur',
    deploiement_echec: 'L’envoi a échoué : le message de Cloudflare est juste au-dessus. Corrige, puis relance la même commande : elle reprend où elle s’est arrêtée.',
    adresse_changee: 'L’adresse de ton connecteur a changé depuis l’installation. Refais les réglages Access avec la nouvelle : node scripts/installer.mjs --access',
    adresse_inconnue: 'Cloudflare n’a pas donné d’adresse en workers.dev. Active ton sous-domaine workers.dev dans le tableau de bord Cloudflare (Workers), puis relance.',

    etape_access: '\n5. Ta page de connexion (Cloudflare Access)',
    access_reglages: 'Le tableau de bord Cloudflare s’ouvre. Son offre gratuite suffit, mais Cloudflare demande un moyen de paiement à l’inscription, sans le débiter.\n\n'
      + '  a. Zero Trust > Integrations > Identity providers : ajoute « One-time PIN » s’il n’y est pas.\n'
      + '  b. Zero Trust > Access controls > Applications > « Create new application » > « SaaS application ».\n'
      + '  c. Application : tape Longward. Choisis « OIDC », puis « Add application ».\n'
      + '  d. Scopes : openid et email.\n'
      + '  e. Redirect URLs, à copier exactement :\n\n     {retour}\n\n'
      + '  f. Active PKCE.\n'
      + '  g. Copie « Configuration endpoint » et « Client secret » : je te les demande juste après.\n'
      + '  h. Access policies : une seule règle, action « Allow », limitée à ton adresse e-mail.\n'
      + '  i. Termine par « Create ».\n',
    access_adresse: 'Colle « Configuration endpoint » :',
    access_forme: 'Ce n’est pas la bonne adresse. Elle ressemble à https://ton-equipe.cloudflareaccess.com/cdn-cgi/access/sso/oidc/…/.well-known/openid-configuration',
    access_inconnue: 'Cloudflare ne connaît pas encore cette adresse. Vérifie que tu as bien cliqué sur « Create », puis recolle-la.',
    access_secret: 'Colle « Client secret » (rien ne s’affiche, c’est normal). Entrée seule si tu as permis PKCE sans secret :',
    adresse_mail: 'Ton adresse e-mail, la seule qui pourra se connecter (la même que dans la règle Access) :',
    adresse_encore: 'Tape-la une seconde fois :',
    adresse_differe: 'Les deux adresses ne sont pas les mêmes. On recommence.',

    etape_ouverture: '\n6. Envoi du connecteur, réglé',
    etape_verification: '\n7. Vérification (une minute au plus)',
    verification_echec: 'Le connecteur est en ligne, mais un contrôle échoue : {quoi}. Attends une minute, puis lance : npm run verifier',
    controle_aide: 'la page d’aide ne répond pas', controle_metadonnees: 'la page de découverte ne répond pas', controle_ressource: 'l’adresse annoncée n’est pas la bonne',
    controle_jeton: 'l’accès sans connexion n’est pas refusé', controle_connexion: 'la connexion ne part pas vers Cloudflare Access',
    fini: '\nTon connecteur est prêt. Son adresse :\n\n  {url}\n\n'
      + 'Ouvre-la dans ton navigateur : la page dit quoi faire dans Claude, ChatGPT, Claude Code ou Codex.\n'
      + 'Le guide complet, avec des captures : https://longward-demo.pages.dev/brancher-une-ia\n'
      + 'La première connexion depuis ton IA est le dernier contrôle : elle seule éprouve la règle Access.\n'
      + 'Si elle échoue, refais l’étape 5 : node scripts/installer.mjs --access',
    rien_a_verifier: 'Aucune installation terminée dans ce dossier. Lance d’abord : npm run installer',
    verifie: 'Tout répond : {url}',
  },
  en: {
    node: 'Node {version} is too old or too recent for this connector. Install Node 24 from nodejs.org, then run this again.',
    dependances: 'The dependencies are missing. First run: npm ci',
    choix_invalide: 'Type a number between 1 and {max}.',
    wrangler_echec: 'Cloudflare did not answer as expected ({quoi}).\n{detail}\nNothing was undone. Fix it, then run the same command again: it picks up where it stopped.',

    etape_compte: '\n1. Your Cloudflare account',
    connexion_cloudflare: 'You are not signed in to Cloudflare. Press Enter: a page opens in your browser, accept, then come back here.',
    connexion_echec: 'The Cloudflare sign-in did not complete. Run the command again to retry.',
    quel_compte: 'Which account holds your Longward app? (number)',
    compte: 'Account: {nom}',

    etape_app: '\n2. Your Longward app',
    aucun_projet: 'This account has no Pages project. Put your Longward app online first: the connector reads its data.',
    quel_projet: 'Which one is your Longward app? (number)',
    app_d1: '“{projet}” keeps its data in a D1 database (an app with several accounts). This installation can only read the KV namespace of a single-person app.',
    app_sans_kv: '“{projet}” has no KV namespace named WEALTH in production. Check that it is your Longward app and that it saves online.',

    etape_controle: '\n3. Checking what is already there',
    nom_invalide: '“{nom}” is not a valid Worker name: lowercase letters, digits and hyphens only.',
    point_compte: 'the Cloudflare account', point_worker: 'the Worker name', point_kv: 'the KV namespace', point_etat: 'the key of your data',
    marqueur_different: 'This app already has an installation, named “{worker}”, but it differs on: {points}. I wrote nothing.',
    fichier_different: 'The file {fichier} does not match the installation found online. I wrote nothing. Rename that file, then run: node scripts/installer.mjs --reprendre',
    fichier_orphelin: 'The file {fichier} comes from another installation. I wrote nothing. Rename it, then run this again.',
    reprendre: 'The connector “{worker}” is already installed, but not from this folder. To take it over here: node scripts/installer.mjs --reprendre',
    retaper: 'To confirm, retype the name of the connector ({worker}):',
    retaper_faux: 'That is not the same name. I wrote nothing.',
    reprise: 'Installation “{worker}” found: picking up without redoing what is done.',
    worker_existe: 'A Worker named “{worker}” already exists and was not installed by this program. I leave it alone. Choose another name: node scripts/installer.mjs --nom longward-ai',
    worker_change: 'A Worker named “{worker}” exists, but it is not the one of this installation: someone or another program put it there. I leave it alone. If it serves no purpose, delete it in Cloudflare (Workers), then run this again.',
    acces_restants: 'The connector is gone, but access granted earlier still exists: it would open again with it. Clear it first: npm run couper. Then run this again.',
    worker_disparu: 'The Worker “{worker}” has just disappeared from Cloudflare. I set no secret. Run the same command again to put it back.',
    coupure_en_cours: 'A cut has started and is not finished. Finish it first: npm run couper. Then run this again.',
    rien_a_couper: 'No installation made by this program for this app. I changed nothing.',
    couper_resume: '\nThis is what I am about to close:\n  Cloudflare account: {compte}\n  App               : {projet}\n  Connector         : {worker}, with all the access given to your AIs\nYour data and your app do not change.',
    couper_attente: 'I am clearing the access, then waiting one minute for Cloudflare to apply it everywhere.',
    couper_incertain: 'Cloudflare has not confirmed yet that everything is cut. Wait a few minutes, then run: npm run couper',
    couper_fini: '\nDone: “{worker}” no longer answers, and no AI has access any more.\nTo put it back: npm run installer. With another e-mail address, first change it in the rule of the Access application.\nTo do without it for good, delete in Cloudflare the Worker “{worker}” (Workers) and the Longward application (Zero Trust > Access controls > Applications).',
    autre_connecteur: 'A connector installed another way already uses this app’s data. I leave it alone. If it is yours, keep it, and update it the way you installed it. To start from scratch, first follow “Revoke access”, “Everything”, in mcp/README.md.',

    aucun_etat: '“{projet}” has not saved anything online yet. Open your app, make a change, wait for it to save, then run this again.',
    quel_etat: 'There are several sets of data. Which one is yours? (number)',
    resume: '\nThis is what I am about to link:\n  Cloudflare account: {compte}\n  App               : {projet}\n  Your data         : {etat}\n  Connector         : {worker}',
    accord: 'Install? (yes/no)',
    accord_reprise: 'Continue and update? (yes/no)',
    refuse: 'All right, I changed nothing.',
    entete_fichier: 'Written by “npm run installer”. No secret here. To update the connector, run that command again.',

    etape_adresse: '\n4. First upload, closed: it only serves to learn your connector’s address',
    deploiement_echec: 'The upload failed: Cloudflare’s message is just above. Fix it, then run the same command again: it picks up where it stopped.',
    adresse_changee: 'Your connector’s address has changed since the installation. Redo the Access settings with the new one: node scripts/installer.mjs --access',
    adresse_inconnue: 'Cloudflare gave no workers.dev address. Turn on your workers.dev subdomain in the Cloudflare dashboard (Workers), then run this again.',

    etape_access: '\n5. Your sign-in page (Cloudflare Access)',
    access_reglages: 'The Cloudflare dashboard opens. Its free plan is enough, but Cloudflare asks for a payment method when you sign up, without charging it.\n\n'
      + '  a. Zero Trust > Integrations > Identity providers: add “One-time PIN” if it is not there.\n'
      + '  b. Zero Trust > Access controls > Applications > “Create new application” > “SaaS application”.\n'
      + '  c. Application: type Longward. Choose “OIDC”, then “Add application”.\n'
      + '  d. Scopes: openid and email.\n'
      + '  e. Redirect URLs, to copy exactly:\n\n     {retour}\n\n'
      + '  f. Turn PKCE on.\n'
      + '  g. Copy “Configuration endpoint” and “Client secret”: I ask for them right after.\n'
      + '  h. Access policies: a single rule, action “Allow”, limited to your e-mail address.\n'
      + '  i. Finish with “Create”.\n',
    access_adresse: 'Paste “Configuration endpoint”:',
    access_forme: 'That is not the right address. It looks like https://your-team.cloudflareaccess.com/cdn-cgi/access/sso/oidc/…/.well-known/openid-configuration',
    access_inconnue: 'Cloudflare does not know this address yet. Check that you clicked “Create”, then paste it again.',
    access_secret: 'Paste “Client secret” (nothing shows, that is normal). Just Enter if you allowed PKCE without a secret:',
    adresse_mail: 'Your e-mail address, the only one that will be able to sign in (the same as in the Access rule):',
    adresse_encore: 'Type it a second time:',
    adresse_differe: 'The two addresses are not the same. Let’s start again.',

    etape_ouverture: '\n6. Uploading the connector, set up',
    etape_verification: '\n7. Checking (one minute at most)',
    verification_echec: 'The connector is online, but one check fails: {quoi}. Wait a minute, then run: npm run verifier',
    controle_aide: 'the help page does not answer', controle_metadonnees: 'the discovery page does not answer', controle_ressource: 'the announced address is not the right one',
    controle_jeton: 'access without signing in is not refused', controle_connexion: 'signing in does not lead to Cloudflare Access',
    fini: '\nYour connector is ready. Its address:\n\n  {url}\n\n'
      + 'Open it in your browser: the page says what to do in Claude, ChatGPT, Claude Code or Codex.\n'
      + 'The full guide, with screenshots: https://longward-demo.pages.dev/connect-an-ai\n'
      + 'The first sign-in from your AI is the last check: only it tests the Access rule.\n'
      + 'If it fails, redo step 5: node scripts/installer.mjs --access',
    rien_a_verifier: 'No finished installation in this folder. First run: npm run installer',
    verifie: 'Everything answers: {url}',
  },
};

export const _TEXTES_INSTALLATION = TEXTES;

export function textes(langue) {
  const table = /^fr/i.test(langue || '') ? TEXTES.fr : TEXTES.en;
  return (cle, valeurs = {}) => {
    const modele = table[cle];
    if (modele === undefined) throw new Error('texte inconnu : ' + cle);
    return modele.replace(/\{([a-z]+)\}/g, (_, nom) => String(valeurs[nom] ?? ''));
  };
}
