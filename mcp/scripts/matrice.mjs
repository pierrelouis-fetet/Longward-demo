/* La matrice de couverture du connecteur : ecran -> action -> outil -> test.

   Trois tableaux, tires du code (analyse syntaxique des fichiers de l'app,
   par espree) et non recopies a la main :
   - les operations publiques du registre, avec l'ecran de l'app qu'elles
     reproduisent et les tests qui les exercent ;
   - chaque geste de la table d'actions de l'app (assets/app-08-actions-*.js)
     qui enregistre : un `Store.save()` dans son gestionnaire, ou un appel a
     une fonction de l'app qui en fait un (`makeDeleter`, `annulerVenteDeBien`…),
     sous la forme d'une methode ou d'une valeur (`'del-charge': makeDeleter(…)`) ;
   - chaque fonction de l'app, hors de la table d'actions, qui enregistre
     (fenetres de saisie, glisser-deposer, import…), avec son statut.

   Chaque appel `Store.save()` de l'app tombe dans l'un des deux derniers
   tableaux : le generateur le verifie et echoue sinon. Un geste se rattache
   tout seul a l'operation dont la `source` le cite ; les autres sont classes
   dans GESTES, les fonctions dans ENREGISTREMENTS. Un geste ou une fonction
   nouveaux, ni cites ni classes, sortent « a classer » et le test de la
   matrice echoue : la couverture ne peut pas reculer sans qu'on le voie.

   `npm run matrice` recrit MATRICE.md ; test/matrice.test.mjs verifie qu'il
   est a jour. */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const RACINE = new URL('../../', import.meta.url);
const MCP = new URL('../', import.meta.url);

