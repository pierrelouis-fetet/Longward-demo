/* Construit src/noyau.genere.js a partir des parties de store.js.

   Le connecteur ne recalcule rien a sa facon : il execute le code meme de
   l'application. Les parties de assets/store.js sont des scripts classiques qui
   partagent une portee globale ; on les met bout a bout dans le corps d'une
   fonction, qui rend un noyau neuf a chaque appel. Un Worker interdit eval et
   new Function, d'ou la generation a la construction plutot qu'au vol.

   Tout se lit par l'arbre syntaxique (Espree), jamais par une recherche de
   texte : la liste des parties dans assets/parties.js, les declarations de
   premier niveau, les quelques noms empruntes aux autres fichiers. Une
   extraction textuelle pourrait prendre silencieusement la mauvaise
   declaration ; l'arbre, lui, rend la declaration entiere ou rien.

   La construction echoue, plutot qu'une reponse en production, quand :
   - un nom expose n'est plus declare au premier niveau d'une partie ;
   - un nom libre du noyau n'est ni un global du Worker ni un nom permis ;
   - un nom permis est utilise sans garde `typeof` ;
   - un nom d'une partie exclue est utilise par le noyau. */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, '..', '..');
const SORTIE = path.resolve(ICI, '..', 'src', 'noyau.genere.js');

const lire = rel => fs.readFileSync(path.join(RACINE, rel), 'utf8').replace(/\r\n/g, '\n');

/* Les noms dont le connecteur se sert. Une fonction absente d'ici n'est pas
   joignable depuis le Worker, c'est voulu : la surface reste lisible. */
