partieDeTests('tests/40-serveur.tests.js');
/* ------------------------------------------------------------------
   Le serveur, joue pour de bon.

   `_worker.js` est un module : la page de tests l'importe tel quel et appelle
   son `fetch` avec un `env` factice. Chaque test importe une instance neuve
   (parametre unique dans l'adresse), pour que l'etat du module -- le frein en
   memoire -- ne passe pas d'un test a l'autre. Les fournisseurs de cours sont
   remplaces, le temps d'un test, par un `fetch` qui compte et repond vide :
   aucune requete ne sort.
   ------------------------------------------------------------------ */
let importsDuServeur = 0;
const serveurNeuf = async () =>
  (await import(`/_worker.js?test=${Date.now()}-${++importsDuServeur}`)).default;
const requeteServeur = (chemin, ip = '203.0.113.7') =>
  new Request('https://longward.test' + chemin, { headers: { 'CF-Connecting-IP': ip } });
const assetsFactices = { fetch: async () => new Response('application', { status: 200 }) };
/* La porte que cette instance declare, lue dans le Worker. Le test de la porte
   ne s'y fie pas : il deduit l'attendu de la graine (une graine fictive veut
   une vitrine ouverte, une graine videe une instance fermee) et verifie que le
   drapeau lui correspond. Les tests de la passerelle de marche l'ouvrent par
   `ALLOW_PUBLIC`, pour mesurer le frein et non le verrou, la meme mesure sur
   toute instance. */
const portePublique = () => /const DEMO_PUBLIQUE = true;/.test(lireSource('_worker.js') || '');
const PASSERELLE = { ALLOW_PUBLIC: '1' };

/* Un fournisseur qui compte ses appels et ne connait rien. */
async function avecFournisseurFactice(faire) {
  const fetch0 = globalThis.fetch;
  const appels = { n: 0 };
  globalThis.fetch = async () => { appels.n++; return new Response('{}', { status: 404 }); };
  try { await faire(appels); } finally { globalThis.fetch = fetch0; }
}

suite('L’ouverture publique se réserve au site sans comptes', () => {
  test('sans mot de passe ni comptes, la porte suit la nature de l’instance', async () => {
    const ouverte = exempleDisponible();
    eq(portePublique(), ouverte,
      'une graine fictive ouvre la vitrine, une graine vidée la ferme : le drapeau du Worker le dit');
    const w = await serveurNeuf();
    const r = await w.fetch(requeteServeur('/'), { ASSETS: assetsFactices });
    if (!ouverte) {
      /* Une instance fermee refuse visiblement, plutot que de s'ouvrir, et sa
         passerelle de marche aussi. */
      eq(r.status, 403, 'la porte fermée refuse');
      vrai((await r.text()) !== 'application', 'et l’application n’est pas servie');
      eq((await w.fetch(requeteServeur('/api/search?q=ab'), {})).status, 403,
        'une requête anonyme à la passerelle est refusée');
      return;
    }
    eq(r.status, 200, 'la démonstration est ouverte');
    eq(await r.text(), 'application', 'et c’est l’application qui répond');
  });

  test('avec des comptes branchés, un anonyme reçoit la connexion', async () => {
    const w = await serveurNeuf();
    const DB = { prepare: () => ({ bind: () => ({ first: async () => null, run: async () => ({}) }), run: async () => ({}) }) };
    const r = await w.fetch(requeteServeur('/'), {
      ASSETS: assetsFactices, SUPABASE_URL: 'https://auth.longward.test', SUPABASE_PUBLISHABLE_KEY: 'cle', DB });
    eq(r.status, 401, 'la page de connexion, pas l’application');
    vrai((await r.text()) !== 'application', 'l’application n’est pas servie');
  });

  test('le guide reçoit le lien du connecteur sans session, et jamais une adresse mal écrite', async () => {
    const w = await serveurNeuf();
    const ferme = { DASHBOARD_PASSWORD: 'mot-de-passe-de-test' };
    const lien = async URL_MCP => {
      const r = await w.fetch(requeteServeur('/api/connecteur'), { ...ferme, ...(URL_MCP === undefined ? {} : { URL_MCP }) });
      return r.status === 200 ? (await r.json()).adresse : `statut ${r.status}`;
    };
    eq(await lien('https://ia.longward.test/mcp'), 'https://ia.longward.test/mcp', 'le lien de l’instance');
    for (const faux of [undefined, '', 'ia.longward.test/mcp', 'http://ia.longward.test/mcp', 'https://ia.longward.test/',
      'https://a:b@ia.longward.test/mcp', 'https://ia.longward.test/mcp?x=1', 'https://ia.longward.test/mcp?', 'https://ia.longward.test/mcp#', 'javascript:alert(1)']) {
      eq(await lien(faux), null, `${faux} : aucun lien, le guide dit où le trouver`);
    }
    eq((await w.fetch(requeteServeur('/api/state'), ferme)).status, 403, 'le reste demande toujours une session');
  });
});

/* ------------------------------------------------------------------
   La demande de code ne dit pas qui a un compte.

   Le fournisseur repond autrement selon l'adresse ; la page, non. Une panne se
   dit, elle, avec un statut dont l'hebergeur laisse passer le corps. La requete
   est un objet simple : un navigateur interdit de poser `Origin` sur un `Request`.
   ------------------------------------------------------------------ */