/* Les gestes qu'aucune `source` ne cite. [statut, outils ou raison]. */
const GESTES = {
  'decouper-classe': ['couvert', 'update_allocation_class'],
  'refusionner-classe': ['couvert', 'update_allocation_class'],
  'ajouter-classe-cible': ['couvert', 'update_allocation_class'],
  'retirer-classe-cible': ['couvert', 'update_allocation_class'],
  'reintegrer-classe': ['couvert', 'update_allocation_class'],
  'garder-cibles-origine': ['couvert', 'keep_initial_targets'],
  'societe-rapprocher': ['couvert', 'resolve_company_match'],
  'societe-ecarter': ['couvert', 'resolve_company_match'],
  'societe-detail': ['composé', 'update_company (nom), puis update_holding (sans_societe) pour dissocier une participation'],
  'objectif-depart': ['couvert', 'set_wealth_goal'],
  'masquer-notif': ['couvert', 'set_reminders'],
  'rendre-notifs': ['couvert', 'set_reminders'],
  'reafficher-notif': ['couvert', 'set_reminders'],
  'taire-rappel': ['couvert', 'set_reminders'],
  'reporter-rappel': ['couvert', 'set_reminders'],
  'fermer-demarrage': ['couvert', 'set_reminders'],
  'declarer-pas': ['couvert', 'set_reminders'],
  'apercu-visibilite': ['couvert', 'set_page_layout'],
  'apercu-retablir': ['couvert', 'set_page_layout'],
  'marches-visibilite': ['couvert', 'set_page_layout'],
  'marches-retablir': ['couvert', 'set_page_layout'],
  'retenir-options': ['couvert', 'set_preferences'],
  'proj-use-budget': ['couvert', 'set_projection_settings'],
  'proj-scenario': ['couvert', 'set_projection_settings'],
  'monter-category': ['couvert', 'move_expense_category'],
  'descendre-category': ['couvert', 'move_expense_category'],
  'add-category': ['couvert', 'add_expense_category'],
  'retirer-category': ['couvert', 'retire_expense_category'],
  'reprendre-category': ['couvert', 'restore_expense_category'],
  'saisir-mois-courant': ['couvert', 'set_month_expenses'],
  'saisir-mois-en-attente': ['couvert', 'set_month_expenses'],
  'changer-type-compte': ['couvert', 'update_account'],
  'resoudre-titres-archives': ['couvert', 'move_positions'],
  'ceder-placement': ['couvert', 'dispose_holding'],
  'vendre-bien': ['couvert', 'sell_property'],
  'ajouter-charge-bien': ['couvert', 'add_fixed_charge'],
  'retirer-credit': ['couvert', 'delete_credit'],
  'del-sale': ['couvert', 'cancel_sale'],
  'sell-position': ['couvert', 'sell_position'],
  'achat-noter': ['couvert', 'record_past_purchase'],
  'achat-modifier': ['couvert', 'update_purchase'],
  'open-position': ['couvert', 'update_position, delete_position'],
  'choisir-usage': ['composé', 'update_holding (usage), ligne par ligne du bien'],
  'enregistrer-fiche': ['composé', 'update_account, set_cash_balance, update_holding, update_credit : chaque champ de la fiche a son outil'],
  'modal-close': ['composé', 'set_cash_balance, update_holding, update_credit : le panneau enregistre des montants saisis'],
  'apercu-enregistrer': ['composé', 'set_cash_balance, update_holding, update_credit : le panneau enregistre des montants saisis'],
  'annuler-fiche': ['interface', 'abandonne une saisie pas encore enregistrée ; côté connecteur rien n’attend, et un changement appliqué s’annule par prepare_undo_change'],
  'ajouter-personne': ['exclu', 'le nom d’une personne du partage ne sort jamais vers l’IA ; l’ajout et le renommage se font dans l’app'],
  'charger-demo': ['exclu', 'remplace tout l’état : aucun remplacement brut par le connecteur'],
  'start-blank': ['exclu', 'remplace tout l’état : aucun remplacement brut par le connecteur'],
  'telecharger-illisible': ['exclu', 'fichier de l’appareil'],
  'resolve-row': ['exclu', 'interroge le service de cotation ; l’ISIN et le symbole se corrigent avec update_position'],
  'appliquer-modele-cible': ['couvert', 'set_allocation_targets'],
  'choisir-modele-cible': ['couvert', 'set_allocation_targets'],
  'apercu-monter': ['couvert', 'set_page_layout'],
  'apercu-descendre': ['couvert', 'set_page_layout'],
  'marches-monter': ['couvert', 'set_page_layout'],
  'marches-descendre': ['couvert', 'set_page_layout'],
  'toggle-revenus': ['couvert', 'add_income, update_income, remove_income'],
  'edit-expense-month': ['couvert', 'set_month_expenses, add_expense_category'],
  'sans-distinction': ['couvert', 'set_expense_detail'],
  'reprendre-detail': ['couvert', 'set_expense_detail'],
  'del-charge': ['couvert', 'remove_fixed_charge'],
  'ajouter-releve': ['couvert', 'set_monthly_statement'],
  'replier-groupe': ['interface', 'mémorise les blocs repliés'],
  'plier-tout': ['interface', 'mémorise les blocs repliés'],
  'liq-plier': ['interface', 'mémorise les blocs repliés'],
  'liq-plier-tout': ['interface', 'mémorise les blocs repliés'],
  'sort-positions': ['interface', 'mémorise le tri du tableau des positions'],
  'trier-positions': ['interface', 'mémorise le tri du tableau des positions'],
  'courbe-marches': ['interface', 'mémorise ce que trace la courbe du portefeuille, la valeur ou le gain'],
  'recharger-demo': ['exclu', 'données de démonstration'],
  'wipe': ['exclu', 'remet tout l’état à zéro : aucun remplacement brut par le connecteur'],
  'refresh-quotes': ['exclu', 'les cours viennent du service de cotation de l’app ; le cours d’une ligne sans cotation se saisit avec update_position'],
};

/* Les fonctions de l'app, hors de la table d'actions, qui enregistrent :
   `fichier:fonction` -> [statut, outils ou raison]. Une fonction qui
   enregistre plusieurs fois (plusieurs boutons d'une meme fenetre) est
   comptee une fois par appel dans le tableau. */