export const NOMS_EXPOSES = [
  'Store', 'SCHEMA_VERSION', 'refreshAccounts', 'num', 'round2', 'todayISO', 'currentMonthKey',
  'horodatageApres',
  // patrimoine
  'patrimoine', 'nowTotals', 'dettesTotal', 'totalFinancier', 'netFinancier', 'horsFinancierTotal',
  'repartitionClasses', 'CLASSES_ACTIFS', 'ASSET_CLASSES', 'MOBILISABLE_LABEL', 'AFFECTATION_LABEL',
  'deltas', 'variationAn', 'objectiveStatus', 'derniereVariation', 'POCHES_EVOLUTION',
  // comptes
  'ETABS', 'COMPTES', 'comptesOuverts', 'etabById', 'compteById', 'valeurCompte', 'cashCompte',
  'lignesDe', 'nomLignePlacement', 'typeCompte', 'nomCompteV2', 'nomEtabDe', 'creditsEnCours', 'projectionCredit',
  'mensualiteCredit', 'finCredit',
  // positions
  'posValue', 'posInvested', 'posPerfPct', 'posPerfEur', 'posDayChange', 'assetClassDe', 'roleDe',
  'portfolioPnl', 'latentPnl', 'latentNonCote', 'coursAsOf',
  // allocation
  'rebalanceRows', 'etatCibles', 'allocationByAsset', 'allocationByAccount',
  'allocationParDisponibilite', 'sommeCibles', 'perimetreReequilibrage',
  // budget
  'B', 'expenseRowTotal', 'expenseSeries', 'expenseYears', 'expenseYearStats',
  'expenseCategories', 'categoriesSaisie', 'categorieRetiree', 'expenseByCategory',
  'expenseCategoryTotal', 'currentExpenseMonth', 'parseSomme', 'addExpenseCategory',
  'ensureCalendarMonths', 'chargeMensuelle', 'chargePeriode', 'CHARGE_PERIODE_LABEL',
  'fixedTotal', 'prochaineEcheance', 'incomeTotal', 'revenuMensuel', 'budgetFrame',
  'savingsReconciliation', 'monthlyPace', 'runway', 'apportsTotal', 'apportsTries',
  // historique et ventes
  'historySeries', 'rowTotal', 'rowNet', 'rowIsEmpty', 'HISTORY_RANGES', 'rangeBornes',
  'salesStats', 'journalVentes', 'statsDesVentes', 'resultatVente', 'estReglementCreance',
  // controles
  'healthChecks', 'signalerInvalides', 'lireNombre', 'nombreValide', 'MONTANT_MAX',
  /* --- les ecritures (ecriture/operations) : les regles et les mutations du
     store, appelees telles quelles par les operations du connecteur. --- */
  'estDeclare', 'partEstValide', 'BORNES_NOMBRE', 'genreDeCle', 'genreDuChemin', 'roundQty',
  'AFFECTATIONS', 'TYPES_COMPTE', 'typesPerso', 'typesCompteChoix', 'creerTypePerso', 'compteEstUnPlacement',
  'etablissementAccepte', 'confirmerSolde', 'confirmerBien', 'dateApresSaisie', 'dateQuiSuit', 'USAGES_BIEN',
  'VL_PERIODES', 'comptesPourCategorie', 'isCalendarMonth', 'litPlacement',
  'validerCreditSaisi', 'lirePartCredit', 'creerChargeDuCredit', 'MOTIFS_ARCHIVE', 'enTransaction',
  'archiverParTransfert', 'destinationsTransfert', 'soldeTransferable', 'deplacerLignesArchivees',
  'destinationsLignes', 'comptesAnciens', 'retirerComptesClos', 'supprimerCompteClos', 'dispositionApercu', 'deplacerCarteApercu', 'basculerCarteApercu', 'retablirDispositionApercu', 'dispositionMarches', 'deplacerCarteMarches', 'basculerCarteMarches', 'retablirDispositionMarches', 'notifsMasquees', 'oublierCompteParDefaut', 'poserCompteParDefaut',
  'erreurAchat', 'declarerAchat', 'modifierAchat', 'retirerAchat', 'deviseBase', 'isinCorrige', 'isinIsValid',
  'clearMonthRow', 'partsDuReleve', 'noterGainDuReleve', 'masquerRappel', 'reporterRappel', 'moisRevolu',
  'changementDeTypePossible', 'CHARGE_PERIODES', 'STATUTS_LIGNE', 'creditsDuBien', 'delierChargeDuCredit',
  'delierDuBien', 'nommerPlacementImmo', 'rattacherCredit', 'renameExpenseCategory', 'removeExpenseCategory',
  'deplacerCategorie', 'retirerCategorie', 'reprendreCategorie', 'neePlusDetailler', 'regrouperMois',
  'reprendreLeDetail', 'validerPartsSaisies', 'ecrirePartsSaisies', 'APPORTS', 'suivreCibleObjectif',
  'departsPossibles', 'identifiantPersonne',
  'verifierMouvement', 'mouvementCash', 'cashTargets', 'partiesDeCash', 'verifierCession', 'cederPlacement',
  'verifierVenteBien', 'vendreBien', 'verifierVente', 'sellPosition', 'verifierDeclaration', 'declarerVente',
  'annulerVente', 'verifierAnnulation', 'verifierAchat', 'acheterTitres', 'comptesJournalVentes',
  /* Les operations d'ecriture du connecteur (src/ecriture/operations). */
  'CLE_DEMARRAGE', 'CLE_PART', 'CLE_TRESORERIE', 'appliquerModeleCibles', 'changeVenteEnregistre', 'cleNotif',
  'clesDeLignes', 'compteAdmissibleParDefaut', 'compteParDefaut', 'comptesClosDetaches', 'confirmerRapprochement',
  'contributors', 'creerSociete', 'currentMonthPending', 'dateApresChangement', 'dateISOValide', 'depensesEnAttente',
  'destinationAuto', 'deviseVenteOrigine', 'dissocierParticipation', 'ecarterRapprochement', 'entiteParCle',
  'estActifTerminal', 'estCompteDeParts', 'estDetenuEnDirect', 'estUnBien', 'fusionnerSocietes', 'impactArchivage',
  'masquerNotif', 'montantChange', 'montantVenteConnu', 'nettoyerSocietes', 'partageDeCible', 'projectionSettings',
  'rattacherASociete', 'rendreNotifs', 'renommerSociete', 'renseignerVenteJournal', 'retirerPersonne', 'societeParId',
  'stockTotals', 'suggestedMonthly', 'entitesDeSociete', 'societesDeclarees', 'MODELES_CIBLES', 'FAMILLES_NOTIF',
  'setPath', 'getPath', 'suggestionsRapprochement',
];

