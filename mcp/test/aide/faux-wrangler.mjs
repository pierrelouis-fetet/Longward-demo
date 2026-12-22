/* Un faux wrangler, lance comme le vrai : memes commandes, memes sorties
   (relevees sur wrangler 4.176.0). Son monde est un fichier JSON, donne par
   FAUX_WRANGLER ; il y note chaque appel, et si une entree lui est arrivee. */
import fs from 'node:fs';

const fichier = process.env.FAUX_WRANGLER;
const monde = JSON.parse(fs.readFileSync(fichier, 'utf8'));
const args = process.argv.slice(2);
const option = nom => { const i = args.indexOf(nom); return i >= 0 ? args[i + 1] : undefined; };
const commande = args.slice(0, args[0] === 'kv' || args[0] === 'pages' ? 3 : args[0] === 'whoami' || args[0] === 'login' || args[0] === 'deploy' ? 1 : 2).join(' ');
const finir = (code = 0) => { fs.writeFileSync(fichier, JSON.stringify(monde)); process.exit(code); };
const refuser = (texte, code = 1) => { process.stderr.write(`\u001b[31mX [ERROR]\u001b[0m ${texte}\n`); finir(code); };
const rendre = x => { process.stdout.write(JSON.stringify(x, null, 2)); finir(); };
const configuration = () => JSON.parse(fs.readFileSync(option('--config'), 'utf8').replace(/^\/\/.*\n/, ''));

monde.appels.push({ commande, args, compte: process.env.CLOUDFLARE_ACCOUNT_ID ?? null });
if (monde.panne === commande || monde.panne === `${commande} ${monde.appels.filter(a => a.commande === commande).length}`) {
  refuser('A request to the Cloudflare API failed.\n\n  Service unavailable [code: 10013]');
}

/* Juste apres cette commande, un autre prend la place du Worker. */
if (monde.echange === commande) process.on('exit', () => { monde.workers['longward-mcp'] = monde.neuf; monde.echange = null; fs.writeFileSync(fichier, JSON.stringify(monde)); });

const absent = nom => refuser(`A request to the Cloudflare API (/accounts/x/workers/scripts/${nom}) failed.\n\n  This Worker does not exist on your account. [code: 10007]`);
const espace = () => (monde.kv[option('--namespace-id')] ??= {});
switch (commande) {
  case 'whoami': if (!monde.connecte) refuser('{"loggedIn":false}'); else rendre({ loggedIn: true, accounts: monde.comptes }); break;
  case 'login': monde.connecte = !monde.refuseConnexion; finir(); break;
  case 'pages project list': rendre(Object.keys(monde.projets).map(n => ({ 'Project Name': n, 'Git Provider': 'No' }))); break;
  case 'pages download config': fs.writeFileSync('wrangler.toml', monde.projets[args[3]]); finir(); break;
  case 'deployments list': { const n = option('--name'); if (!monde.workers[n]) absent(n); rendre(monde.workers[n].envois.map((_, i) => ({ created_on: `2026-01-${10 + i}T00:00:00Z`, versions: [{ version_id: `v${i}`, percentage: 100 }] })).reverse()); break; }
  case 'versions view': {
    const { vars } = monde.workers[option('--name')].envois[Number(args[2].slice(1))];
    rendre({ id: args[2], resources: { bindings: Object.entries(vars).map(([name, text]) => ({ type: 'plain_text', name, text })) } }); break;
  }
  case 'kv key list': rendre(Object.keys(espace()).filter(c => c.startsWith(option('--prefix'))).map(name => ({ name }))); break;
  case 'kv key get': process.stdout.write(espace()[args[3]]); finir(); break;
  case 'kv key put': espace()[args[3]] = fs.readFileSync(option('--path'), 'utf8'); finir(); break;
  case 'kv bulk delete': for (const c of JSON.parse(fs.readFileSync(args[3], 'utf8'))) delete espace()[c]; finir(); break;
  case 'secret list': { const w = monde.workers[configuration().name]; if (!w) absent(configuration().name); rendre(Object.keys(w.secrets).map(name => ({ name, type: 'secret_text' }))); break; }
  case 'secret delete': delete monde.workers[configuration().name].secrets[args[2]]; finir(); break;
  case 'secret bulk': Object.assign(monde.workers[configuration().name].secrets, JSON.parse(fs.readFileSync(0, 'utf8'))); finir(); break;
  case 'deploy': {
    /* Une question a recu « non » : wrangler renonce, sans erreur ni compte rendu. */
    if (monde.abandon) finir();
    const conf = configuration();
    const w = (monde.workers[conf.name] ??= { secrets: {}, envois: [] });
    w.envois.push(conf);
    const cibles = monde.sansAdresse ? [] : [`https://${conf.name}.${monde.sousDomaine ?? 'fictif'}.workers.dev`];
    fs.appendFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, JSON.stringify({ type: 'wrangler-session' }) + '\n' + JSON.stringify({ type: 'deploy', version_id: `v${w.envois.length - 1}`, targets: cibles }) + '\n');
    finir(); break;
  }
  default: refuser('commande inconnue : ' + args.join(' '), 2);
}