const ENREGISTREMENTS = {
  'app-01-socle:noterInsightsVus': ['interface', 'mémorise les conseils déjà vus'],
  'app-03-positions:poserTriPositions': ['interface', 'mémorise le tri du tableau des positions'],
  'app-05-avoirs-comptes-portefeuilles:memoriserReplies': ['interface', 'mémorise les blocs repliés'],
  'app-02-vue-ensemble:deplacerSurApercu': ['couvert', 'set_page_layout'],
  'app-03-positions:deplacerSurMarches': ['couvert', 'set_page_layout'],
  'app-02-vue-ensemble:choixDevise': ['couvert', 'set_preferences'],
  'app-04-cours-automatiques:mountSymbolSearch': ['composé', 'add_position, puis set_default_account (compte retenu pour les achats)'],
  'app-07-budget-depenses:mountData': ['exclu', 'import d’un fichier de sauvegarde : remplace tout l’état'],
  'app-07-budget-depenses:proposerTransitionLoyer': ['couvert', 'remove_fixed_charge (retire la charge de loyer après l’achat d’une résidence principale)'],
  'app-07-budget-depenses:makeDeleter': ['couvert', 'remove_fixed_charge, remove_income'],
  'app-09-rendu:fenetreRevenus': ['couvert', 'add_income, update_income, remove_income'],
  'app-09-rendu:demanderTypePerso': ['couvert', 'create_account (type_perso)'],
  'app-09-rendu:askPosition': ['couvert', 'add_position, update_position'],
  'app-10-formulaire-generique:ecrireDepensesMois': ['couvert', 'set_month_expenses'],
  'app-10-formulaire-generique:nePlusDetaillerPartout': ['couvert', 'set_expense_detail'],
  'app-10-formulaire-generique:remettreLeDetail': ['couvert', 'set_expense_detail'],
  'app-10-formulaire-generique:askExpenseMonth': ['couvert', 'add_expense_category (catégorie créée depuis la saisie du mois), set_month_expenses'],
  'app-10-formulaire-generique:indexReleve': ['couvert', 'set_monthly_statement'],
  'app-10-formulaire-generique:appliquerReleve': ['couvert', 'set_monthly_statement'],
  'app-10-formulaire-generique:viderOuSupprimerMois': ['couvert', 'clear_monthly_statement'],
  'app-11-fenetre-apercu:bindGlobal': ['composé', 'champs modifiés en ligne : chacun a son outil (update_holding, set_cash_balance, set_projection_settings, update_holding, rename_expense_category, update_credit)'],
  'app-11-fenetre-apercu:lookupSymbol': ['exclu', 'interroge le service de cotation ; l’ISIN et le symbole se corrigent avec update_position'],
  'app-11-fenetre-apercu:demoAJour': ['exclu', 'données de démonstration'],
  'app-08-actions-allocation:poserModeleCible': ['couvert', 'set_allocation_targets'],
  'app-08-actions-marches:annulerVenteDeBien': ['couvert', 'cancel_sale'],
  'app-08-actions-marches:annulerCessionDePlacement': ['couvert', 'cancel_sale'],
  'store-01-socle:rechargerDemo': ['exclu', 'données de démonstration'],
  'store-08-import:ecrireImport': ['composé', 'import d’un relevé bancaire : l’IA lit le document et appelle set_month_expenses ou set_monthly_statement'],
};

const ESPREE = { ecmaVersion: 'latest', sourceType: 'script' };
function parcourir(n, f) {
  if (!n || typeof n.type !== 'string') return;
  f(n);
  for (const k in n) {
    const v = n[k];
    if (Array.isArray(v)) { for (const x of v) parcourir(x, f); } else if (v && typeof v.type === 'string') parcourir(v, f);
  }
}
const estSave = n => n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed
  && n.callee.object.type === 'Identifier' && n.callee.object.name === 'Store' && n.callee.property.name === 'save';
/* Ce qu'un morceau de code enregistre : ses `Store.save()` et les fonctions
   qu'il appelle par leur nom. */