/* Les parties que le noyau ne charge pas, et pourquoi. La construction
   verifie qu'aucun nom qu'elles declarent n'est utilise par le reste. */
export const PARTIES_EXCLUES = {
  /* La lecture de fichiers CSV et XLSX (import) : le connecteur n'en lit
     aucun, et c'est elle qui demande le lecteur XML du navigateur. */
  'assets/store-08-import.js': 'import de fichiers, sans usage dans le connecteur',
};

/* Les quelques noms que le store emprunte aux autres fichiers de la page :
   la langue et sa typographie, la liste des categories par defaut, une
   fonction de lecture du reequilibrage. Ils sont repris de leur source, pas
   reecrits, et ce sont les seuls : `seed-budget.js` porte aussi une graine
   (SEED_BUDGET), qui peut contenir des donnees personnelles dans une instance
   privee et ne doit jamais entrer dans le noyau.
   Le troisieme element, facultatif, liste des noms repris seulement si le
   fichier les declare : la demonstration publique pose ses categories par
   defaut dans la langue de l'utilisateur (EXPENSE_CATEGORIES_FR), l'instance
   privee n'a que la liste anglaise. */
export const EMPRUNTS = [
  ['assets/i18n-1-socle.js', ['LOCALES', 'locale', 'enAnglais', 'guill']],
  ['assets/i18n-3-anglais-fin.js', ['t', 'uniteMonetaire', 'trad', 'deuxPoints']],
  ['assets/seed-budget.js', ['categoriesParDefaut', 'EXPENSE_CATEGORIES'], ['EXPENSE_CATEGORIES_FR']],
  ['assets/insights.js', ['lignesReequilibrage']],
  /* La ligne de placement telle que l'app la construit a partir d'un
     formulaire : regles de la date d'estimation, du detail du cout et des
     creances. Elle ne lit que le store. */
  ['assets/app-08-actions-apercu.js', ['litPlacement']],
  /* Ecrire et lire un champ par son chemin, comme les champs de l'app. */
  ['assets/app-01-socle.js', ['setPath', 'getPath']],
];

/* Les noms libres que le store a le droit de laisser sans definition, parce
   qu'il les garde par `typeof` : la synchronisation, les cours, la graine de
   la demonstration. Chaque usage doit rester sous une telle garde. */
export const LIBRES_PERMIS = new Set(['CloudSync', 'Quotes', 'SEED_VERSION']);
const GLOBAUX_DU_WORKER = new Set(['undefined', 'String', 'structuredClone', 'Array', 'Object', 'Set',
  'Math', 'JSON', 'Number', 'Infinity', 'Map', 'Boolean', 'isNaN', 'Proxy', 'isFinite',
  'Error', 'TypeError', 'RangeError', 'parseInt', 'parseFloat', 'console', 'encodeURIComponent',
  'decodeURIComponent', 'Uint8Array', 'TextDecoder', 'TextEncoder', 'RegExp', 'NaN', 'Symbol',
  'Promise', 'WeakMap', 'WeakSet', 'BigInt', 'Reflect', 'crypto', 'URL', 'DataView', 'ArrayBuffer',
  'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array',
  'Float64Array', 'atob', 'btoa']);

async function outils() {
  const espree = await import('espree');
  const eslintScope = await import('eslint-scope');
  return { espree, eslintScope };
}

/* Les noms declares au premier niveau d'un script, avec leur noeud. */
function declarations(ast) {
  const noms = new Map();
  for (const n of ast.body) {
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) noms.set(n.id.name, n);
    if (n.type === 'VariableDeclaration') {
      for (const d of n.declarations) if (d.id.type === 'Identifier') noms.set(d.id.name, n);
    }
  }
  return noms;
}