suite('La demande de code ne dit pas qui a un compte', () => {
  const SITE = 'https://longward.test';
  const DB = { prepare: () => ({ bind: () => ({
    first: async () => ({ count: 1, reset_at: Math.floor(Date.now() / 1000) + 900 }), run: async () => ({}) }), run: async () => ({}) }) };
  const env = { ASSETS: assetsFactices, SUPABASE_URL: 'https://auth.longward.test', SUPABASE_PUBLISHABLE_KEY: 'cle', DB };
  async function demander(repondre, lang = 'fr', adresse = 'personne@longward.test') {
    const w = await serveurNeuf();
    const fetch0 = globalThis.fetch, warn0 = console.warn;
    const journal = [], sortis = [];
    globalThis.fetch = async (url, init) => { sortis.push({ url: String(url), corps: JSON.parse(init.body) }); return repondre(); };
    console.warn = (...mots) => journal.push(mots.join(' '));
    try {
      const formulaire = new FormData();
      formulaire.set('email', adresse);
      const r = await w.fetch({ method: 'POST', url: `${SITE}/api/auth/request-code?lang=${lang}`,
        headers: new Headers({ Origin: SITE, 'CF-Connecting-IP': '203.0.113.7' }), formData: async () => formulaire }, env);
      return { statut: r.status, page: await r.text(), journal: journal.join('\n'), sortis };
    } finally { globalThis.fetch = fetch0; console.warn = warn0; }
  }
  const reponse = (statut, corps = {}) => () => new Response(JSON.stringify(corps), { status: statut });

  test('adresse connue, inconnue ou trop pressée : la même page, mot pour mot', async () => {
    for (const lang of ['fr', 'en']) {
      const parti = await demander(reponse(200), lang);
      eq(parti.statut, 200, 'le code est parti');
      eq(parti.sortis.length, 1, 'une seule demande au fournisseur');
      vrai(/name="code"/.test(parti.page) && parti.page.includes('personne@longward.test'), 'la page demande le code et rappelle l’adresse');
      vrai((lang === 'fr' ? /n’arrive que si/ : /only arrives if/).test(parti.page), 'et ne promet pas un envoi certain');
      eq(parti.journal, '', 'rien au journal quand tout va bien');
      for (const [cas, statut, code] of [['sans compte, inscriptions fermées', 422, 'signup_disabled'],
        ['compte connu, trop de demandes', 429, 'over_email_send_rate_limit'], ['adresse refusée', 400, 'email_address_invalid'],
        ['compte connu, courrier en panne', 500, 'unexpected_failure'], ['compte connu, courrier trop lent', 504, 'request_timeout']]) {
        const refus = await demander(reponse(statut, { error_code: code }), lang);
        eq(refus.statut, parti.statut, `${cas} : le même statut`);
        eq(refus.page, parti.page, `${cas} : la même page`);
        vrai(refus.journal.includes(String(statut)) && !refus.journal.includes('personne@'), `${cas} : le journal a le statut, pas l’adresse`);
      }
    }
  });

  test('une panne se dit, avec un statut que l’hébergeur ne remplace pas', async () => {
    for (const [cas, repondre] of [['fournisseur en panne', reponse(500)], ['passerelle en panne', reponse(502)],
      ['clef refusée', reponse(401)], ['injoignable', () => { throw new TypeError('reseau'); }]]) {
      const r = await demander(repondre);
      eq(r.statut, 503, `${cas} : 503, jamais 502`);
      vrai(/class="err"/.test(r.page) && /name="email" type="email"/.test(r.page), `${cas} : une phrase, et le formulaire pour réessayer`);
    }
  });

  test('après l’envoi, changer de langue ou d’adresse ramène à la connexion', async () => {
    const { page } = await demander(reponse(200));
    const liens = [...page.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]);
    eq(liens.length, 3, 'une autre adresse, et les deux langues');
    const w = await serveurNeuf();
    for (const lien of liens) {
      const r = await w.fetch(new Request(new URL(lien, `${SITE}/api/auth/request-code?lang=fr`)), env);
      const recu = await r.text();
      vrai(/name="email" type="email"/.test(recu), `${lien} : la page de connexion, pas une erreur brute`);
      vrai(recu.includes(`lang="${new URL(lien, SITE).searchParams.get('lang')}"`), `${lien} : dans la langue demandée`);
    }
  });
});

