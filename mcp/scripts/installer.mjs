/* L'installation guidee du connecteur chez soi : `npm run installer`.

   Une seule personne, son app Longward (Pages et KV) et son propre Worker,
   avec Cloudflare Access pour seule connexion. Le programme lit, montre ce
   qu'il a compris, demande un accord, puis ecrit. Chaque etape faite se relit
   au lieu de se refaire : on le relance apres une coupure, ou pour mettre le
   connecteur a jour.

   Ce qui protege une installation existante est le marqueur, une cle du KV de
   l'app : il lie le compte Cloudflare, le Worker, le KV et la cle d'etat, et
   porte un identifiant tire au hasard, que le Worker porte aussi (la variable
   INSTALLATION). Un Worker du meme nom sans cet identifiant appartient a
   quelqu'un d'autre ou a une installation faite a la main : on s'arrete sans
   rien ecrire.

   Les secrets passent a wrangler par son entree standard : jamais en argument
   (la liste des processus les montrerait), ni dans un fichier, ni a l'ecran.
   La cle d'etat en est un : elle peut etre `state:<adresse e-mail>`. Le
   marqueur n'en garde que l'empreinte, et l'ecran n'en montre qu'un debut. */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lireJsonc } from './verifier-beta.mjs';
import { cleEtat } from '../src/etat.js';
import { textes } from './installer-textes.mjs';

export const MARQUEUR = 'mcp:installation';
export const FICHIER_LOCAL = 'wrangler.local.jsonc';
const HEXA = /^[0-9a-f]{32}$/;
const NOM = /^[a-z0-9](?:[a-z0-9-]{0,52}[a-z0-9])?$/;
const ADRESSE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/* Ce qui ouvre un acces, et survit au Worker : autorisations, jetons,
   parcours de connexion en cours. Les seules cles qu'une coupure efface. */
const ACCES = ['grant:proprietaire:', 'token:proprietaire:', 'transaction:'];
/* Les traces d'un connecteur, quel que soit son mode. */
const TRACES = ['grant:', 'token:', 'transaction:', 'mcp:'];

/* Un arret voulu : son message suffit, sans pile d'appels. */
export class Arret extends Error {}

/* --- ce que wrangler rend ------------------------------------------------- */

const sansCouleur = s => String(s).replace(/\u001b\[[0-9;]*m/g, '');
const json = s => { try { return JSON.parse(s); } catch { return undefined; } };

/* La configuration de l'app telle que `wrangler pages download config` la
   rend : des tables TOML dont les valeurs utiles sont des chaines. Le haut du
   fichier decrit les previsualisations ; seule `env.production` est l'app. */
export function lireConfigurationPages(toml) {
  const kv = [], d1 = [];
  let ici = null;
  for (const brute of String(toml).split(/\r?\n/)) {
    const ligne = brute.trim();
    const table = /^\[\[?\s*([^\]]+?)\s*\]?\]$/.exec(ligne);
    if (table) {
      const liste = table[1] === 'env.production.kv_namespaces' ? kv : table[1] === 'env.production.d1_databases' ? d1 : null;
      ici = liste ? {} : null;
      if (liste) liste.push(ici);
      continue;
    }
    const valeur = ici && /^([A-Za-z0-9_-]+)\s*=\s*("(?:[^"\\]|\\.)*")$/.exec(ligne);
    if (valeur) ici[valeur[1]] = json(valeur[2]);
  }
  return { kv: kv.find(n => n.binding === 'WEALTH')?.id ?? null, d1: d1.length > 0 };
}

/* « Configuration endpoint » ou « Issuer », tels que Cloudflare les affiche. */
export function lireAdresseAccess(saisie) {
  const m = /^https:\/\/([a-z0-9-]+\.cloudflareaccess\.com)\/cdn-cgi\/access\/sso\/oidc\/([A-Za-z0-9_-]{8,128})(?:\/\.well-known\/openid-configuration)?\/?$/.exec(String(saisie).trim());
  return m ? { equipe: m[1], client: m[2], issuer: `https://${m[1]}/cdn-cgi/access/sso/oidc/${m[2]}` } : null;
}

/* Les cles que le connecteur sait lire, par sa propre regle : les
   sauvegardes et les cles de synchronisation de l'app n'en sont pas. */
