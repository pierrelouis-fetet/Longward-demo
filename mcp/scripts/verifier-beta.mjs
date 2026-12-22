/* Avant tout deploiement de la beta : la configuration est-elle bien celle
   de la beta, et de rien d'autre ?

   Une erreur ici relierait des testeurs a l'etat du proprietaire, ou
   ecraserait son Worker. Le controle ne connait aucun identifiant reel : il
   compare wrangler.beta.jsonc a son voisin wrangler.jsonc (rien en commun) et
   au wrangler.json de l'app du meme arbre (la meme base D1). Ce dernier point
   prouve la base et interdit de deployer depuis un autre arbre que celui de
   la beta. */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clePublique } from '../src/cle-supabase.js';

/* JSON avec commentaires et virgules finales, chaines respectees. */
export function lireJsonc(texte) {
  const sans = texte.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, chaine) => chaine ?? '');
  return JSON.parse(sans.replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, chaine, fin) => chaine ?? fin));
}

const chaines = x => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(chaines) : []);
const HEXA = /^[0-9a-f]{32}$/;
const INTERDITES = ['ETAT_CLE', 'EMAIL_AUTORISE', 'ACCESS_TEAM_DOMAIN', 'ACCESS_CLIENT_ID', 'ACCESS_CLIENT_SECRET'];
/* Une fois par heure : l'effacement promis a un compte supprime en depend. */
const PASSAGE_HORAIRE = '17 * * * *';
const SECRETES = ['CLE_COOKIE', 'TURNSTILE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];

/* Rend la liste des problemes ; vide, on peut deployer. */
export function verifier(beta, voisin, app) {
  const p = [];
  const exiger = (vrai, message) => { if (!vrai) p.push(message); };
  const vars = beta.vars || {};
  exiger(!chaines(beta).some(s => /[<>]/.test(s)), 'une valeur <...> reste a remplir');
  exiger(beta.name === 'longward-beta-mcp', 'name doit etre longward-beta-mcp');
  exiger(HEXA.test(beta.account_id || ''), 'account_id absent ou mal forme');
  exiger(vars.UTILISATEURS === 'comptes', 'UTILISATEURS doit valoir comptes');
  exiger(/^https:\/\/longward-beta-mcp\.[a-z0-9-]+\.workers\.dev\/mcp$/.test(vars.URL_MCP || ''), 'URL_MCP n\'est pas celle de longward-beta-mcp');
  for (const nom of INTERDITES) exiger(!(nom in vars), `${nom} est un reglage du mode historique`);
  for (const nom of SECRETES) exiger(!(nom in vars), `${nom} est un secret : wrangler secret put`);
  exiger(beta.preview_urls === false, 'preview_urls doit valoir false');
  exiger(beta.observability?.logs?.invocation_logs === false, 'invocation_logs doit valoir false');
  exiger(clePublique(vars.SUPABASE_PUBLISHABLE_KEY), 'SUPABASE_PUBLISHABLE_KEY n\'est pas une cle publiable');
  exiger(beta.triggers?.crons?.length === 1 && beta.triggers.crons[0] === PASSAGE_HORAIRE, `le passage planifie de la purge doit etre « ${PASSAGE_HORAIRE} »`);

  const kv = beta.kv_namespaces || [];
  exiger(kv.length === 2 && ['OAUTH_KV', 'WEALTH'].every(b => kv.some(n => n.binding === b)), 'liaisons KV : WEALTH et OAUTH_KV, rien d\'autre');
  exiger(kv.every(n => HEXA.test(n.id || '') && n.id === kv[0].id), 'WEALTH et OAUTH_KV doivent porter le meme namespace');

  const d1 = beta.d1_databases || [];
  const base = (app?.d1_databases || []).find(d => d.binding === 'DB');
  exiger(d1.length === 1 && d1[0].binding === 'DB', 'liaison D1 : DB, rien d\'autre');
  exiger(app?.name === 'longward-beta', 'cet arbre n\'est pas celui de l\'app beta (../wrangler.json)');
  exiger(!!base?.database_id && d1[0]?.database_id === base.database_id, 'DB n\'est pas la base de l\'app de cet arbre');

  const partage = new Set([voisin.name, voisin.account_id, voisin.vars?.URL_MCP, voisin.vars?.ACCESS_CLIENT_ID,
    ...(voisin.kv_namespaces || []).map(n => n.id), ...(voisin.d1_databases || []).map(d => d.database_id)].filter(Boolean));
  exiger(!chaines(beta).some(s => partage.has(s)), 'un identifiant, un nom ou une adresse est commun avec wrangler.jsonc');
  return p;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lire = chemin => lireJsonc(readFileSync(fileURLToPath(new URL(chemin, import.meta.url)), 'utf8'));
  let problemes;
  try { problemes = verifier(lire('../wrangler.beta.jsonc'), lire('../wrangler.jsonc'), lire('../../wrangler.json')); }
  catch (e) { problemes = ['configuration illisible : ' + e.message]; }
  for (const x of problemes) console.error('REFUS : ' + x);
  if (problemes.length) process.exit(1);
  console.log('Configuration de la beta verifiee.');
}