suite('La passerelle de marché a un frein', () => {
  test('le coût se compte en appels sortants au pire, partagé par les trois routes', async () => {
    await avecFournisseurFactice(async appels => {
      const w = await serveurNeuf();
      const quarante = Array.from({ length: 40 }, (_, i) => `S${i}`).join(',');
      /* 6 lots de 40 cotations (6 x 120 = 720), 10 ISIN (130), 50 recherches
         (50) : 900, tout passe. */
      for (let i = 0; i < 6; i++) {
        const r = await w.fetch(requeteServeur('/api/quotes?symbols=' + quarante), PASSERELLE);
        if (r.status === 429) { vrai(false, `le lot ${i + 1} est refusé trop tôt`); return; }
      }
      for (let i = 0; i < 10; i++) {
        const r = await w.fetch(requeteServeur('/api/isin?code=FR000000000' + i), PASSERELLE);
        if (r.status === 429) { vrai(false, `l’ISIN ${i + 1} est refusé trop tôt`); return; }
      }
      for (let i = 0; i < 50; i++) {
        const r = await w.fetch(requeteServeur('/api/search?q=ab' + i), PASSERELLE);
        if (r.status === 429) { vrai(false, `la recherche ${i + 1} est refusée trop tôt`); return; }
      }
      const avant = appels.n;
      vrai(avant > 0, 'les fournisseurs ont bien été appelés jusque-là');
      for (const chemin of ['/api/search?q=cd', '/api/isin?code=FR0000000099', '/api/quotes?symbols=A']) {
        const r = await w.fetch(requeteServeur(chemin), PASSERELLE);
        eq(r.status, 429, `${chemin.split('?')[0]} : le plafond partagé est atteint`);
        const attente = +r.headers.get('Retry-After');
        vrai(attente >= 1 && attente <= 60, `Retry-After dit quand revenir : ${attente}`);
      }
      eq(appels.n, avant, 'et rien ne sort une fois le plafond atteint');
      const autre = await w.fetch(requeteServeur('/api/search?q=ef', '198.51.100.9'), PASSERELLE);
      vrai(autre.status !== 429, `une autre adresse passe le frein (${autre.status} : le fournisseur factice ne connaît rien)`);
    });
  });

  test('la table se fait de la place sans libérer un client freiné, ni un quota épuisé', async () => {
    const w = await serveurNeuf();
    /* `q` d'une lettre : la recherche rend une liste vide sans rien appeler. */
    for (let i = 0; i < 901; i++) await w.fetch(requeteServeur('/api/search?q=a', '192.0.2.1'), PASSERELLE);
    eq((await w.fetch(requeteServeur('/api/search?q=a', '192.0.2.1'), PASSERELLE)).status, 429, 'ce client est freiné');
    /* Celui-ci a consomme exactement son quota : son prochain appel est le refus. */
    for (let i = 0; i < 900; i++) await w.fetch(requeteServeur('/api/search?q=a', '192.0.2.2'), PASSERELLE);
    for (let i = 0; i < 5200; i++) await w.fetch(requeteServeur('/api/search?q=a', `10.${i >> 16 & 255}.${i >> 8 & 255}.${i & 255}`), PASSERELLE);
    eq((await w.fetch(requeteServeur('/api/search?q=a', '192.0.2.1'), PASSERELLE)).status, 429,
      'cinq mille deux cents adresses plus tard, le freiné l’est toujours');
    eq((await w.fetch(requeteServeur('/api/search?q=a', '192.0.2.2'), PASSERELLE)).status, 429,
      'et le quota épuisé n’est pas remis à zéro');
  });

  test('une résolution d’ISIN ne fait jamais plus d’appels que son coût', async () => {
    const fetch0 = globalThis.fetch;
    try {
      for (const cas of ['noms', 'figi']) {
        let n = 0;
        globalThis.fetch = async url => {
          n++;
          const u = String(url);
          if (u.includes('openfigi')) {
            return new Response(JSON.stringify([{ data: ['A', 'B', 'C', 'D', 'E', 'F'].map(t =>
              ({ ticker: t, exchCode: 'FP', name: 'societe ' + t, securityType: 'Common Stock' })) }]), { status: 200 });
          }
          if (u.includes('/finance/search')) {
            const quotes = cas === 'noms' && /q=ZZ0000000008/.test(u)
              ? Array.from({ length: 6 }, (_, i) => ({ symbol: 'N' + i, longname: 'Nom ' + i }))
              : [];
            return new Response(JSON.stringify({ quotes }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        };
        const w = await serveurNeuf();
        const r = await w.fetch(requeteServeur('/api/isin?code=ZZ0000000008'), PASSERELLE);
        vrai(r.status !== 429, `${cas} : la résolution passe le frein`);
        vrai(n >= 2 && n <= 13, `${cas} : ${n} appels sortants, treize au plus`);
      }
    } finally { globalThis.fetch = fetch0; }
  });

  test('avec D1, le compteur de la base décide, pèse le lot et dit quand revenir', async () => {
    await avecFournisseurFactice(async appels => {
      const w = await serveurNeuf();
      const vus = [];
      const maintenant = Math.floor(Date.now() / 1000);
      const DB = { prepare: sql => ({
        run: async () => { vus.push({ sql, purge: true }); return {}; },
        bind: (...args) => ({ first: async () => { vus.push({ sql, args }); return { count: 901, reset_at: maintenant + 42 }; } }),
      }) };
      const r = await w.fetch(requeteServeur('/api/quotes?symbols=A,B,C'), { ...PASSERELLE, DB });
      eq(r.status, 429, 'au-delà du plafond, refusé');
      const attente = +r.headers.get('Retry-After');
      vrai(attente >= 40 && attente <= 43, `Retry-After suit la remise à zéro de la base : ${attente}`);
      const appel = vus.find(v => v.args && String(v.args[0]).startsWith('marche:ip:'));
      vrai(!!appel, 'le seau est celui de la passerelle, par adresse');
      eq(appel && appel.args[2], 9, 'le lot pèse ses trois cotations, trois appels chacune');
      vrai(vus.some(v => v.purge && /bucket LIKE 'marche:%'/.test(v.sql)), 'et les seaux échus se purgent');
      eq(appels.n, 0, 'rien n’est sorti');
    });
  });
});

/* ------------------------------------------------------------------
   Le protocole de l'etat, joue sur le serveur.

   La source du worker est evaluee : `export default {` y devient une
   constante, et la fonction rend les fonctions internes. Rien n'est ajoute au
   module servi. Le faux D1 reconnait les instructions de `SQL_ETAT` par leur
   texte meme, et les applique d'un seul tenant, comme la vraie base ; leur
   semantique SQL est prouvee a part, contre SQLite (controle_sql.py).
   ------------------------------------------------------------------ */
const InternesServeur = (() => {
  let cache = null;
  return () => cache || (cache = new Function(
    lireSource('_worker.js').replace(/export default \{/, 'const __defaut = {')
    + `\nreturn { handleState, servirEtatD1, lireEtatKV, SQL_ETAT, MAX_OCTETS_D1,
        serieHistorique, HISTORIQUE,
        handleStateD1: typeof handleStateD1 === 'function' ? handleStateD1 : null };`)());
})();

function kvEtat(initial = {}) {
  const m = new Map(Object.entries(initial).map(([k, v]) => [k, { value: v, metadata: null }]));
  return { m,
    get: async k => (m.has(k) ? m.get(k).value : null),
    getWithMetadata: async k => (m.has(k) ? { ...m.get(k) } : { value: null, metadata: null }),
    put: async (k, value, o = {}) => { m.set(k, { value, metadata: o.metadata || null }); },
    delete: async k => { m.delete(k); } };
}

function d1Etat(SQL) {
  const lignes = new Map(), sauvegardes = [], bascule = new Map();
  let maintenant = 1000;
  const changes = n => ({ meta: { changes: n } });
  const schemaDe = b => { try { return Number(JSON.parse(b)?.schemaVersion ?? 0) || 0; } catch { return 0; } };
  const exec = (sql, a) => {
    if (/^\s*CREATE TABLE/.test(sql)) return changes(0);
    const l = lignes.get(a[0]);
    switch (sql) {
      case SQL.lire: return l ? { body: l.body, revision: l.revision } : null;
      case SQL.ecrireSurBase: {
        const x = lignes.get(a[2]);
        if (!x || x.revision !== a[3] || x.body === '') return changes(0);
        lignes.set(a[2], { body: a[0], revision: a[1] }); return changes(1);
      }
      case SQL.ecrireSansBase:
        if (l && l.body !== '') return changes(0);
        lignes.set(a[0], { body: a[1], revision: a[2] }); return changes(1);
      case SQL.imposer: lignes.set(a[0], { body: a[1], revision: a[2] }); return changes(1);
      case SQL.sauverSurBase:
        if (l && l.revision === a[1] && l.body !== '' && schemaDe(l.body) !== a[2]) { sauvegardes.push({ owner: a[0], body: l.body }); return changes(1); }
        return changes(0);
      case SQL.sauverAvantImposer:
        if (l && l.body !== '' && schemaDe(l.body) !== a[1]) { sauvegardes.push({ owner: a[0], body: l.body }); return changes(1); }
        return changes(0);
      case SQL.effacer: lignes.set(a[0], { body: '', revision: '' }); return changes(1);
      case SQL.importer:
        if (l) return changes(0);
        lignes.set(a[0], { body: a[1], revision: a[2] }); return changes(1);
      case SQL.purgerSauvegardes: return changes(0);
      case SQL.basculeVue: if (!bascule.has(a[0])) bascule.set(a[0], maintenant); return changes(1);
      case SQL.basculeLire: return bascule.has(a[0]) ? { depuis: maintenant - bascule.get(a[0]) } : null;
    }
    throw new Error('instruction inconnue du faux D1 : ' + sql.slice(0, 60));
  };
  const lier = (sql, args) => ({ sql, args, first: async () => exec(sql, args), run: async () => exec(sql, args) });
  return { lignes, sauvegardes, avancer: s => { maintenant += s; },
    prepare: sql => ({ ...lier(sql, []), bind: (...a) => lier(sql, a) }),
    batch: async stmts => stmts.map(st => exec(st.sql, st.args)) };
}

const corpsEtat = (at, extra = {}) => JSON.stringify({ positions: [], monthly: [], schemaVersion: 2, meta: { savedAt: at }, ...extra });
const requeteEtat = (methode, params = '', corps) =>
  new Request('https://longward.test/api/state' + params, corps === undefined ? { method: methode } : { method: methode, body: corps });
const P1 = '2026-10-01T10:00:00.000Z', P2 = '2026-10-01T11:00:00.000Z', P3 = '2026-10-01T12:00:00.000Z';
const CLE_ETAT = 'state:default';

/* L'historique des cours : une route a table fermee, derriere le meme verrou
   et le meme frein que les cotations. Le fournisseur est simule. */
suite('L’historique des cours se sert à table fermée', () => {
  /* Une reponse de serie, a la forme du fournisseur, datee de maintenant. */
  const serie = (debuts, clotures, meta = {}) => JSON.stringify({ chart: { result: [{
    meta: { currency: 'EUR', regularMarketTime: Math.floor(Date.now() / 1000), ...meta },
    timestamp: debuts, indicators: { quote: [{ close: clotures }] } }] } });
  async function avecSeries(repondre, faire) {
    const fetch0 = globalThis.fetch;
    const vues = [];
    globalThis.fetch = async url => {
      vues.push(String(url));
      const corps = repondre(String(url));
      return corps == null ? new Response('{}', { status: 404 }) : new Response(corps, { status: 200 });
    };
    try { await faire(vues); } finally { globalThis.fetch = fetch0; }
  }

  test('une période inconnue ou une liste vide se refusent sans rien demander', async () => {
    await avecFournisseurFactice(async appels => {
      const w = await serveurNeuf();
      for (const chemin of ['/api/history?symbols=A', '/api/history?periode=5y&symbols=A',
                            '/api/history?periode=1d&symbols=A', '/api/history?periode=__proto__&symbols=A',
                            '/api/history?periode=1m', '/api/history?periode=1m&symbols=,%20,']) {
        eq((await w.fetch(requeteServeur(chemin), PASSERELLE)).status, 400, `${chemin} : refusé`);
      }
      eq(appels.n, 0, 'et aucun appel ne sort : ni l’intervalle ni la plage ne se lisent dans l’adresse');
    });
  });

  test('la porte fermée ferme aussi l’historique', async () => {
    /* Un mot de passe referme l'instance, ouverte ou non par ailleurs. */
    await avecFournisseurFactice(async appels => {
      const w = await serveurNeuf();
      const ferme = { DASHBOARD_PASSWORD: 'mot-de-passe-de-test' };
      eq((await w.fetch(requeteServeur('/api/history?periode=1m&symbols=A'), ferme)).status, 403,
        'une requête anonyme à l’historique est refusée');
      eq(appels.n, 0, 'et rien ne sort vers le fournisseur');
    });
  });

  test('chaque période a son pas et sa plage, et une barre ne compte que close', async () => {
    const maintenant = Math.floor(Date.now() / 1000);
    const t = maintenant - 7200;
    await avecSeries(url => {
      if (url.includes('/PENCE.L')) return serie([t, t + 300], [12345, 12400], { currency: 'GBp' });
      if (url.includes('/VIDE')) return serie([t, t + 300], [null, null]);
      if (url.includes('/INCONNU')) return null;
      /* En desordre, avec un trou, une valeur nulle, un texte, et la barre en cours. */
      return serie([t + 600, t, t + 300, t + 900, t + 1200, maintenant - 10], [12, 10, null, 0, 'x', 99]);
    }, async vues => {
      const w = await serveurNeuf();
      const r = await w.fetch(requeteServeur('/api/history?periode=1j&symbols=AAA,PENCE.L,VIDE,INCONNU'), PASSERELLE);
      eq(r.status, 200, 'le lot répond');
      const d = await r.json();
      eq(d.periode, '1j', 'la période est rappelée');
      eq(d.series.map(s => s.symbol).join(','), 'AAA,PENCE.L,VIDE,INCONNU', 'les séries reviennent dans l’ordre demandé');
      vrai(vues.every(u => u.includes('interval=5m&range=5d')), 'un jour : des barres de cinq minutes sur cinq jours');
      eq(JSON.stringify(d.series[0].points), JSON.stringify([[t + 300, 10], [t + 900, 12]]),
        'chaque clôture reste appariée à son horodatage, triée, datée à la fin de sa barre ; trous, zéros et barre en cours écartés');
      eq(d.series[0].currency, 'EUR', 'avec sa devise');
      eq(d.series[1].currency, 'GBP', 'des pence deviennent des livres');
      eq(JSON.stringify(d.series[1].points), JSON.stringify([[t + 300, 123.45], [t + 600, 124]]), 'au centième');
      vrai(d.series[2].error && !d.series[2].points, 'une série sans barre close est une erreur, pas une série vide');
      vrai(d.series[3].error && !d.series[3].points, 'un symbole inconnu aussi, sans faire tomber le lot');

      vues.length = 0;
      await w.fetch(requeteServeur('/api/history?periode=1s&symbols=AAA'), PASSERELLE);
      vrai(vues[0].includes('interval=1h&range=1mo'), 'une semaine : des barres d’une heure sur un mois');
      vues.length = 0;
      await w.fetch(requeteServeur('/api/history?periode=1m&symbols=AAA'), PASSERELLE);
      vrai(vues[0].includes('interval=1d&range=3mo'), 'un mois : des clôtures de séance sur trois mois');
    });
  });

  test('une barre ouverte quand le fournisseur a répondu ne devient jamais close', () => {
    const { serieHistorique, HISTORIQUE } = InternesServeur();
    const t = 1800000000;
    /* Deux barres de cinq minutes, et un dernier echange a la septieme minute :
       la seconde barre est en cours, et 11 est un cours provisoire. */
    const reponse = meta => JSON.parse(serie([t, t + 300], [10, 11], meta));
    const fraiche = serieHistorique('AAA', reponse({ regularMarketTime: t + 420 }), HISTORIQUE['1j'], t + 430);
    eq(JSON.stringify(fraiche.points), JSON.stringify([[t + 300, 10]]), 'à l’arrivée, seule la barre close est rendue');
    const gardee = serieHistorique('AAA', reponse({ regularMarketTime: t + 420 }), HISTORIQUE['1j'], t + 430 + 3600);
    eq(JSON.stringify(gardee.points), JSON.stringify(fraiche.points),
      'une heure plus tard, la même réponse sortie d’un cache rend les mêmes barres');
    const neuve = serieHistorique('AAA', reponse({ regularMarketTime: t + 600 }), HISTORIQUE['1j'], t + 610);
    eq(neuve.points.length, 2, 'la barre se clôt avec une réponse neuve, qui porte son cours définitif');
    const enRetard = serieHistorique('AAA', reponse({ regularMarketTime: t + 600 }), HISTORIQUE['1j'], t + 500);
    eq(enRetard.points.length, 1, 'et l’heure de la requête borne toujours, quand elle est la plus courte');
    let refus = '';
    try { serieHistorique('AAA', reponse({ regularMarketTime: undefined }), HISTORIQUE['1j'], t + 3600); }
    catch (e) { refus = e.message; }
    eq(refus, 'heure de cotation absente', 'une réponse sans heure ne rend aucune barre');
  });

  test('une série longue garde ses deux mille points les plus récents', async () => {
    const maintenant = Math.floor(Date.now() / 1000);
    const premier = maintenant - 2100 * 300;
    const debuts = Array.from({ length: 2005 }, (_, i) => premier + i * 300);
    await avecSeries(() => serie(debuts, debuts.map((_, i) => i + 1)), async () => {
      const w = await serveurNeuf();
      const d = await (await w.fetch(requeteServeur('/api/history?periode=1j&symbols=LONG'), PASSERELLE)).json();
      eq(d.series[0].points.length, 2000, 'le plafond tient');
      eq(d.series[0].points[0][1], 6, 'les cinq plus anciens sont écartés');
      eq(JSON.stringify(d.series[0].points.at(-1)), JSON.stringify([debuts[2004] + 300, 2005]), 'le plus récent est gardé');
    });
  });

  test('une clôture de séance est datée à la fin de la séance', async () => {
    const maintenant = Math.floor(Date.now() / 1000);
    const ouverture = maintenant - 3 * 86400;
    await avecSeries(url => url.includes('/SEANCE')
      ? serie([ouverture, maintenant - 3600], [50, 51],
              { currentTradingPeriod: { regular: { start: 1000, end: 1000 + 30600 } } })
      : serie([ouverture], [50]), async () => {
      const w = await serveurNeuf();
      const d = await (await w.fetch(requeteServeur('/api/history?periode=1m&symbols=SEANCE,SANS'), PASSERELLE)).json();
      eq(JSON.stringify(d.series[0].points), JSON.stringify([[ouverture + 30600, 50]]),
        'la durée de la séance que la place déclare, et la séance en cours n’est pas rendue');
      eq(JSON.stringify(d.series[1].points), JSON.stringify([[ouverture + 86400, 50]]),
        'sans séance déclarée, un jour entier');
    });
  });

  test('un historique pèse un appel par symbole dans le frein commun', async () => {
    await avecFournisseurFactice(async appels => {
      const w = await serveurNeuf();
      const quarante = Array.from({ length: 40 }, (_, i) => `S${i}`).join(',');
      /* 22 lots de 40 historiques : 880 sur 900. */
      for (let i = 0; i < 22; i++) {
        const r = await w.fetch(requeteServeur('/api/history?periode=1m&symbols=' + quarante), PASSERELLE);
        if (r.status === 429) { vrai(false, `le lot ${i + 1} est refusé trop tôt`); return; }
      }
      eq(appels.n, 880, 'un appel sortant par symbole, pas davantage');
      eq((await w.fetch(requeteServeur('/api/quotes?symbols=' + quarante), PASSERELLE)).status, 429,
        'un lot de cotations ne passe plus : le plafond est partagé');
      eq((await w.fetch(requeteServeur('/api/history?periode=1m&symbols=' + quarante), PASSERELLE)).status, 429,
        'ni un lot d’historiques de plus');
      eq(appels.n, 880, 'et rien ne sort une fois le plafond atteint');
    });
  });

  test('les deux passerelles servent la même table', () => {
    const js = lireSource('_worker.js') || '';
    const py = lireSource('serve.py');
    vrai(py, 'serve.py doit être lisible pour ce contrôle');
    const table = { '1j': ['5m', '5d', '300', '60'], '1s': ['1h', '1mo', '3600', '900'], '1m': ['1d', '3mo', null, '3600'] };
    for (const [periode, [intervalle, plage, pas, cache]] of Object.entries(table)) {
      vrai(js.includes(`'${periode}': { intervalle: '${intervalle}', plage: '${plage}', pas: ${pas}, cache: ${cache} }`),
        `${periode} : le Worker`);
      vrai(py.includes(`"${periode}": {"intervalle": "${intervalle}", "plage": "${plage}", "pas": ${pas === null ? 'None' : pas}, "cache": ${cache}}`),
        `${periode} : le serveur local`);
    }
    const fn = py.slice(py.indexOf('def serie_historique'), py.indexOf('def historique('));
    vrai(fn.length > 500, 'serie_historique() doit être trouvable');
    for (const [regle, motif] of [
      ['la barre en cours est écartée', /if debut \+ pas > limite:\s+continue/],
      ['la réponse porte sa propre heure', /marche = meta\.get\("regularMarketTime"\)\s+if not _est_nombre\(marche\):\s+raise ValueError\("heure de cotation absente"\)\s+limite = min\(maintenant, marche\)/],
      ['la clôture reste appariée à son horodatage', /for debut, cloture in zip\(debuts, clotures\)/],
      ['les pence deviennent des livres', /cloture \/ 100 if pence else cloture/],
      ['une série sans barre close est une erreur', /raise ValueError\("aucune barre close"\)/],
      ['les plus récentes sont gardées', /points\[-HISTORIQUE_POINTS_MAX:\]/]]) {
      vrai(motif.test(fn), `le serveur local suit la règle : ${regle}`);
    }
    vrai(/const limite = Math\.min\(maintenant, marche\);[\s\S]{0,600}if \(debut \+ pas > limite\) continue;/.test(js),
      'le Worker borne par la même heure');
    /* Le serveur local garde la serie deja filtree : une barre ecartee n'y
       revient qu'avec une reponse neuve, par construction. */
    vrai(/data = serie_historique\([\s\S]{0,500}_historique_cache\[cle\] = \(time\.time\(\), data\)/.test(py),
      'et le serveur local met en cache la série normalisée');
    vrai(/if periode not in HISTORIQUE:\s+return self\._send_json\(\{"error": "période inconnue"\}, 400\)/.test(py),
      'et refuse une période hors table');
  });
});


suite('Le protocole de l’état sur le serveur : KV', () => {
  test('un état d’avant le protocole a sa date pour révision ; chaque écriture tire un jeton', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = kvEtat({ [CLE_ETAT]: corpsEtat(P1) });
    const g = await handleState(requeteEtat('GET'), { WEALTH }, null, true);
    eq(g.headers.get('X-Longward-Revision'), P1, 'la lecture rend la date comme révision');
    const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + P1, corpsEtat(P2)), { WEALTH }, null, true);
    eq(p.status, 200, 'l’écriture sur cette base passe');
    const jeton = (await p.json()).revision;
    vrai(/^r1-/.test(jeton), `et rend un jeton : ${jeton}`);
    eq(WEALTH.m.get(CLE_ETAT).metadata.revision, jeton, 'gardé dans les métadonnées');
    eq((await handleState(requeteEtat('GET'), { WEALTH }, null, true)).headers.get('X-Longward-Revision'), jeton,
      'et rendu par la lecture suivante');
    const vieux = await handleState(requeteEtat('PUT', '?proto=2&base=' + P1, corpsEtat(P3)), { WEALTH }, null, true);
    eq(vieux.status, 409, 'l’ancienne base est refusée');
    eq((await vieux.json()).remoteRevision, jeton, 'avec la révision en place');
  });

  test('sans proto=2, aucune écriture : ni sur base, ni sans base, ni forcée, ni effacement', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = kvEtat({ [CLE_ETAT]: corpsEtat(P1) });
    for (const params of ['?base=' + P1, '', '?force=1']) {
      const r = await handleState(requeteEtat('PUT', params, corpsEtat(P2)), { WEALTH }, null, true);
      eq(r.status, 426, `« ${params || 'sans base'} » : recharge nécessaire`);
    }
    eq((await handleState(requeteEtat('DELETE'), { WEALTH }, null, true)).status, 426, 'effacer aussi');
    eq(JSON.parse(WEALTH.m.get(CLE_ETAT).value).meta.savedAt, P1, 'rien n’a bougé');
  });

  test('une valeur d’avant, sans date, a une révision stable : lecture, puis écriture', async () => {
    const { handleState } = InternesServeur();
    const sansDate = JSON.stringify({ positions: [], monthly: [], meta: {} });
    const WEALTH = kvEtat({ [CLE_ETAT]: sansDate });
    const r1 = (await handleState(requeteEtat('GET'), { WEALTH }, null, true)).headers.get('X-Longward-Revision');
    const r2 = (await handleState(requeteEtat('GET'), { WEALTH }, null, true)).headers.get('X-Longward-Revision');
    vrai(!!r1 && r1 === r2, `une révision non vide et stable : ${r1}`);
    const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + encodeURIComponent(r1), corpsEtat(P1)), { WEALTH }, null, true);
    eq(p.status, 200, 'l’écriture sur cette base passe');
  });

  test('un corps qui revient à une valeur passée ne rend pas sa révision', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = kvEtat();
    const ecrire = async (corps, base) => handleState(requeteEtat('PUT', '?proto=2' + (base ? '&base=' + base : ''), corps), { WEALTH }, null, true);
    const rA = (await (await ecrire(corpsEtat(P1))).json()).revision;
    const rB = (await (await ecrire(corpsEtat(P2), rA)).json()).revision;
    const rA2 = (await (await ecrire(corpsEtat(P1), rB)).json()).revision;
    vrai(rA2 !== rA, 'A, B, puis A : un jeton neuf');
    eq((await ecrire(corpsEtat(P3), rA)).status, 409, 'un appareil resté sur le premier A ne peut pas écrire');
  });
});