function partiesDuStore(espree) {
  const src = lire('assets/parties.js');
  const ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: 'script' });
  let liste = null;
  const visiter = n => {
    if (!n || typeof n !== 'object' || liste) return;
    if (n.type === 'Property' && n.key && (n.key.value === 'assets/store.js') && n.value.type === 'ArrayExpression') {
      liste = n.value.elements.map(e => {
        if (!e || e.type !== 'Literal' || typeof e.value !== 'string') throw new Error('assets/parties.js : entree non litterale');
        return e.value;
      });
      return;
    }
    for (const k of Object.keys(n)) if (k !== 'parent') {
      const v = n[k];
      if (Array.isArray(v)) v.forEach(visiter); else if (v && typeof v.type === 'string') visiter(v);
    }
  };
  visiter(ast);
  if (!liste || !liste.length) throw new Error('assets/parties.js : groupe assets/store.js introuvable ou vide');
  return liste;
}

function emprunts(espree) {
  return EMPRUNTS.map(([f, obligatoires, facultatifs = []]) => {
    const src = lire(f);
    const decl = declarations(espree.parse(src, { ecmaVersion: 'latest', sourceType: 'script', range: true }));
    const noms = [...obligatoires, ...facultatifs.filter(nom => decl.has(nom))];
    const morceaux = noms.map(nom => {
      const n = decl.get(nom);
      if (!n) throw new Error(`${f} : declaration de « ${nom} » introuvable`);
      if (n.type === 'VariableDeclaration' && n.declarations.length !== 1) {
        throw new Error(`${f} : « ${nom} » partage sa declaration avec d'autres noms`);
      }
      return src.slice(n.range[0], n.range[1]);
    });
    return `/* ---- emprunte a ${f} : ${noms.join(', ')} ---- */\n` + morceaux.join('\n');
  }).join('\n');
}

/* Les parents de chaque noeud, pour remonter d'une reference a ses gardes. */
function parents(ast) {
  const p = new Map();
  const visiter = (n, parent) => {
    if (!n || typeof n.type !== 'string') return;
    p.set(n, parent);
    for (const k of Object.keys(n)) {
      if (k === 'range' || k === 'loc') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(x => visiter(x, n)); else if (v && typeof v.type === 'string') visiter(v, n);
    }
  };
  visiter(ast, null);
  return p;
}

/* Parcours generique d'un sous-arbre. */
function parcourir(n, f) {
  if (!n || typeof n.type !== 'string') return;
  if (f(n) === false) return;
  for (const k of Object.keys(n)) {
    if (k === 'range' || k === 'loc') continue;
    const v = n[k];
    if (Array.isArray(v)) v.forEach(x => parcourir(x, f)); else if (v && typeof v.type === 'string') parcourir(v, f);
  }
}

/* `typeof X` ou X est bien le nom global libre (pas une variable locale du
   meme nom qui le masquerait). */
const estTypeof = (x, nom, refs) => x.type === 'UnaryExpression' && x.operator === 'typeof'
  && x.argument.type === 'Identifier' && x.argument.name === nom
  && !refs.get(x.argument)?.resolved;

const exprDeFonction = f => {
  if (f.body.type !== 'BlockStatement') return f.body;
  const corps = f.body.body;
  return corps.length === 1 && corps[0].type === 'ReturnStatement' ? corps[0].argument : null;
};
const estFonction = n => n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression');
/* Une fonction asynchrone rend une promesse, un generateur un iterateur :
   deux objets toujours vrais, quel que soit le test qu'ils enveloppent. */
const rendSonExpression = f => !f.async && !f.generator;

/* Chaque identifiant de l'arbre, relie a sa reference eslint-scope (et donc
   a la variable exacte qu'il designe, portee comprise). */
function referencesDe(gestion) {
  const refs = new Map();
  for (const portee of gestion.scopes) for (const r of portee.references) refs.set(r.identifier, r);
  return refs;
}

/* Ce qu'une variable peut garder, d'apres sa SEULE definition :
   - { fonction: expr } : une fonction dont le corps est une seule expression
     rendue ; elle ne garde que si elle est APPELEE (sa valeur, une fonction,
     est toujours vraie) ;
   - { valeur: expr } : une constante, ou une variable jamais reaffectee ;
     elle ne garde que lue telle quelle, sans appel.
   Plusieurs definitions, une reaffectation, une forme inconnue : rien. */