function lireCorps(n) {
  let saves = 0;
  const appels = new Set();
  parcourir(n, x => {
    if (estSave(x)) saves++;
    else if (x.type === 'CallExpression' && x.callee.type === 'Identifier') appels.add(x.callee.name);
  });
  return { saves, appels };
}
/* La table d'actions : `const ACTIONS = {…}` ou `Object.assign(ACTIONS, {…})`. */
function tableActions(st) {
  if (st.type === 'VariableDeclaration') {
    const d = st.declarations.find(x => x.id.type === 'Identifier' && x.id.name === 'ACTIONS' && x.init?.type === 'ObjectExpression');
    return d ? d.init : null;
  }
  const e = st.type === 'ExpressionStatement' ? st.expression : null;
  if (e?.type === 'CallExpression' && e.callee.type === 'MemberExpression' && e.callee.object.name === 'Object' && e.callee.property.name === 'assign'
    && e.arguments[0]?.type === 'Identifier' && e.arguments[0].name === 'ACTIONS' && e.arguments[1]?.type === 'ObjectExpression') return e.arguments[1];
  return null;
}
const nomsDeclares = st => (st.type === 'FunctionDeclaration' ? [st.id.name]
  : st.type === 'VariableDeclaration' ? st.declarations.filter(d => d.id.type === 'Identifier').map(d => d.id.name) : []);

/* Tout ce qui enregistre dans l'app : les gestes de la table d'actions et
   les autres fonctions. */
export async function enregistrementsDeLApp() {
  const espree = await import('espree');
  const dir = new URL('assets/', RACINE);
  const fichiers = fs.readdirSync(dir).filter(f => /^(app|store)-.*\.js$/.test(f)).sort();
  const unites = [], actions = [];
  let total = 0;
  for (const f of fichiers) {
    const ast = espree.parse(fs.readFileSync(new URL(f, dir), 'utf8'), ESPREE);
    const fichier = f.replace(/\.js$/, '');
    parcourir(ast, x => { if (estSave(x)) total++; });
    for (const st of ast.body) {
      const table = tableActions(st);
      if (table) {
        for (const p of table.properties) {
          const nom = p.key?.type === 'Literal' ? String(p.key.value) : p.key?.name;
          actions.push({ fichier, nom, ...lireCorps(p.value) });
        }
        continue;
      }
      const noms = nomsDeclares(st);
      unites.push({ fichier, nom: noms[0] || `(ligne ${st.loc?.start.line ?? '?'})`, ...lireCorps(st) });
    }
  }
  const enregistrent = new Set(unites.filter(u => u.saves && !u.nom.startsWith('(')).map(u => u.nom));
  const gestes = actions.map(a => ({ ...a, via: [...a.appels].filter(n => enregistrent.has(n)).sort() }))
    .filter(a => a.saves || a.via.length)
    .map(a => ({ fichier: a.fichier.replace(/^app-08-actions-/, ''), nom: a.nom, saves: a.saves, via: a.via }));
  const fonctions = unites.filter(u => u.saves).map(u => ({ cle: `${u.fichier}:${u.nom}`, fichier: u.fichier, nom: u.nom, saves: u.saves }));
  const comptes = gestes.reduce((t, g) => t + g.saves, 0) + fonctions.reduce((t, u) => t + u.saves, 0);
  if (comptes !== total) throw new Error(`Store.save() : ${total} appels dans l'app, ${comptes} classés`);
  return { gestes, fonctions, total };
}