const estEtat = cle => { try { return cleEtat({ ETAT_CLE: cle }) === cle; } catch { return false; } };
export const empreinte = cle => createHash('sha256').update(cle).digest('hex').slice(0, 32);

/* Des noms a montrer : d'une adresse e-mail, deux lettres et le domaine, ou
   ce qu'il en faut pour distinguer deux noms. Cloudflare nomme un compte
   d'apres l'adresse de son proprietaire. */
export function masquer(noms) {
  for (let n = 2; ; n++) {
    const vus = noms.map(c => c.replace(/([^\s@:]+)@/g, (_, nom) => nom.slice(0, n) + '…@'));
    if (new Set(vus).size === noms.length || n > 64) return vus;
  }
}

export function nodeAccepte(version) {
  const [majeur, mineur] = String(version).split('.').map(Number);
  return majeur >= 24 || (majeur === 22 && mineur >= 19);
}

/* --- le controle final ---------------------------------------------------- */

/* Ce qu'un connecteur bien regle repond, sans se connecter. La derniere ligne
   prouve les secrets : sans eux, la connexion ne part pas vers Access. Elle
   prouve aussi que la version en ligne est celle qui vient d'etre reglee.
   Rend le nom du premier controle en defaut, ou null. */
export async function controler(url, { equipe, client }, aller) {
  const origine = new URL(url).origin;
  const lire = async (chemin, init) => aller(origine + chemin, { redirect: 'manual', ...init });
  const controles = [
    ['aide', async () => { const r = await lire('/'); return r.status === 200 && (await r.text()).includes(url); }],
    ['metadonnees', async () => { const r = await lire('/.well-known/oauth-authorization-server'); return r.status === 200 && (await r.json()).issuer === origine; }],
    ['ressource', async () => { const r = await lire('/.well-known/oauth-protected-resource'); return r.status === 200 && (await r.json()).resource === url; }],
    ['jeton', async () => (await lire('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status === 401],
    ['connexion', async () => {
      const r = await lire('/connexion?retour=/autorisations');
      const vers = new URL(r.headers.get('Location') || '', origine);
      return r.status === 302 && vers.host === equipe && vers.searchParams.get('client_id') === client;
    }],
  ];
  for (const [nom, essai] of controles) {
    try { if (!await essai()) return nom; } catch { return nom; }
  }
  return null;
}

/* Une adresse workers.dev neuve met quelques instants a repondre partout. */
async function controlerAvecPatience(url, acces, { aller, pause, essais = 12 }) {
  let defaut = null;
  for (let n = 0; n < essais; n++) {
    defaut = await controler(url, acces, aller);
    if (!defaut) return null;
    if (n < essais - 1) await pause(5000);
  }
  return defaut;
}

/* --- le deroule ------------------------------------------------------------ */

/* `o` : racine (le dossier mcp/), wrangler (son programme), dire, demander,
   demanderSecret, ouvrir, aller (fetch), pause, langue, et les options :
   `reprendre` (depuis un autre dossier), `nom` (celui du Worker), `access`
   (refaire les reglages d'Access), `couper` (fermer le connecteur et effacer
   tous les acces donnes). L'adresse admise ne se change qu'apres une coupure : les
   acces donnes sous l'ancienne resteraient valides. */
export async function installer(o) {
  const t = textes(o.langue);
  const { dire, demander } = o;
  const arreter = (cle, v) => { throw new Arret(t(cle, v)); };
  const local = path.join(o.racine, FICHIER_LOCAL);
  const temporaire = fs.mkdtempSync(path.join(o.temporaires ?? os.tmpdir(), 'longward-'));
  const base = path.join(temporaire, 'base.jsonc');
  const env = { ...process.env, ...o.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false' };
  const nettoyer = () => fs.rmSync(temporaire, { recursive: true, force: true });
  process.once('exit', nettoyer);

  /* Un appel a wrangler. `interactif` lui laisse le clavier et l'ecran ;
     sinon sa sortie revient ici et il ne pose aucune question. */
  const wrangler = (args, { interactif = false, entree = null, dossier = o.racine } = {}) => new Promise((ok, ko) => {
    const p = spawn(process.execPath, [o.wrangler, ...args], { cwd: dossier, env, stdio: interactif ? 'inherit' : 'pipe' });
    let sortie = '', erreur = '';
    if (!interactif) {
      p.stdout.setEncoding('utf8').on('data', d => { sortie += d; });
      p.stderr.setEncoding('utf8').on('data', d => { erreur += d; });
      p.stdin.on('error', () => {});
      p.stdin.end(entree ?? '');
    }
    p.on('error', ko);
    p.on('close', code => ok({ code, sortie, erreur: sansCouleur(erreur) }));
  });
  const echec = (quoi, r) => arreter('wrangler_echec', { quoi, detail: r.erreur.split('\n').map(l => l.trim()).filter(l => l && !/Logs were written|open an issue/.test(l)).slice(-4).join('\n') });
  const lu = async (quoi, args, options) => {
    const r = await wrangler(args, options);
    const x = r.code === 0 ? json(r.sortie) : undefined;
    return x === undefined ? echec(quoi, r) : x;
  };
  const choisir = async (question, choix) => {
    choix.forEach((c, i) => dire(`  ${i + 1}. ${c}`));
    for (;;) {
      const n = Number((await demander(question)).trim());
      if (Number.isInteger(n) && n >= 1 && n <= choix.length) return n - 1;
      dire(t('choix_invalide', { max: choix.length }));
    }
  };
  const accord = async question => /^(o|oui|y|yes)$/i.test((await demander(question)).trim());

  try {
    /* 1. Le compte Cloudflare. */
    if (!nodeAccepte(o.version ?? process.versions.node)) arreter('node', { version: o.version ?? process.versions.node });
    if (!fs.existsSync(o.wrangler)) arreter('dependances');
    fs.writeFileSync(base, JSON.stringify({ name: 'installation', compatibility_date: '2026-12-01' }));
    dire(t('etape_compte'));
    const quiSuisJe = async () => { const r = await wrangler(['whoami', '--json', '--config', base]); return r.code === 0 ? json(r.sortie) : null; };
    let moi = await quiSuisJe();
    if (!moi?.accounts?.length) {
      await demander(t('connexion_cloudflare'));
      await wrangler(['login', '--config', base], { interactif: true });
      moi = await quiSuisJe();
      if (!moi?.accounts?.length) arreter('connexion_echec');
    }
    const comptes = masquer(moi.accounts.map(c => c.name));
    const choisi = comptes.length === 1 ? 0 : await choisir(t('quel_compte'), comptes);
    const compte = { id: moi.accounts[choisi].id, nom: comptes[choisi] };
    env.CLOUDFLARE_ACCOUNT_ID = compte.id;
    dire(t('compte', { nom: compte.nom }));

    /* 2. L'app : son KV, et rien d'autre du compte. */
    dire(t('etape_app'));
    const projets = (await lu('pages project list', ['pages', 'project', 'list', '--json'], { dossier: temporaire })).map(p => p['Project Name']).filter(Boolean);
    if (!projets.length) arreter('aucun_projet');
    const projet = projets[await choisir(t('quel_projet'), projets)];
    /* Ce fichier porte aussi les variables de l'app, un mot de passe parfois :
       il est lu, puis efface, sans jamais s'afficher. */
    const telecharge = path.join(temporaire, 'wrangler.toml');
    const r = await wrangler(['pages', 'download', 'config', projet, '--force'], { dossier: temporaire });
    if (r.code !== 0 || !fs.existsSync(telecharge)) echec('pages download config', r);
    const app = lireConfigurationPages(fs.readFileSync(telecharge, 'utf8'));
    fs.rmSync(telecharge, { force: true });
    if (app.d1) arreter('app_d1', { projet });
    if (!HEXA.test(app.kv || '')) arreter('app_sans_kv', { projet });

    /* 3. Une installation deja la ? */
    dire(t('etape_controle'));
    const enPlace = fs.existsSync(local) ? lireJsonc(fs.readFileSync(local, 'utf8')) : null;
    const cles = async prefixe => (await lu('kv key list', ['kv', 'key', 'list', '--namespace-id', app.kv, '--prefix', prefixe, '--remote', '--config', base])).map(k => k.name);
    let marque = null;
    if ((await cles(MARQUEUR)).includes(MARQUEUR)) {
      marque = await lu('kv key get', ['kv', 'key', 'get', MARQUEUR, '--namespace-id', app.kv, '--text', '--remote', '--config', base]);
    }
    const worker = o.nom ?? enPlace?.name ?? marque?.worker ?? 'longward-mcp';
    if (!NOM.test(worker)) arreter('nom_invalide', { nom: worker });
    /* Le Worker de ce nom : ses deploiements, ou null s'il n'existe pas. Seule
       la reponse « n'existe pas » vaut absence : une panne n'en est pas une. */
    const lireWorker = async () => {
      const w = await wrangler(['deployments', 'list', '--name', worker, '--json', '--config', base]);
      if (w.code !== 0) return /\[code: (?:10007|10090)\]/.test(w.erreur) ? null : echec('deployments list', w);
      return json(w.sortie) ?? echec('deployments list', w);
    };
    /* Porte-t-il l'identifiant du marqueur ? Lu sur chaque version en service :
       une coupure juste apres le marqueur, ou un Worker supprime, laissent son
       nom libre pour quelqu'un d'autre. */
    const estLeNotre = async deploiements => {
      const versions = deploiements.sort((a, b) => (a.created_on < b.created_on ? -1 : 1)).at(-1)?.versions ?? [];
      for (const v of versions) {
        const vue = await lu('versions view', ['versions', 'view', v.version_id, '--name', worker, '--json', '--config', base]);
        if (!vue.resources?.bindings?.some(x => x.name === 'INSTALLATION' && x.type === 'plain_text' && x.text === marque.id)) return false;
      }
      return versions.length > 0;
    };
    /* Relu juste avant chaque ecriture sur le Worker : regler Access prend des
       minutes, et la place a pu changer de main. Rend s'il existe. */
    const garderPlace = async () => {
      const w = await lireWorker();
      if (w && !await estLeNotre(w)) arreter('worker_change', { worker });
      return !!w;
    };
    const accesDonnes = async () => { const n = []; for (const p of ACCES) n.push(...await cles(p)); return n; };
    let existe;
    const etats = (await cles('state:')).filter(estEtat);
    if (marque) {
      const ecarts = [['compte', compte.id], ['worker', worker], ['kv', app.kv]].filter(([c, v]) => marque[c] !== v).map(([c]) => t('point_' + c));
      if (!o.couper && !etats.some(c => empreinte(c) === marque.etat)) ecarts.push(t('point_etat'));
      if (ecarts.length) arreter('marqueur_different', { points: ecarts.join(', '), worker: marque.worker });
      existe = await garderPlace();
      const memeFichier = enPlace && enPlace.name === worker && enPlace.account_id === compte.id
        && enPlace.kv_namespaces?.length === 2 && enPlace.kv_namespaces.every(n => n.id === app.kv) && enPlace.vars?.INSTALLATION === marque.id;
      if (enPlace && !memeFichier) arreter('fichier_different', { fichier: FICHIER_LOCAL });
      if (!o.couper && marque.coupure) arreter('coupure_en_cours');
      if (!o.couper && !existe && (await accesDonnes()).length) arreter('acces_restants');
      if (!enPlace && !o.couper) {
        if (!o.reprendre) arreter('reprendre', { worker });
        if ((await demander(t('retaper', { worker }))).trim() !== worker) arreter('retaper_faux');
      }
      if (!o.couper) dire(t('reprise', { worker }));
    } else {
      if (o.couper) arreter('rien_a_couper');
      /* Les traces d'abord : proposer un autre nom ne servirait a rien. */
      for (const prefixe of TRACES) if ((await cles(prefixe)).length) arreter('autre_connecteur');
      existe = !!await lireWorker();
      if (existe) arreter('worker_existe', { worker });
      if (enPlace) arreter('fichier_orphelin', { fichier: FICHIER_LOCAL });
    }

    const poserMarque = async () => {
      const valeur = path.join(temporaire, 'marqueur.json');
      fs.writeFileSync(valeur, JSON.stringify(marque));
      const p = await wrangler(['kv', 'key', 'put', MARQUEUR, '--path', valeur, '--namespace-id', app.kv, '--remote', '--config', base]);
      if (p.code !== 0) echec('kv key put', p);
    };
    /* Les reglages communs viennent de wrangler.jsonc ; l'identite, d'ici. */
    const modele = lireJsonc(fs.readFileSync(path.join(o.racine, 'wrangler.jsonc'), 'utf8'));
    const ecrire = ferme => {
      const reglee = !ferme && marque.url && marque.client;
      const conf = { ...modele, name: worker, account_id: compte.id,
        kv_namespaces: ['WEALTH', 'OAUTH_KV'].map(binding => ({ binding, id: app.kv })),
        vars: { INSTALLATION: marque.id, ...(reglee ? { URL_MCP: marque.url, ACCESS_TEAM_DOMAIN: marque.equipe, ACCESS_CLIENT_ID: marque.client } : {}) } };
      fs.writeFileSync(local + '.neuf', `// ${t('entete_fichier')}\n${JSON.stringify(conf, null, 2)}\n`);
      fs.renameSync(local + '.neuf', local);
    };
    /* Rend l'adresse du Worker. wrangler peut renoncer sans erreur, quand une
       question recoit « non » : seul son compte rendu prouve l'envoi. */
    const deployer = async ferme => {
      ecrire(ferme);
      await garderPlace();
      const compteRendu = path.join(temporaire, 'deploiement.ndjson');
      fs.rmSync(compteRendu, { force: true });
      env.WRANGLER_OUTPUT_FILE_PATH = compteRendu;
      const d = await wrangler(['deploy', '--config', local], { interactif: true });
      delete env.WRANGLER_OUTPUT_FILE_PATH;
      if (d.code !== 0) arreter('deploiement_echec');
      const lignes = fs.existsSync(compteRendu) ? fs.readFileSync(compteRendu, 'utf8').split('\n').map(json).filter(Boolean) : [];
      const cible = new RegExp(`^(?:https://)?(${worker}\\.[a-z0-9-]+\\.workers\\.dev)$`);
      const envoi = lignes.findLast(l => l.type === 'deploy' && l.version_id);
      if (!envoi) arreter('deploiement_echec');
      const hote = (envoi.targets || []).map(x => cible.exec(x)?.[1]).find(Boolean);
      return hote ? `https://${hote}/mcp` : arreter('adresse_inconnue');
    };

    const secretsPoses = async () => (await lu('secret list', ['secret', 'list', '--format', 'json', '--config', local])).map(s => s.name);
    const effacerSecret = async nom => {
      await garderPlace();
      const p = await wrangler(['secret', 'delete', nom, '--config', local]);
      if (p.code !== 0) echec('secret delete', p);
    };

    /* Tout couper. Le Worker se ferme au lieu de se supprimer : `wrangler
       delete` peut emporter des espaces KV et casser un Worker qui depend de
       lui. L'adresse admise part ensuite, puis les acces. Une minute passe
       toujours avant la derniere lecture : KV met ce temps a oublier partout,
       et une coupure interrompue a pu effacer sans attendre. Le marqueur dit
       qu'une coupure est en route : rien ne se rouvre avant cette lecture. */
    if (o.couper) {
      dire(t('couper_resume', { compte: compte.nom, projet, worker }));
      if ((await demander(t('retaper', { worker }))).trim() !== worker) arreter('retaper_faux');
      marque = { ...marque, coupure: true };
      await poserMarque();
      if (existe) {
        const adresse = await deployer(true);
        const ferme = async () => { try { return (await o.aller(adresse, { redirect: 'manual' })).status === 404; } catch { return false; } };
        for (let n = 0; !await ferme(); n++) { if (n >= 11) arreter('couper_incertain'); await o.pause(5000); }
        if ((await secretsPoses()).includes('EMAIL_AUTORISE')) await effacerSecret('EMAIL_AUTORISE');
      }
      dire(t('couper_attente'));
      for (let n = 0; ; n++) {
        const restants = await accesDonnes();
        if (n && !restants.length) break;
        if (n >= 5) arreter('couper_incertain');
        if (restants.length) {
          const liste = path.join(temporaire, 'acces.json');
          fs.writeFileSync(liste, JSON.stringify(restants));
          const p = await wrangler(['kv', 'bulk', 'delete', liste, '--namespace-id', app.kv, '--remote', '--force', '--config', base]);
          if (p.code !== 0) echec('kv bulk delete', p);
        }
        await o.pause(60000);
      }
      delete marque.coupure;
      await poserMarque();
      dire(t('couper_fini', { worker }));
      return { worker, coupe: true };
    }

    /* 4. La cle d'etat, puis l'accord. Rien n'est ecrit avant lui. */
    if (!etats.length) arreter('aucun_etat', { projet });
    const vus = masquer(etats);
    const rang = marque ? etats.findIndex(c => empreinte(c) === marque.etat) : etats.length === 1 ? 0 : await choisir(t('quel_etat'), vus);
    const etat = etats[rang];
    dire(t('resume', { compte: compte.nom, projet, worker, etat: vus[rang] }));
    if (!await accord(t(marque ? 'accord_reprise' : 'accord'))) arreter('refuse');

    /* 5. Le marqueur d'abord : une coupure juste apres se reprend. */
    /* Refaire Access repart de ce socle : coupee en route, la reprise
       redemande tout au lieu de melanger anciens et nouveaux reglages. */
    if (!marque || (o.access && marque.client)) {
      marque = { v: 1, id: marque?.id ?? randomBytes(16).toString('hex'), compte: compte.id, worker, kv: app.kv, etat: empreinte(etat) };
      await poserMarque();
    }
    /* Des maintenant : une reprise depuis un autre dossier n'a pas ce fichier,
       et les commandes qui suivent le lisent. */
    ecrire(false);

    /* 6. Un premier deploiement ferme : sans URL_MCP, le Worker repond 404 a
       tout. Il ne sert qu'a connaitre son adresse. */
    let url = marque.url;
    if (!url || !existe) {
      dire(t('etape_adresse'));
      url = await deployer(true);
    }
    const poses = await secretsPoses();

    /* 7. Access. Une autre adresse de Worker demande une autre adresse de
       retour : les reglages d'avant ne valent plus. */
    let acces = marque.client && marque.url === url ? { equipe: marque.equipe, client: marque.client, secret: marque.secret } : null;
    const secrets = {};
    const lireSecret = async () => {
      const secret = (await o.demanderSecret(t('access_secret'))).trim();
      if (secret) secrets.ACCESS_CLIENT_SECRET = secret;
      acces = { ...acces, secret: !!secret };
    };
    if (!acces) {
      dire(t('etape_access'));
      dire(t('access_reglages', { retour: new URL('/callback', url).href }));
      await o.ouvrir('https://dash.cloudflare.com/');
      while (!acces) {
        const saisie = lireAdresseAccess(await demander(t('access_adresse')));
        if (!saisie) { dire(t('access_forme')); continue; }
        let doc = null;
        try {
          const rep = await o.aller(saisie.issuer + '/.well-known/openid-configuration', { redirect: 'manual' });
          doc = rep.status === 200 ? await rep.json() : null;
        } catch { /* traite comme une adresse inconnue */ }
        if (doc?.issuer === saisie.issuer) acces = { equipe: saisie.equipe, client: saisie.client }; else dire(t('access_inconnue'));
      }
      await lireSecret();
    } else if (acces.secret && !poses.includes('ACCESS_CLIENT_SECRET')) await lireSecret();

    /* 8. Les secrets manquants, puis le deploiement ouvert. */
    if (!poses.includes('EMAIL_AUTORISE')) {
      /* Une adresse neuve n'herite pas des acces donnes sous une autre. */
      if ((await accesDonnes()).length) arreter('acces_restants');
      const lireAdresse = async question => (await demander(t(question))).trim().toLowerCase();
      for (;;) {
        const adresse = await lireAdresse('adresse_mail');
        if (!ADRESSE.test(adresse)) continue;
        if (await lireAdresse('adresse_encore') === adresse) { secrets.EMAIL_AUTORISE = adresse; break; }
        dire(t('adresse_differe'));
      }
    }
    if (!poses.includes('ETAT_CLE')) secrets.ETAT_CLE = etat;
    /* Une adresse reposee rend caduques les sessions deja ouvertes. */
    if (secrets.EMAIL_AUTORISE || !poses.includes('CLE_COOKIE')) secrets.CLE_COOKIE = randomBytes(48).toString('base64url');
    /* Sur un Worker absent, wrangler en creerait un pour y poser les secrets. */
    if (!await garderPlace()) arreter('worker_disparu', { worker });
    if (Object.keys(secrets).length) {
      const p = await wrangler(['secret', 'bulk', '--config', local], { entree: JSON.stringify(secrets) });
      if (p.code !== 0) echec('secret bulk', p);
    }
    /* Un ancien secret n'a plus de sens avec un client qui s'en passe. */
    if (!acces.secret && poses.includes('ACCESS_CLIENT_SECRET')) await effacerSecret('ACCESS_CLIENT_SECRET');
    if (marque.url !== url || Object.keys(acces).some(c => marque[c] !== acces[c])) {
      marque = { ...marque, url, ...acces };
      await poserMarque();
    }
    dire(t('etape_ouverture'));
    if (await deployer(false) !== url) arreter('adresse_changee');
    dire(t('etape_verification'));
    const defaut = await controlerAvecPatience(url, acces, o);
    if (defaut) arreter('verification_echec', { quoi: t('controle_' + defaut) });
    dire(t('fini', { url }));
    return { url, worker };
  } finally {
    nettoyer();
    process.off('exit', nettoyer);
  }
}

/* `npm run verifier` : le seul controle final, sans compte ni question. */
export async function verifierInstallation(o) {
  const t = textes(o.langue);
  const local = path.join(o.racine, FICHIER_LOCAL);
  if (!fs.existsSync(local)) throw new Arret(t('rien_a_verifier'));
  const { vars = {} } = lireJsonc(fs.readFileSync(local, 'utf8'));
  if (!vars.URL_MCP || !vars.ACCESS_TEAM_DOMAIN) throw new Arret(t('rien_a_verifier'));
  const defaut = await controlerAvecPatience(vars.URL_MCP, { equipe: vars.ACCESS_TEAM_DOMAIN, client: vars.ACCESS_CLIENT_ID }, { ...o, essais: o.essais ?? 2 });
  if (defaut) throw new Arret(t('verification_echec', { quoi: t('controle_' + defaut) }));
  o.dire(t('verifie', { url: vars.URL_MCP }));
}

/* --- au terminal ----------------------------------------------------------- */

/* Une interface par question : ouverte pendant un deploiement, elle volerait
   le clavier a wrangler. `muet` n'affiche pas ce qui est tape. */
function question(texte, muet = false) {
  return new Promise((ok, ko) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    let repondu = false;
    rl.question(texte + ' ', r => { repondu = true; rl.close(); if (muet) process.stdout.write('\n'); ok(r); });
    if (muet) rl._writeToOutput = () => {};
    rl.on('close', () => { if (!repondu) ko(new Arret('')); });
  });
}

function ouvrirNavigateur(url) {
  const [programme, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url]
    : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  return new Promise(ok => {
    const p = spawn(programme, args, { stdio: 'ignore', detached: true });
    p.on('error', () => ok());
    p.on('spawn', () => { p.unref(); ok(); });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  /* Une interruption passe par la sortie normale, qui efface le dossier temporaire. */
  process.on('SIGINT', () => process.exit(130));
  const args = process.argv.slice(2);
  const valeur = nom => { const i = args.indexOf(nom); return i >= 0 ? args[i + 1] ?? '' : undefined; };
  const racine = fileURLToPath(new URL('../', import.meta.url));
  const o = {
    racine, wrangler: path.join(racine, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    langue: valeur('--langue') ?? Intl.DateTimeFormat().resolvedOptions().locale,
    reprendre: args.includes('--reprendre'), access: args.includes('--access'), couper: args.includes('--couper'), nom: valeur('--nom'),
    dire: m => console.log(m), demander: q => question(q), demanderSecret: q => question(q, true),
    ouvrir: ouvrirNavigateur, aller: fetch, pause: ms => new Promise(r => setTimeout(r, ms)),
  };
  try { await (args.includes('--verifier') ? verifierInstallation(o) : installer(o)); }
  catch (e) {
    if (!(e instanceof Arret)) throw e;
    if (e.message) console.error('\n' + e.message);
    process.exitCode = 1;
  }
}