function gardienDe(variable) {
  if (!variable || variable.defs.length !== 1) return null;
  const d = variable.defs[0];
  if (d.type === 'FunctionName' && d.node.type === 'FunctionDeclaration') {
    const ecrites = variable.references.filter(r => r.isWrite()).length;
    return ecrites === 0 && rendSonExpression(d.node) ? { fonction: exprDeFonction(d.node) } : null;
  }
  if (d.type === 'Variable' && d.node.type === 'VariableDeclarator' && d.node.id.type === 'Identifier' && d.node.init) {
    const ecrites = variable.references.filter(r => r.isWrite()).length;
    if (ecrites !== 1) return null;                    // l'initialisation seule
    if (estFonction(d.node.init)) return rendSonExpression(d.node.init) ? { fonction: exprDeFonction(d.node.init) } : null;
    return { valeur: d.node.init };
  }
  return null;
}

/* LE SENS DES GARDES. Pour un nom permis X, deux questions sur une
   expression e : "si e est vraie, X est-il defini ?" (vrai) et "si e est
   fausse, X est-il defini ?" (faux). Elles se calculent sur `typeof X`
   compare a une chaine, `!`, `&&`, `||`, et sur les "gardiens" (voir
   gardienDe), resolus par la portee et non par leur nom : une variable locale
   qui porte le nom d'un gardien n'en est pas un. Une reference placee dans la
   mauvaise branche, ou un cas ambigu, fait echouer la construction. */
function analyseurDeGardes(refs, nom) {
  const memo = new Map();
  const enCours = new Set();
  const sensDuGardien = (variable, forme, cote) => {
    const g = gardienDe(variable);
    const expr = g && g[forme];
    if (!expr) return false;
    const cle = forme + ':' + cote;
    if (!memo.has(variable)) memo.set(variable, new Map());
    const m = memo.get(variable);
    if (m.has(cle)) return m.get(cle);
    if (enCours.has(variable)) return false;
    enCours.add(variable);
    const r = sens(expr, cote);
    enCours.delete(variable);
    m.set(cle, r);
    return r;
  };
  function sens(e, cote) {
    if (!e) return false;
    if (e.type === 'UnaryExpression' && e.operator === '!') return sens(e.argument, cote === 'vrai' ? 'faux' : 'vrai');
    if (e.type === 'BinaryExpression' && ['===', '==', '!==', '!='].includes(e.operator)) {
      const [t, lit] = estTypeof(e.left, nom, refs) ? [e.left, e.right] : estTypeof(e.right, nom, refs) ? [e.right, e.left] : [null, null];
      if (!t || lit.type !== 'Literal' || typeof lit.value !== 'string') return false;
      const egal = e.operator === '===' || e.operator === '==';
      const indefini = lit.value === 'undefined';
      /* typeof X !== 'undefined' : vrai => defini. typeof X === 'undefined' :
         faux => defini. typeof X === 'function' : vrai => defini. */
      if (indefini) return cote === 'vrai' ? !egal : egal;
      return cote === 'vrai' && egal;
    }
    if (e.type === 'LogicalExpression' && e.operator === '&&') {
      return cote === 'vrai'
        ? sens(e.left, 'vrai') || sens(e.right, 'vrai')
        : sens(e.left, 'faux') && (sens(e.right, 'faux') || sens(e.left, 'vrai'));
    }
    if (e.type === 'LogicalExpression' && e.operator === '||') {
      return cote === 'vrai'
        ? sens(e.left, 'vrai') && (sens(e.right, 'vrai') || sens(e.left, 'faux'))
        : sens(e.left, 'faux') || sens(e.right, 'faux');
    }
    if (e.type === 'Identifier') return sensDuGardien(refs.get(e)?.resolved, 'valeur', cote);
    /* Les arguments ne changent rien au sens : un parametre n'est jamais un
       gardien, donc la partie de l'expression qui en depend ne garde rien. */
    if (e.type === 'CallExpression' && e.callee.type === 'Identifier') {
      return sensDuGardien(refs.get(e.callee)?.resolved, 'fonction', cote);
    }
    return false;
  }
  return sens;
}