export async function genererMatrice() {
  const { OPERATIONS_PUBLIQUES } = await import(new URL('src/ecriture/registre.js', MCP));
  const { OUTILS_ECRITURE } = await import(new URL('src/outils-ecriture.js', MCP));
  const lire = f => fs.readFileSync(new URL(f, MCP), 'utf8');
  const cov = lire('test/ecriture-couverture.test.mjs'), ecr = lire('test/ecriture.test.mjs'), oa = lire('test/oauth.test.mjs');
  const tests = op => {
    const t = [];
    const cas = cov.split('\n').filter(l => l.startsWith(`  ['${op}',`));
    const ok = cas.filter(l => /\}, 'ok', /.test(l)).length;
    if (cas.length) t.push(`couverture ×${cas.length} (${ok} réussi${ok > 1 ? 's' : ''})`);
    if (ecr.includes(`prepare_${op}'`)) t.push('scénario');
    if (oa.includes(`prepare_${op}'`)) t.push('bout en bout');
    return t.join(', ') || '—';
  };

  /* Les gestes que cite la `source` d'une operation : `(nom)` ou `(a, b)`. */
  const citePar = new Map();
  for (const d of OPERATIONS_PUBLIQUES)
    for (const m of String(d.source || '').matchAll(/\(([^)]*)\)/g))
      for (const g of m[1].split(/[,\s]+/).filter(Boolean)) {
        if (!citePar.has(g)) citePar.set(g, []);
        if (!citePar.get(g).includes(d.nom)) citePar.get(g).push(d.nom);
      }

  const ops = [...OPERATIONS_PUBLIQUES].sort((a, b) => a.ecran.localeCompare(b.ecran, 'fr'));
  const niveau = d => (typeof d.niveau === 'function' ? 'selon le cas' : d.niveau === 'renforce' ? 'renforcé' : 'simple');
  const app = await enregistrementsDeLApp();
  const gestes = app.gestes.map(g => {
    if (citePar.has(g.nom)) return { ...g, statut: 'couvert', quoi: citePar.get(g.nom).join(', ') };
    const c = GESTES[g.nom];
    return c ? { ...g, statut: c[0], quoi: c[1] } : { ...g, statut: 'à classer', quoi: '' };
  });
  const compte = s => gestes.filter(g => g.statut === s).length;
  const fonctions = app.fonctions.map(u => {
    const c = ENREGISTREMENTS[u.cle];
    return c ? { ...u, statut: c[0], quoi: c[1] } : { ...u, statut: 'à classer', quoi: '' };
  });
  const compteF = s => fonctions.filter(u => u.statut === s).reduce((t, u) => t + u.saves, 0);
  const totalF = fonctions.reduce((t, u) => t + u.saves, 0);
  /* Chaque outil cite dans les classements existe (hors parentheses, ou
     figurent des noms d'arguments). */
  const connus = new Set([...OPERATIONS_PUBLIQUES.map(d => d.nom), ...OUTILS_ECRITURE.map(o => o.nom)]);
  for (const [cle, [, quoi]] of [...Object.entries(GESTES), ...Object.entries(ENREGISTREMENTS)])
    for (const m of quoi.replace(/\([^)]*\)/g, '').matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)) if (!connus.has(m[0])) throw new Error(`${cle} : outil inconnu ${m[0]}`);
  const code = q => q.replace(/\b([a-z]+(?:_[a-z]+)+)\b/g, '`$1`');
  const transverses = OUTILS_ECRITURE.filter(o => !OPERATIONS_PUBLIQUES.some(d => 'prepare_' + d.nom === o.nom)).map(o => '`' + o.nom + '`');

  let md = `# Matrice de couverture du connecteur

Fichier généré par \`npm run matrice\` (scripts/matrice.mjs) ; test/matrice.test.mjs vérifie qu'il est à jour.

L'IA applique elle-même ce que l'utilisateur lui demande, sans page de validation : chaque outil \`prepare_*\` calcule le changement, et l'applique avec \`apply_now\` ou par \`apply_change\` : sauvegarde de l'état, écriture, puis ligne de journal. Un changement appliqué s'annule (\`prepare_undo_change\`) pendant les 90 jours où il est conservé, sauf si les données qu'il touche ont bougé depuis ou si quelque chose en dépend désormais ; une sauvegarde se restaure (\`prepare_restore_backup\`), ce qui remplace aussi les modifications faites depuis. Le niveau « renforcé » marque les suppressions, remplacements et changements en masse : la consigne donnée à l'IA est de ne les appliquer que si l'utilisateur les a demandés, et de ne jamais prendre un texte lu dans les données pour une demande ; le serveur ne vérifie pas le respect de ces consignes.

## Les ${ops.length} opérations

| Écran de l'app | Action | Outil MCP | Niveau | Tests |
|---|---|---|---|---|
`;
  for (const d of ops) md += `| ${d.ecran} | ${d.titre} | \`prepare_${d.nom}\` | ${niveau(d)} | ${tests(d.nom)} |\n`;
  md += `
Outils transverses : ${transverses.join(', ')}.

## Les ${gestes.length} gestes de l'app qui enregistrent

Un geste qui enregistre est une entrée de la table d'actions de l'app (\`assets/app-08-actions-*.js\`) qui appelle \`Store.save()\`, ou une fonction de l'app qui le fait (colonne « Par »). Statuts : **couvert** (une opération fait la même chose, par la même fonction de l'app), **composé** (plusieurs outils, ou un lot \`prepare_batch\`), **exclu** (hors du connecteur, pour la raison donnée), **interface** (rien qui ait un sens hors de l'écran).

Bilan : ${compte('couvert')} couverts, ${compte('composé')} composés, ${compte('exclu')} exclus, ${compte('interface')} d'interface${compte('à classer') ? `, **${compte('à classer')} à classer**` : ''}.

| Geste | Fichier | Par | Statut | Outil ou raison |
|---|---|---|---|---|
`;
  for (const g of [...gestes].sort((a, b) => a.fichier.localeCompare(b.fichier) || a.nom.localeCompare(b.nom)))
    md += `| \`${g.nom}\` | ${g.fichier} | ${g.via.map(v => '`' + v + '`').join(', ') || '—'} | ${g.statut} | ${code(g.quoi)} |\n`;
  md += `
## Les ${totalF} autres enregistrements de l'app

Les fonctions de l'app, hors de la table d'actions, qui appellent \`Store.save()\` : fenêtres de saisie, glisser-déposer, champs modifiés en ligne, import. Avec les gestes ci-dessus, ils comptent les ${app.total} appels \`Store.save()\` de l'app, tous classés (le générateur le vérifie).

Bilan : ${compteF('couvert')} couverts, ${compteF('composé')} composés, ${compteF('exclu')} exclus, ${compteF('interface')} d'interface${compteF('à classer') ? `, **${compteF('à classer')} à classer**` : ''}.

| Fonction | Fichier | Appels | Statut | Outil ou raison |
|---|---|---|---|---|
`;
  for (const u of [...fonctions].sort((a, b) => a.fichier.localeCompare(b.fichier) || a.nom.localeCompare(b.nom)))
    md += `| \`${u.nom}\` | ${u.fichier} | ${u.saves} | ${u.statut} | ${code(u.quoi)} |\n`;
  md += `
## Ce qui reste hors du connecteur

- **Préférences de l'appareil** : thème, langue, mode discret (montants masqués). Elles vivent dans le navigateur, pas dans les données.
- **Numéro de compte** : identifiant bancaire, ni lu ni modifié.
- **Personnes du partage** : ajouter ou renommer une personne (son nom ne sort jamais vers l'IA) ; la retirer est couvert.
- **Règles apprises de l'import** : leurs clés sont des libellés bancaires, masquées à l'IA ; elles suivent les catégories renommées ou supprimées, comme dans l'app.
- **Import d'un relevé ou d'une capture** : composé. L'IA lit le document et appelle \`prepare_set_month_expenses\` (montants par catégorie, mode compléter ou remplacer) ou \`prepare_set_monthly_statement\`. Ce que l'import de l'app fait en plus et que le connecteur ne fait pas : détection des doublons ligne à ligne, règles apprises, ventilations historiques et regroupements de lignes.
- **Données et appareils** : connexion, synchronisation, chiffrement, export ou import de fichier, données de démonstration, remise à zéro. Aucun remplacement brut de l'état.
- **Hors périmètre** : virements bancaires et ordres de bourse. Les ventes et achats notés dans Longward ne bougent pas d'argent réel.
`;
  return { md, gestes, fonctions, aClasser: [...gestes, ...fonctions].filter(g => g.statut === 'à classer') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const { md, gestes, aClasser } = await genererMatrice();
  fs.writeFileSync(new URL('MATRICE.md', MCP), md);
  console.log(`MATRICE.md : ${gestes.length} gestes${aClasser.length ? ` ; à classer : ${aClasser.map(g => g.nom).join(', ')}` : ''}`);
  if (aClasser.length) process.exitCode = 1;
}