suite('Le relais du connecteur dans KV', () => {
  /* Le connecteur MCP ecrit loin d'ici : le lieu du worker de l'app peut lire
     encore l'ancienne version. Il laisse la version suivante sous `vue:` et
     `suite:` (voir lireEtatKV). Ici, l'etat reste a P1 comme un cache perime,
     et les cles du relais disent ce qui est en ligne. */
  const R1 = 'r1-11111111-1111-4111-8111-111111111111';
  const avecRelais = ({ vue = true } = {}) => {
    const WEALTH = kvEtat({ [CLE_ETAT]: corpsEtat(P1) });
    const suivant = { value: corpsEtat(P2, { note: 'connecteur' }), metadata: { revision: R1 } };
    WEALTH.m.set(CLE_ETAT + ':suite:' + P1, suivant);
    WEALTH.m.set(CLE_ETAT + ':rev:' + R1, { value: suivant.value, metadata: { revision: R1, base: P1 } });
    if (vue) WEALTH.m.set(CLE_ETAT + ':vue:' + P1, suivant);
    return WEALTH;
  };

  test('vue muette : qui a déjà la version du connecteur la retrouve, en lecture comme en écriture', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = avecRelais({ vue: false });
    const nue = await handleState(requeteEtat('GET'), { WEALTH }, null, true);
    eq(nue.headers.get('X-Longward-Revision'), P1, 'sans rien dire, le lieu rend ce qu’il voit');
    const g = await handleState(requeteEtat('GET', '?connu=' + R1), { WEALTH }, null, true);
    eq(g.headers.get('X-Longward-Revision'), R1, 'qui dit avoir la version du connecteur la retrouve');
    eq(JSON.parse(await g.text()).note, 'connecteur', 'corps compris');
    const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + R1, corpsEtat(P3)), { WEALTH }, null, true);
    eq(p.status, 200, 'et peut écrire dessus : il n’est pas en retard, c’est le lieu');
    eq(JSON.parse(WEALTH.m.get(CLE_ETAT).value).meta.savedAt, P3, 'écrit');
    const W2 = avecRelais({ vue: false });
    const inconnu = await handleState(requeteEtat('PUT', '?proto=2&base=r1-inconnu', corpsEtat(P3)), { WEALTH: W2 }, null, true);
    eq(inconnu.status, 409, 'une base inconnue reste refusée');
  });

  test('la lecture suit la vue et rend la version du connecteur', async () => {
    const { handleState } = InternesServeur();
    const g = await handleState(requeteEtat('GET'), { WEALTH: avecRelais() }, null, true);
    eq(g.headers.get('X-Longward-Revision'), R1, 'la révision du connecteur');
    eq(JSON.parse(await g.text()).note, 'connecteur', 'et son corps');
  });

  test('une écriture sur la base remplacée est refusée, et la suite jointe, même vue muette', async () => {
    const { handleState } = InternesServeur();
    for (const vue of [true, false]) {
      const WEALTH = avecRelais({ vue });
      const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + P1, corpsEtat(P3)), { WEALTH }, null, true);
      eq(p.status, 409, `vue ${vue ? 'visible' : 'muette'} : refus`);
      const d = await p.json();
      eq(d.remoteRevision, R1, 'avec la révision du connecteur');
      eq(d.suite && d.suite.revision, R1, 'et sa version jointe');
      eq(JSON.parse(d.suite.texte).note, 'connecteur', 'corps compris');
      eq(JSON.parse(WEALTH.m.get(CLE_ETAT).value).meta.savedAt, P1, 'rien n’est écrit');
    }
  });

  test('sur la version du connecteur, l’écriture passe ; imposer passe outre', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = avecRelais();
    const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + R1, corpsEtat(P3)), { WEALTH }, null, true);
    eq(p.status, 200, 'la base déclarée est la version en ligne');
    eq(JSON.parse(WEALTH.m.get(CLE_ETAT).value).meta.savedAt, P3, 'écrite');
    const W2 = avecRelais({ vue: false });
    const f = await handleState(requeteEtat('PUT', '?proto=2&force=1', corpsEtat(P3)), { WEALTH: W2 }, null, true);
    eq(f.status, 200, 'imposer ignore le relais, comme toute base');
  });

  test('un refus ordinaire ne joint rien', async () => {
    const { handleState } = InternesServeur();
    const WEALTH = kvEtat({ [CLE_ETAT]: corpsEtat(P2) });
    const p = await handleState(requeteEtat('PUT', '?proto=2&base=' + P1, corpsEtat(P3)), { WEALTH }, null, true);
    eq(p.status, 409, 'une base ancienne');
    eq((await p.json()).suite, undefined, 'sans pièce jointe');
  });
});