const sortTout = s => s && (s.type === 'ReturnStatement' || s.type === 'ThrowStatement'
  || (s.type === 'BlockStatement' && s.body.length > 0 && sortTout(s.body[s.body.length - 1])));

/* Une reference a un nom permis est gardee si elle est l'operande d'un
   `typeof`, ou si un test qui l'entoure garantit, dans sa branche, que le
   nom est defini, ou si un `if (test) return` place avant elle dans le meme
   bloc le garantit pour la suite (sauf a travers une declaration de
   fonction, remontee avant ce test). */
function estGardee(id, nom, parentDe, sens, refs) {
  const pere = parentDe.get(id);
  if (pere && estTypeof(pere, nom, refs)) return true;
  let enfant = id;
  for (let n = pere; n; enfant = n, n = parentDe.get(n)) {
    if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
      if (enfant === n.consequent && sens(n.test, 'vrai')) return true;
      if (enfant === n.alternate && sens(n.test, 'faux')) return true;
    }
    if (n.type === 'LogicalExpression' && enfant === n.right) {
      if (n.operator === '&&' && sens(n.left, 'vrai')) return true;
      if (n.operator === '||' && sens(n.left, 'faux')) return true;
    }
    /* Une declaration de fonction est remontee en tete de sa portee : elle
       peut s'appeler avant le retour anticipe, qui ne la garde donc pas. */
    if ((n.type === 'BlockStatement' || n.type === 'Program') && enfant.type !== 'FunctionDeclaration') {
      const i = n.body.indexOf(enfant);
      for (let k = 0; k < i; k++) {
        const s = n.body[k];
        if (s.type === 'IfStatement' && !s.alternate && sortTout(s.consequent) && sens(s.test, 'faux')) return true;
      }
    }
  }
  return false;
}

function verifierNoms(texte, espree, eslintScope, nomsExclus, globauxEnPlus = []) {
  const ast = espree.parse(texte, { ecmaVersion: 'latest', sourceType: 'module', range: true });
  const gestion = eslintScope.analyze(ast, { ecmaVersion: 2024, sourceType: 'module' });
  const parentDe = parents(ast);
  const refs = referencesDe(gestion);
  const gardes = Object.fromEntries([...LIBRES_PERMIS].map(n => [n, analyseurDeGardes(refs, n)]));
  const erreurs = [];
  const libres = new Set();
  for (const r of gestion.globalScope.through) {
    const nom = r.identifier.name;
    if (GLOBAUX_DU_WORKER.has(nom) || globauxEnPlus.includes(nom)) continue;
    if (nomsExclus.has(nom)) { erreurs.push(`« ${nom} » vient d'une partie exclue`); continue; }
    if (LIBRES_PERMIS.has(nom)) {
      if (!estGardee(r.identifier, nom, parentDe, gardes[nom], refs)) erreurs.push(`« ${nom} » utilise sans garde typeof (position ${r.identifier.range[0]})`);
      continue;
    }
    libres.add(nom);
  }
  if (libres.size) erreurs.push('noms libres sans definition : ' + [...libres].join(', '));
  if (erreurs.length) throw new Error('noyau refuse :\n- ' + [...new Set(erreurs)].join('\n- '));
}

/* `horlogeNative` : la variante de test, sans la substitution de Date et
   d'Intl, pour comparer au navigateur (meme code, horloge du processus). */