suite('Le protocole de l’état sur le serveur : D1', () => {
  test('deux écritures sur la même base : une seule passe', async () => {
    const { servirEtatD1, SQL_ETAT } = InternesServeur();
    const DB = d1Etat(SQL_ETAT);
    const env = { DB };
    const r0 = await servirEtatD1(requeteEtat('PUT', '?proto=2', corpsEtat(P1)), env, 'o1');
    eq(r0.status, 200, 'rien en ligne : la première écriture passe sans base');
    const base = (await r0.json()).revision;
    const [a, b] = await Promise.all([
      servirEtatD1(requeteEtat('PUT', '?proto=2&base=' + base, corpsEtat(P2, { note: 'a' })), env, 'o1'),
      servirEtatD1(requeteEtat('PUT', '?proto=2&base=' + base, corpsEtat(P2, { note: 'b' })), env, 'o1'),
    ]);
    eq([a.status, b.status].sort().join(','), '200,409', 'même date, corps différents : l’une passe, l’autre non');
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2', corpsEtat(P3)), env, 'o1')).status, 409,
      'sans base sur un état existant : refus');
  });

  test('la sauvegarde de migration n’existe que pour une écriture acceptée', async () => {
    const { servirEtatD1, SQL_ETAT } = InternesServeur();
    const DB = d1Etat(SQL_ETAT);
    const env = { DB };
    const base = (await (await servirEtatD1(requeteEtat('PUT', '?proto=2', corpsEtat(P1)), env, 'o1')).json()).revision;
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2&base=perimee', corpsEtat(P2, { schemaVersion: 3 })), env, 'o1')).status, 409, 'base périmée');
    eq(DB.sauvegardes.length, 0, 'aucune sauvegarde pour un refus');
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2&base=' + base, corpsEtat(P2, { schemaVersion: 3 })), env, 'o1')).status, 200, 'migration acceptée');
    eq(DB.sauvegardes.length, 1, 'une sauvegarde');
    eq(JSON.parse(DB.sauvegardes[0].body).schemaVersion, 2, 'de l’état remplacé');
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2&force=1', corpsEtat(P3, { schemaVersion: 4 })), env, 'o1')).status, 200, 'force');
    eq(DB.sauvegardes.length, 2, 'force sauvegarde aussi ce qu’il remplace');
  });

  test('un état effacé reste effacé, et une écriture sans base repart', async () => {
    const { servirEtatD1, SQL_ETAT } = InternesServeur();
    const DB = d1Etat(SQL_ETAT);
    const env = { DB };
    const base = (await (await servirEtatD1(requeteEtat('PUT', '?proto=2', corpsEtat(P1)), env, 'o1')).json()).revision;
    eq((await servirEtatD1(requeteEtat('DELETE', '?proto=2'), env, 'o1')).status, 200, 'effacé');
    eq((await servirEtatD1(requeteEtat('GET'), env, 'o1')).status, 204, 'se lit comme absent');
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2&base=' + base, corpsEtat(P2)), env, 'o1')).status, 409,
      'l’ancienne base ne ressuscite rien');
    eq((await servirEtatD1(requeteEtat('PUT', '?proto=2', corpsEtat(P3)), env, 'o1')).status, 200, 'une écriture neuve passe');
  });

  test('la taille se compte en octets, et l’ancien client est refusé', async () => {
    const { servirEtatD1, SQL_ETAT, MAX_OCTETS_D1 } = InternesServeur();
    const env = { DB: d1Etat(SQL_ETAT) };
    const lourd = corpsEtat(P1, { note: 'é'.repeat(Math.ceil(MAX_OCTETS_D1 / 2) + 10) });
    vrai(lourd.length < 2 * 1024 * 1024, 'sous la limite en caractères');
    const r = await servirEtatD1(requeteEtat('PUT', '?proto=2', lourd), env, 'o1');
    eq(r.status, 413, 'au-dessus de la limite de la base en octets : refusé');
    eq((await servirEtatD1(requeteEtat('PUT', '', corpsEtat(P1)), env, 'o1')).status, 426, 'sans proto=2 : recharge nécessaire');
    eq((await servirEtatD1(requeteEtat('DELETE'), env, 'o1')).status, 426, 'effacer sans proto=2 aussi');
  });
});

finDePartieDeTests('tests/40-serveur.tests.js');