export async function construire({ ecrire = true, sortie = SORTIE, horlogeNative = false } = {}) {
  const { espree, eslintScope } = await outils();
  const toutes = partiesDuStore(espree);
  const parties = toutes.filter(p => !(p in PARTIES_EXCLUES));
  const inconnues = Object.keys(PARTIES_EXCLUES).filter(p => !toutes.includes(p));
  if (inconnues.length) throw new Error('parties exclues absentes du manifeste : ' + inconnues.join(', '));

  const sources = parties.map(p => ({ p, src: lire(p) }));
  const declares = new Set();
  for (const x of sources) {
    for (const nom of declarations(espree.parse(x.src, { ecmaVersion: 'latest', sourceType: 'script' })).keys()) declares.add(nom);
  }
  /* Un nom emprunte (litPlacement) s'expose comme un nom du store : il est
     repris de sa source par l'arbre syntaxique, voir EMPRUNTS. */
  const empruntes = new Set(EMPRUNTS.flatMap(([, obligatoires]) => obligatoires));
  const manquants = NOMS_EXPOSES.filter(n => !declares.has(n) && !empruntes.has(n));
  if (manquants.length) throw new Error('noms absents du store : ' + manquants.join(', '));
  const nomsExclus = new Set();
  for (const p of Object.keys(PARTIES_EXCLUES)) {
    for (const nom of declarations(espree.parse(lire(p), { ecmaVersion: 'latest', sourceType: 'script' })).keys()) {
      if (!declares.has(nom)) nomsExclus.add(nom);
    }
  }

  const corps = sources.map(x => `/* ---- ${x.p} ---- */\n${x.src}`).join('\n');
  const texteAvantEmpreinte = `/* FICHIER GENERE par mcp/scripts/construire-noyau.mjs : ne pas modifier.
   Source : ${parties.join(', ')}.
   Exclu : ${Object.keys(PARTIES_EXCLUES).join(', ') || 'rien'}.
   Chaque appel de creerNoyau() rend un modele neuf : aucun etat ne survit
   d'une requete a l'autre dans l'isolat. */

${horlogeNative ? '/* Variante de test : horloge native du processus. */' : "import { DateParis, IntlParis } from './fuseau.js';"}

export const PARTIES = ${JSON.stringify(parties)};
export const VERSION_SOURCES = "@@VERSION_SOURCES@@";

export function creerNoyau(graine) {
${horlogeNative ? '' : `  /* L'heure de Paris, comme dans le navigateur du proprietaire (voir fuseau.js). */
  const Date = DateParis;
  const Intl = IntlParis;
`}  /* Le stockage du navigateur n'existe pas ici : le noyau ne garde rien, il
     calcule sur l'etat qu'on lui pose. */
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
  const partieChargee = () => {};
  const currentLang = () => 'fr';
  const FR = {};
  const I18N = {};
  /* La graine ne sert qu'a la migration et aux valeurs par defaut d'un etat
     ancien. SEED_VERSION reste absent : il n'existe que dans la graine de la
     demonstration, et sa presence ouvrirait les chemins du mode exemple. */
  const SEED = graine;
  const SEED_ACCOUNTS = (graine && graine.accounts) || [];
  /* La confirmation visuelle d'un enregistrement appartient a l'interface. */
  const flashSaved = () => {};
${emprunts(espree)}
${corps}
  return { ${NOMS_EXPOSES.join(', ')} };
}
`;
  verifierNoms(texteAvantEmpreinte, espree, eslintScope, nomsExclus, horlogeNative ? ['Date', 'Intl'] : []);
  /* L'empreinte des sources EXECUTEES : le texte genere lui-meme (les parties,
     et des fichiers empruntes les seules declarations reprises), plus
     l'horloge de Paris et ce generateur. Un fichier emprunte qui change
     ailleurs que dans ce qui est repris ne change pas le noyau. */
  const empreinte = crypto.createHash('sha256');
  empreinte.update(texteAvantEmpreinte);
  empreinte.update(lire('mcp/src/fuseau.js'));
  empreinte.update(lire('mcp/scripts/construire-noyau.mjs'));
  const versionSources = empreinte.digest('hex').slice(0, 16);
  const texte = texteAvantEmpreinte.replace('"@@VERSION_SOURCES@@"', JSON.stringify(versionSources));
  if (ecrire) {
    fs.mkdirSync(path.dirname(sortie), { recursive: true });
    fs.writeFileSync(sortie, texte.replace(/\r\n/g, '\n'));
  }
  return { parties, exclues: Object.keys(PARTIES_EXCLUES), octets: Buffer.byteLength(texte), versionSources, texte };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await construire();
  console.log(`noyau genere : ${r.parties.length} parties, ${r.octets} octets, sources ${r.versionSources}`);
}

/* Le controle des noms, seul, pour les tests du generateur. */
export async function controlerTexte(texte, nomsExclus = new Set()) {
  const { espree, eslintScope } = await outils();
  verifierNoms(texte, espree, eslintScope, nomsExclus);
}
