partieDeTests('tests/39-synchronisation.tests.js');
/* ------------------------------------------------------------------
   La synchronisation et les cours, joues pour de bon.

   `cloudsync.js` et `quotes.js` s'evaluent dans un bac a sable : un faux
   serveur qui applique la regle de base du worker KV, un faux stockage, un faux
   `sendBeacon` dont on livre le corps quand on veut. Aucune requete ne part, et
   le stockage reel de cette origine n'est jamais touche. Une relecture de
   source ne jouerait aucune rencontre entre deux etats ; ces tests les
   jouent.
   ------------------------------------------------------------------ */
const BacASable = (() => {
  function stockage() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); },
             removeItem: k => { m.delete(k); } };
  }

  /* Le serveur du protocole commun : chaque ecriture acceptee tire un jeton
     de revision, rendu apres l'ecriture et dans l'en-tete de chaque lecture ;
     une ecriture sans `force` n'est acceptee que si sa base est ce jeton ; une
     ecriture sans `proto=2` recoit 426. Un etat pose avant le protocole a pour
     revision sa date. `poser()` simule l'ecriture d'un autre appareil. Le corps
     se garde tel qu'il est arrive. */
  function serveur(initial) {
    const s = { corps: initial ? JSON.stringify(initial) : null,
                revision: initial ? (initial.meta?.savedAt || '') : '', n: 0,
                puts: 0, refus: 0, anciens: 0, panne: false, lecturesEnPanne: 0, bascule: 0,
                retenir: false, retenus: [], lectureLente: false, lecturesLentes: [] };
    s.poser = etat => { s.corps = JSON.stringify(etat); s.revision = 'r-ailleurs-' + (++s.n); };
    s.ecrire = (url, corps) => {
      const p = new URL(url, 'http://local').searchParams;
      if (p.get('proto') !== '2') { s.anciens++; return { status: 426, body: { error: 'recharge nécessaire' } }; }
      if (p.get('force') !== '1' && s.corps !== null && p.get('base') !== s.revision) {
        s.refus++;
        return { status: 409, body: { error: 'conflit', remoteSavedAt: JSON.parse(s.corps)?.meta?.savedAt || null,
          remoteRevision: s.revision, localSavedAt: JSON.parse(corps)?.meta?.savedAt, base: p.get('base') } };
      }
      s.corps = corps;
      s.revision = 'r-' + (++s.n);
      s.puts++;
      return { status: 200, body: { ok: true, revision: s.revision } };
    };
    const reponse = (status, body, entetes = {}) => ({
      status, ok: status >= 200 && status < 300,
      json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      headers: { get: k => (k in entetes ? entetes[k] : null) },
    });
    s.fetch = async (url, init = {}) => {
      if (s.panne) throw new Error('reseau coupe');
      if ((init.method || 'GET') === 'GET') {
        if (s.lecturesEnPanne > 0) { s.lecturesEnPanne--; throw new Error('lecture coupee'); }
        if (s.bascule > 0) { s.bascule--; return reponse(503, { error: 'bascule en cours', bascule: true, attente: 1 }); }
        /* `lectureLente` : le serveur a repondu, mais la reponse arrive tard --
           ce qu'elle porte est l'etat au moment de la lecture. */
        const corps = s.corps, revision = s.revision;
        if (s.lectureLente) await new Promise(r => s.lecturesLentes.push(r));
        return corps ? reponse(200, corps, { 'X-Longward-Revision': revision }) : reponse(204, null);
      }
      if (s.retenir) await new Promise(r => s.retenus.push(r));
      const r = s.ecrire(url, init.body);
      return reponse(r.status, r.body);
    };
    return s;
  }

  function charger({ srv, st, store, beacon = () => true }) {
    const beacons = [];
    const navigator = { sendBeacon: (url, blob) => {
      const ok = beacon();
      if (ok) beacons.push({ url, blob });
      return ok;
    } };
    const Quotes = { healthData: async () => ({ storage: 'kv', user: null, userId: null }) };
    const cs = new Function('Store', 'Quotes', 'fetch', 'navigator', 'localStorage', 'setTimeout', 'clearTimeout',
      lireSource('assets/cloudsync.js') + '\nreturn CloudSync;')(
      store, Quotes, srv.fetch, navigator, st, () => 0, () => {});
    cs.livrerBeacons = async () => {
      for (const b of beacons.splice(0)) srv.ecrire(b.url, await b.blob.text());
    };
    cs.beaconsEnAttente = () => beacons.length;
    return cs;
  }

  return { stockage, serveur, charger };
})();

/* Un etat minimal, tel que la synchronisation le voit : une date et un corps. */
const etatSync = (at, extra = {}) => ({ positions: [], monthly: [], meta: { savedAt: at }, ...extra });
const T1 = '2026-10-01T10:00:00.000Z', T2 = '2026-10-01T11:00:00.000Z', T3 = '2026-10-01T12:00:00.000Z';
const calme = () => new Promise(r => setTimeout(r, 0));

/* Un appareil aligne sur un serveur qui porte T1. */
async function appareilAligne(options = {}) {
  const srv = BacASable.serveur(etatSync(T1));
  const st = BacASable.stockage();
  const store = { state: etatSync(T1) };
  const cs = BacASable.charger({ srv, st, store, ...options });
  const r = await cs.init();
  return { srv, st, store, cs, r };
}

suite('La fermeture d’onglet ne marque rien comme envoyé sans preuve', () => {
  test('un beacon refusé par le navigateur : l’envoi suivant part', async () => {
    const { srv, store, cs } = await appareilAligne({ beacon: () => false });
    vrai(cs.aJour(), 'aligné au départ');
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    eq(srv.puts, 0, 'rien n’est arrivé');
    vrai(!cs.aJour(), 'et le témoin ne le prétend pas');
    await cs.reprendre();
    eq(srv.puts, 1, 'le retour sur la page envoie');
    eq(JSON.parse(srv.corps).meta.savedAt, T2, 'la version en ligne est la bonne');
    vrai(cs.aJour(), 'puis le témoin le dit');
  });

  test('un beacon arrivé : pas de conflit contre soi-même au retour', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    cs.flushOnUnload();
    eq(cs.beaconsEnAttente(), 1, 'caché puis déchargé : un seul beacon');
    await cs.livrerBeacons();
    eq(srv.puts, 1, 'le beacon est arrivé');
    await cs.reprendre();
    eq(cs.status().conflict, null, 'aucun conflit');
    eq(srv.puts, 1, 'et aucune écriture de plus pour le même corps');
    vrai(cs.aJour(), 'repère aligné sur le beacon');
  });

  test('un beacon arrivé puis une nouvelle saisie : l’envoi passe', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    await cs.livrerBeacons();
    store.state = etatSync(T3, { positions: [{ id: 'p1' }, { id: 'p2' }] });
    const r = await cs.push();
    vrai(r && r.ok, 'l’envoi aboutit');
    eq(cs.status().conflict, null, 'sans conflit');
    eq(JSON.parse(srv.corps).meta.savedAt, T3, 'la saisie est en ligne');
    vrai(cs.aJour(), 'et le témoin le dit');
  });

  test('deux beacons, le premier arrivé, le second refusé : la saisie la plus récente passe', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    store.state = etatSync(T3, { positions: [{ id: 'p1' }, { id: 'p2' }] });
    cs.flushOnUnload();
    eq(cs.beaconsEnAttente(), 2, 'deux corps confiés');
    await cs.livrerBeacons();
    eq(JSON.parse(srv.corps).meta.savedAt, T2, 'le premier est en ligne, le second refusé');
    const r = await cs.reprendre();
    vrai(r && r.ok, 'la reprise aboutit');
    eq(cs.status().conflict, null, 'sans conflit');
    eq(JSON.parse(srv.corps).meta.savedAt, T3, 'la saisie la plus récente est en ligne');
  });

  test('une lecture qui échoue après le refus n’est pas un conflit', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    await cs.livrerBeacons();
    srv.lecturesEnPanne = 1;
    const r = await cs.reprendre();
    vrai(r && r.error, 'une panne, pas un verdict');
    eq(cs.status().conflict, null, 'aucun conflit annoncé');
    const r2 = await cs.reprendre();
    vrai(r2 && r2.ok, 'la reprise suivante reconnaît le beacon');
    vrai(cs.aJour(), 'et le repère s’aligne');
  });

  test('même date que le beacon, autre corps : un vrai conflit', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    cs.flushOnUnload();
    /* Un autre appareil a ecrit, a la meme date, autre chose : le beacon
       arrive apres lui et se fait refuser. */
    srv.poser(etatSync(T2, { positions: [{ id: 'autre' }] }));
    await cs.livrerBeacons();
    const r = await cs.reprendre();
    vrai(r && r.conflict, 'la date seule ne prouve rien : conflit');
    vrai(!!cs.status().conflict, 'et le conflit se voit');
    eq(JSON.parse(srv.corps).positions[0].id, 'autre', 'la version en ligne n’est pas écrasée');
  });
});

suite('Le témoin suit le corps, pas seulement la date', () => {
  test('une écriture dérivée qui n’est pas partie n’est pas « en ligne »', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T1, { quotes: { lastRun: 'x' } });
    srv.panne = true;
    await cs.push();
    vrai(!cs.aJour(), 'même date, autre corps, envoi en échec : pas en ligne');
    srv.panne = false;
    await cs.push();
    vrai(cs.aJour(), 'l’envoi abouti le rend vrai');
    eq(JSON.parse(srv.corps).quotes.lastRun, 'x', 'et le cloud porte la donnée');
  });

  test('elle repart au chargement suivant, à dates égales', async () => {
    const { srv, st, store, cs } = await appareilAligne();
    store.state = etatSync(T1, { quotes: { lastRun: 'x' } });
    srv.panne = true;
    await cs.push();
    srv.panne = false;
    /* Rechargement : une nouvelle instance, le meme stockage, le meme etat. */
    const cs2 = BacASable.charger({ srv, st, store });
    const r = await cs2.init();
    eq(r.aEnvoyer, true, 'l’écriture jamais acceptée part au démarrage');
    await cs2.push();
    vrai(cs2.aJour(), 'puis elle est en ligne');
    eq(JSON.parse(srv.corps).quotes.lastRun, 'x', 'le cloud la porte');
  });

  test('une ancienne installation sans repère de corps n’est pas supposée alignée', async () => {
    const srv = BacASable.serveur(etatSync(T1));
    const st = BacASable.stockage();
    st.setItem('wealth-dashboard:synced-at', T1);
    const store = { state: etatSync(T1, { quotes: { lastRun: 'x' } }) };
    const cs = BacASable.charger({ srv, st, store });
    const r = await cs.init();
    eq(r.aEnvoyer, true, 'corps différent, aucun repère : il part');
    const store2 = { state: etatSync(T1) };
    const st2 = BacASable.stockage();
    st2.setItem('wealth-dashboard:synced-at', T1);
    const cs2 = BacASable.charger({ srv: BacASable.serveur(etatSync(T1)), st: st2, store: store2 });
    const r2 = await cs2.init();
    vrai(!r2.aEnvoyer, 'corps identique : rien à envoyer');
    vrai(cs2.aJour(), 'et le repère se pose');
  });

  test('dates égales, corps local reconnu, corps distant différent : on prend la version en ligne', async () => {
    const { srv, st, store } = await appareilAligne();
    srv.poser(etatSync(T1, { quotes: { lastRun: 'ailleurs' } }));
    const cs2 = BacASable.charger({ srv, st, store });
    const r = await cs2.init();
    vrai(r.adopted, 'l’écart vient d’un autre appareil : adopter');
    eq(r.data.quotes.lastRun, 'ailleurs', 'sa version');
  });

  test('après un état illisible, rien ne part tant que la version en ligne n’est pas reprise', async () => {
    const srv = BacASable.serveur(etatSync(T1, { positions: [{ id: 'vrai' }] }));
    srv.lecturesEnPanne = 1;
    const st = BacASable.stockage();
    st.setItem('wealth-dashboard:synced-at', T1);
    st.setItem('wealth-dashboard:synced-rev', T1);
    const store = { state: etatSync('', { positions: [{ id: 'graine' }] }), envoiSuspendu: true };
    const cs = BacASable.charger({ srv, st, store, beacon: () => true });
    const r = await cs.init();
    vrai(r.error, 'la lecture a échoué');
    store.state = etatSync(T2, { positions: [{ id: 'graine' }] });
    const p = await cs.push();
    vrai(p && p.suspendu, 'l’envoi ordinaire est suspendu');
    cs.flushOnUnload();
    eq(cs.beaconsEnAttente(), 0, 'la fermeture n’envoie rien non plus');
    eq(srv.puts, 0, 'la version en ligne est intacte');
    store.envoiSuspendu = false;
    const p2 = await cs.push();
    vrai(p2 && p2.ok, 'levée par la reprise, l’envoi repart');
  });

  test('deux appareils, la même milliseconde : celui qui n’a pas lu la date ne l’impose pas', async () => {
    const T0 = '2026-10-01T09:00:00.000Z';
    const srv = BacASable.serveur(etatSync(T1, { positions: [{ id: 'A' }] }));
    const st = BacASable.stockage();
    st.setItem('wealth-dashboard:synced-at', T0);
    const store = { state: etatSync(T1, { positions: [{ id: 'B' }] }) };
    const cs = BacASable.charger({ srv, st, store });
    const r = await cs.init();
    vrai(r.newer, 'même date, corps différent, date jamais lue ici : conflit');
    eq(srv.puts, 0, 'rien ne part');
    eq(JSON.parse(srv.corps).positions[0].id, 'A', 'la décision de l’autre appareil reste en ligne');
  });

  test('deux écritures dérivées pendant un envoi : la première réponse n’aligne pas la seconde', async () => {
    const { srv, store, cs } = await appareilAligne();
    const vus = [];
    cs.setOnChange(() => vus.push(cs.aJour()));
    store.state = etatSync(T1, { quotes: { lastRun: 'a' } });
    srv.retenir = true;
    const p1 = cs.push();
    await calme();
    store.state = etatSync(T1, { quotes: { lastRun: 'b' } });
    cs.push();
    srv.retenir = false;
    srv.retenus.shift()();
    await p1;
    await calme(); await calme();
    eq(vus[0], false, 'quand la première réponse arrive, la seconde attend encore');
    vrai(cs.aJour(), 'puis le second envoi l’aligne');
    eq(JSON.parse(srv.corps).quotes.lastRun, 'b', 'et le cloud porte la dernière');
  });

  test('une adoption suivie d’une migration envoie l’état migré', async () => {
    const { srv, store, cs } = await appareilAligne();
    const recu = JSON.stringify(etatSync(T2, { positions: [{ id: 'p1' }] }));
    srv.corps = recu; srv.revision = 'r-adopte';
    /* La migration change le corps en place, apres sa lecture. */
    store.state = { ...JSON.parse(recu), schemaVersion: 9 };
    cs.noterVersionLue(T2, recu, srv.revision);
    vrai(!cs.aJour(), 'l’état migré n’est pas en ligne');
    const r = await cs.push();
    vrai(r && r.ok, 'il part, avec la base lue');
    vrai(cs.aJour(), 'puis il l’est');
    eq(JSON.parse(srv.corps).schemaVersion, 9, 'le cloud porte l’état migré');
  });

  test('l’adoption note le corps reçu avant la migration, et n’écrit qu’en passant par le verrou', () => {
    const st = lireSource('assets/store.js');
    const i = st.indexOf('  adopterVersionEnLigne(donnees, quand');
    const fn = i < 0 ? '' : st.slice(i, st.indexOf('\n  },', i));
    const ordre = ['this.addBackup(raison);', 'const recu = JSON.stringify(donnees);', 'this.migrate();',
      'CloudSync.noterVersionLue(quand, recu, revision);', 'this.leverSuspension();', 'this.ecrireLocal()',
      'if (cloud && !CloudSync.aJour()) CloudSync.push();'];
    const pos = ordre.map(x => fn.indexOf(x));
    vrai(pos.every(p => p > 0), `les sept gestes sont là : ${pos.join(', ')}`);
    vrai(pos.every((p, k) => !k || p > pos[k - 1]), 'dans cet ordre');
    vrai(/if \(!ecrit\) this\.signalerEchecEcriture\(\);\s*else if \(this\._ecritureKo\)/.test(fn),
      'un refus d’écriture se signale, et une réussite après un échec aussi');
    const app = lireSource('assets/app.js');
    const k = app.indexOf('async function prendreVersionEnLigne(');
    const vue = app.slice(k, app.indexOf('\n  }\n', k));
    vrai(/const ecrit = Store\.adopterVersionEnLigne\(donnees, quand, undefined, revision\);\s*render\(\);\s*if \(ecrit\) toast\(trad\(mot\)\);/.test(vue),
      'et la vue tait sa réussite quand rien ne s’est écrit');
  });

  test('recharger depuis le cloud avec un repère ancien : aucun refus, aucun conflit', async () => {
    /* Le Store reel, une synchronisation du bac a sable posee en global : la
       porte d'adoption appelle `CloudSync` comme dans l'application. Les
       chaines brutes de la clef principale et des sauvegardes sont remises
       telles quelles. */
    const demo0 = modeDemo();
    setModeDemo(false);
    const cles = [cleStockage(), cleSauvegardes()];
    const avant = cles.map(k => [k, localStorage.getItem(k)]);
    const etat0 = Store.state, ill0 = Store.illisible, ko0 = Store._ecritureKo;
    const cs0 = Object.getOwnPropertyDescriptor(globalThis, 'CloudSync');
    try {
      const T0 = '2026-10-01T09:00:00.000Z';
      const enLigne = { ...Fixture.etat(), meta: { ...Fixture.etat().meta, savedAt: T2 } };
      const srv = BacASable.serveur(enLigne);
      const st = BacASable.stockage();
      st.setItem('wealth-dashboard:synced-at', T0);
      Fixture.poser(s => { s.meta.savedAt = T0; });
      Store.illisible = null;
      const cs = BacASable.charger({ srv, st, store: Store });
      vrai(await cs.probe(), 'synchronisation disponible');
      globalThis.CloudSync = cs;
      const ecrit = Store.adopterVersionEnLigne(JSON.parse(srv.corps), T2, 'avant rechargement cloud', srv.revision);
      vrai(ecrit, 'l’état s’écrit sur cet appareil');
      await calme(); await calme(); await calme();
      eq(srv.refus, 0, 'aucun envoi refusé');
      eq(cs.status().conflict, null, 'aucun conflit');
      eq(st.getItem('wealth-dashboard:synced-at'), T2, 'la version reçue est la base');
      vrai(cs.aJour(), 'et l’appareil est à jour, état migré compris');
    } finally {
      setModeDemo(demo0);
      for (const [k, v] of avant) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
      if (cs0) Object.defineProperty(globalThis, 'CloudSync', cs0); else delete globalThis.CloudSync;
      Store.state = etat0; Store.illisible = ill0; Store._ecritureKo = ko0;
      Fixture.poser();
    }
    for (const [k, v] of avant) eq(localStorage.getItem(k), v, `${k} rendue telle quelle`);
  });
});

/* --- Le protocole des revisions ------------------------------------------------
   La filiation se prouve par le jeton que le serveur rend, et non par la date. */
suite('La revision vient du serveur, et chaque ecriture dit son protocole', () => {
  test('aucune écriture ne part sans proto=2, beacon compris', async () => {
    const { srv, store, cs } = await appareilAligne({ beacon: () => true });
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    await cs.push();
    store.state = etatSync(T3, { positions: [{ id: 'p2' }] });
    cs.flushOnUnload();
    await cs.livrerBeacons();
    eq(srv.anciens, 0, 'le serveur n’a vu aucun ancien client');
  });

  test('la base est le jeton rendu, et une date égale ne suffit pas', async () => {
    const { srv, store, cs } = await appareilAligne();
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    vrai((await cs.push()).ok, 'premier envoi accepté');
    const jeton = srv.revision;
    /* Un autre appareil ecrit un autre corps, A LA MEME DATE. */
    srv.poser(etatSync(T2, { positions: [{ id: 'ailleurs' }] }));
    store.state = etatSync(T3, { positions: [{ id: 'p1' }, { id: 'p2' }] });
    const r = await cs.push();
    vrai(r && r.conflict, `la base ${jeton} n’est plus en place : refus, malgré la même date`);
  });

  test('l’envoi au démarrage part sur la révision lue', async () => {
    const srv = BacASable.serveur(etatSync(T1));
    const st = BacASable.stockage();
    st.setItem('wealth-dashboard:synced-at', T1);
    const store = { state: etatSync(T1, { quotes: { lastRun: 'x' } }) };
    const cs = BacASable.charger({ srv, st, store });
    const r = await cs.init();
    eq(r.aEnvoyer, true, 'une écriture dérivée jamais partie');
    vrai((await cs.push()).ok, 'elle part, sur la révision lue au démarrage');
    eq(srv.refus, 0, 'sans un seul refus');
  });

  test('après une adoption, l’écriture suivante part sur la révision reçue', async () => {
    const { srv, store, cs } = await appareilAligne();
    srv.poser(etatSync(T2, { positions: [{ id: 'ailleurs' }] }));
    const lu = await cs.pull();
    eq(lu.revision, srv.revision, 'la lecture rend la révision de l’en-tête');
    store.state = lu.donnees;
    cs.noterVersionLue(T2, lu.texte, lu.revision);
    store.state = etatSync(T3, { positions: [{ id: 'ailleurs' }, { id: 'ici' }] });
    vrai((await cs.push()).ok, 'acceptée');
    eq(srv.refus, 0, 'sans conflit');
  });

  test('pendant une bascule, rien ne part ; ensuite, l’arbitrage d’abord', async () => {
    const srv = BacASable.serveur(etatSync(T1));
    srv.bascule = 1;
    const st = BacASable.stockage();
    const store = { state: etatSync(T1) };
    const cs = BacASable.charger({ srv, st, store, beacon: () => true });
    const r = await cs.init();
    vrai(r.bascule, 'la lecture dit la bascule');
    vrai(cs.enBascule(), 'et la synchronisation l’attend');
    store.state = etatSync(T2, { positions: [{ id: 'p1' }] });
    const p = await cs.push();
    vrai(p && p.bascule, 'un envoi attend');
    cs.flushOnUnload();
    eq(cs.beaconsEnAttente(), 0, 'la fermeture aussi');
    eq(srv.puts, 0, 'rien n’est parti');
    const r2 = await cs.init();
    vrai(!r2.bascule && !cs.enBascule(), 'la bascule finie, la lecture reprend');
    vrai(r2.newer, 'et l’arbitrage a lieu : le local a bougé sans repère, la version en ligne d’abord');
  });

  test('une panne pendant la bascule ne bloque pas l’onglet', async () => {
    const srv = BacASable.serveur(etatSync(T1));
    srv.bascule = 1;
    const st = BacASable.stockage();
    const store = { state: etatSync(T1) };
    const cs = BacASable.charger({ srv, st, store });
    vrai((await cs.init()).bascule, 'la bascule commence');
    srv.lecturesEnPanne = 1;
    const r = await cs.init();
    vrai(r.bascule, 'une lecture en panne pendant l’attente : l’attente continue, le branchement relira');
    const r2 = await cs.init();
    vrai(!cs.enBascule() && !r2.bascule, 'le réseau revenu, la lecture aboutit et lève l’attente');
    vrai(r2.ready || r2.adopted, 'puis l’arbitrage a lieu');
  });

  test('un distant sans date n’est jamais écrasé automatiquement', async () => {
    const sansDate = { positions: [{ id: 'enLigne' }], monthly: [], meta: {} };
    for (const [local, attendu] of [
      [etatSync(T2, { positions: [{ id: 'ici' }] }), 'newer'],
      [{ positions: [{ id: 'ici' }], monthly: [], meta: {} }, 'newer'],
      [sansDate, 'aligne'],
    ]) {
      const srv = BacASable.serveur(sansDate);
      const st = BacASable.stockage();
      const store = { state: JSON.parse(JSON.stringify(local)) };
      const cs = BacASable.charger({ srv, st, store });
      const r = await cs.init();
      const verdict = r.newer ? 'newer' : r.adopted ? 'adopted' : r.aEnvoyer ? 'envoyer' : 'aligne';
      eq(verdict, attendu, `local ${JSON.stringify(local.meta)} : ${attendu}`);
      eq(srv.puts, 0, 'rien n’est écrit par-dessus');
    }
  });

  test('le retour à KV après une base : adoption, puis restauration de la sauvegarde', async () => {
    /* La base porte Y, que cet appareil a ecrite. On la delie : la lecture
       retombe sur KV, reste en X. L'app prend X (sauvegarde posee) ; restaurer
       la sauvegarde ecrit Y sur la revision de X, que l'appareil vient de lire. */
    const X = etatSync(T1, { positions: [{ id: 'X' }] });
    const kv = BacASable.serveur(X);
    const st = BacASable.stockage();
    st.setItem('wealth-dashboard:synced-at', T2);
    st.setItem('wealth-dashboard:synced-rev', 'r-base-Y');
    const Y = etatSync(T2, { positions: [{ id: 'Y' }] });
    const store = { state: JSON.parse(JSON.stringify(Y)) };
    const cs = BacASable.charger({ srv: kv, st, store });
    const r = await cs.init();
    vrai(r.newer || r.adopted, 'l’ancienne valeur KV se prend, avec sauvegarde');
    store.state = r.data;
    cs.noterVersionLue(r.at, JSON.stringify(r.data), r.revision);
    /* Restaurer la sauvegarde : l'etat Y revient, date apres, et part. */
    store.state = { ...JSON.parse(JSON.stringify(Y)), meta: { savedAt: T3 } };
    vrai((await cs.push()).ok, 'la restauration s’écrit sur la révision lue');
    eq(JSON.parse(kv.corps).positions[0].id, 'Y', 'KV porte de nouveau Y');
  });
});

/* --- Un etat local illisible -----------------------------------------------
   Ces tests touchent le vrai `Store` et le stockage de cette origine : les
   chaines brutes de la clef reelle, de la clef d'exemple et de leurs copies
   illisibles sont mises de cote et remises telles quelles. */
suite('Un état local illisible n’est plus écrasé', () => {
  const avecStockagePreserve = faire => {
    const demo0 = modeDemo();
    const cles = [];
    for (const d of [false, true]) { setModeDemo(d); cles.push(cleStockage(), cleIllisible()); }
    setModeDemo(demo0);
    const avant = cles.map(k => [k, localStorage.getItem(k)]);
    const etat0 = Store.state, ill0 = Store.illisible, ko0 = Store._ecritureKo;
    const flash0 = Object.getOwnPropertyDescriptor(globalThis, 'flashSaved');
    const cs0 = Object.getOwnPropertyDescriptor(globalThis, 'CloudSync');
    if (!flash0) globalThis.flashSaved = () => {};
    let envois = 0;
    globalThis.CloudSync = { isAvailable: () => true, status: () => ({}), aJour: () => true, getUser: () => null,
                             push() { envois++; }, schedulePush() { envois++; } };
    try { faire(() => envois); }
    finally {
      setModeDemo(demo0);
      for (const [k, v] of avant) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
      if (!flash0) delete globalThis.flashSaved;
      if (cs0) Object.defineProperty(globalThis, 'CloudSync', cs0); else delete globalThis.CloudSync;
      Store.state = etat0; Store.illisible = ill0; Store._ecritureKo = ko0;
      Fixture.poser();
    }
    for (const [k, v] of avant) eq(localStorage.getItem(k), v, `${k} rendue telle quelle`);
  };

  test('la chaîne brute est copiée à côté, et un contrôle le dit', () => {
    avecStockagePreserve(() => {
      setModeDemo(false);
      localStorage.removeItem(cleIllisible());
      localStorage.setItem(cleStockage(), '{pas du json');
      Store.load();
      vrai(!!Store.illisibleActif(), 'l’échec est constaté');
      vrai(Store.illisibleActif().garde, 'la copie est posée');
      vrai(Store.envoiSuspendu, 'et l’envoi en ligne est suspendu');
      eq(localStorage.getItem(cleIllisible()), '{pas du json', 'telle quelle');
      eq(Store.texteIllisible(), '{pas du json', 'et c’est elle qui se télécharge');
      vrai(healthChecks().some(c => c.level === 'error' && c.title === trad('Données de cet appareil illisibles')),
        'le contrôle d’erreur parle');
      Store.oublierIllisible();
      eq(localStorage.getItem(cleIllisible()), null, 'supprimer la copie l’efface');
      eq(Store.illisibleActif(), null, 'et le contrôle se tait');
    });
  });

  test('sans place pour la copie, rien n’écrit par-dessus la chaîne brute', () => {
    avecStockagePreserve(envois => {
      setModeDemo(false);
      localStorage.removeItem(cleIllisible());
      localStorage.setItem(cleStockage(), '{pas du json');
      const ecrire0 = Storage.prototype.setItem;
      const cleCopie = cleIllisible();
      Storage.prototype.setItem = function (k, v) {
        if (k === cleCopie) throw new DOMException('plein', 'QuotaExceededError');
        return ecrire0.call(this, k, v);
      };
      try { Store.load(); } finally { Storage.prototype.setItem = ecrire0; }
      eq(Store.illisibleActif().garde, false, 'la copie n’a pas pu se poser');
      eq(Store.ecrireLocal(), false, 'l’écriture locale refuse');
      Store.save();
      eq(localStorage.getItem(cleStockage()), '{pas du json', 'la chaîne brute est intacte');
      eq(envois(), 0, 'et rien ne part en ligne');
      eq(Store.texteIllisible(), '{pas du json', 'elle se télécharge depuis la clef principale');
      /* Le mode exemple ecrit sa propre clef : il n'est pas bloque. Une
         instance sans graine fictive n'a pas ce mode. */
      if (exempleDisponible()) {
        setModeDemo(true);
        eq(Store.illisibleActif(), null, 'en exemple, aucun verrou');
        eq(Store.ecrireLocal(), true, 'la clef d’exemple s’écrit');
        setModeDemo(false);
      }
      eq(localStorage.getItem(cleStockage()), '{pas du json', 'la chaîne réelle n’a toujours pas bougé');
    });
  });

  test('la suspension survit au rechargement : la graine ne part jamais', async () => {
    const demo0 = modeDemo();
    setModeDemo(false);
    const cles = [cleStockage(), cleIllisible()];
    const avant = cles.map(k => [k, localStorage.getItem(k)]);
    const etat0 = Store.state, ill0 = Store.illisible, ko0 = Store._ecritureKo;
    const flash0 = Object.getOwnPropertyDescriptor(globalThis, 'flashSaved');
    const cs0 = Object.getOwnPropertyDescriptor(globalThis, 'CloudSync');
    if (!flash0) globalThis.flashSaved = () => {};
    globalThis.CloudSync = { isAvailable: () => true, status: () => ({}), push() {}, schedulePush() {} };
    try {
      localStorage.removeItem(cleIllisible());
      localStorage.setItem(cleStockage(), '{pas du json');
      Store.load();
      vrai(Store.envoiSuspendu, 'suspendu au constat');
      Store.save();
      vrai(localStorage.getItem(cleStockage()) !== '{pas du json', 'la graine s’écrit en local, la copie étant gardée');
      Store.load();
      vrai(Store.envoiSuspendu, 'le rechargement relit la graine sans erreur, et la suspension tient');
      eq(JSON.parse(localStorage.getItem(cleStockage())).meta.envoiSuspendu, true, 'elle est écrite avec la graine');
      /* Le cloud repond maintenant : la vraie version en ligne. */
      const srv = BacASable.serveur(etatSync(T1, { positions: [{ id: 'vrai' }] }));
      const st = BacASable.stockage();
      st.setItem('wealth-dashboard:synced-at', T1);
      const cs = BacASable.charger({ srv, st, store: Store });
      const r = await cs.init();
      vrai(r.adopted, 'la version en ligne se prend');
      eq(r.data.positions[0].id, 'vrai', 'c’est bien elle');
      const p = await cs.push();
      vrai(p && p.suspendu, 'tant qu’elle n’est pas reprise, rien ne part');
      eq(srv.puts, 0, 'aucune graine en ligne');
      srv.panne = true;
      const echec = await cs.push({ force: true });
      vrai(echec && echec.error, 'un « Imposer » qui échoue');
      vrai(Store.envoiSuspendu, 'laisse tout suspendu');
      srv.panne = false;
      const f = await cs.push({ force: true });
      vrai(f && f.ok, 'un « Imposer » qui aboutit');
      vrai(!Store.envoiSuspendu, 'lève la suspension');
      eq(JSON.parse(srv.corps).meta.envoiSuspendu, undefined, 'sans que le drapeau parte en ligne');
      eq(JSON.parse(localStorage.getItem(cleStockage())).meta.envoiSuspendu, undefined,
        'et l’état local se réécrit sans lui');
      Store.load();
      vrai(!Store.envoiSuspendu, 'le rechargement ne suspend plus');
    } finally {
      setModeDemo(demo0);
      for (const [k, v] of avant) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
      if (!flash0) delete globalThis.flashSaved;
      if (cs0) Object.defineProperty(globalThis, 'CloudSync', cs0); else delete globalThis.CloudSync;
      Store.state = etat0; Store.illisible = ill0; Store._ecritureKo = ko0;
      Fixture.poser();
    }
    for (const [k, v] of avant) eq(localStorage.getItem(k), v, `${k} rendue telle quelle`);
  });

  test('un échec d’écriture se rétablit à la première écriture réussie', () => {
    avecStockagePreserve(() => {
      const sig0 = signalerEcriture;
      const vus = [];
      poserSignalEcriture((ok, premier) => vus.push(`${ok}:${!!premier}`));
      try {
        setModeDemo(false);
        Store.illisible = null; Store.leverSuspension(); Store._ecritureKo = false;
        Store.signalerEchecEcriture();
        Store.save();
        eq(vus.join(' '), 'false:true true:false', 'l’échec, puis le rétablissement');
      } finally { poserSignalEcriture(sig0); }
    });
  });

  test('un échec d’écriture se rétablit aussi par une adoption', () => {
    avecStockagePreserve(() => {
      const sauvegardes = [cleSauvegardes(), localStorage.getItem(cleSauvegardes())];
      const sig0 = signalerEcriture;
      const vus = [];
      poserSignalEcriture((ok, premier) => vus.push(`${ok}:${!!premier}`));
      try {
        setModeDemo(false);
        delete globalThis.CloudSync;
        Store.illisible = null; Store._ecritureKo = false;
        Store.signalerEchecEcriture();
        vrai(Store.adopterVersionEnLigne(Fixture.etat(), T2), 'l’adoption s’écrit');
        eq(vus.join(' '), 'false:true true:false', 'l’échec, puis le rétablissement');
      } finally {
        poserSignalEcriture(sig0);
        if (sauvegardes[1] === null) localStorage.removeItem(sauvegardes[0]);
        else localStorage.setItem(sauvegardes[0], sauvegardes[1]);
      }
    });
  });

  test('un échec en exemple ne touche pas la copie des données réelles', () => {
    if (!exempleDisponible()) {
      setModeDemo(true);
      try { vrai(!modeDemo(), 'sans graine fictive, pas de mode exemple : rien à isoler'); } finally { setModeDemo(false); }
      return;
    }
    avecStockagePreserve(() => {
      setModeDemo(false);
      localStorage.removeItem(cleIllisible());
      setModeDemo(true);
      localStorage.setItem(cleStockage(), '{illisible en exemple');
      Store.load();
      vrai(!!Store.illisibleActif(), 'constaté en exemple');
      setModeDemo(false);
      eq(localStorage.getItem(cleIllisible()), null, 'la copie réelle n’existe pas');
      eq(Store.illisibleActif(), null, 'et le réel n’est pas verrouillé');
    });
  });

  test('toute décision retire la marque de l’espace créé vide, un cours rafraîchi la garde', () => {
    avecStockagePreserve(() => {
      const sauvegardes = [cleSauvegardes(), localStorage.getItem(cleSauvegardes())];
      const pile = [Store._undo, Store._prev, Store._lastPush];
      try {
        setModeDemo(false);
        Store.illisible = null; Store._undo = []; Store._prev = null; Store._lastPush = 0;
        const vierge = Fixture.etat();
        vierge.meta.creePar = 'connecteur';
        Store.state = vierge;
        Store.save({ derive: true });
        eq(Store.state.meta.creePar, 'connecteur', 'une écriture dérivée ne décide rien');
        Store.save();
        eq('creePar' in Store.state.meta, false, 'un enregistrement la retire');
        eq('creePar' in JSON.parse(localStorage.getItem(cleStockage())).meta, false, 'du stockage aussi');
        vrai(Store.undo(), 'l’état d’avant, marqué, revient par « Annuler »');
        eq('creePar' in Store.state.meta, false, 'sans sa marque');
        const marque = Fixture.etat();
        marque.meta.creePar = 'connecteur';
        Store.addBackup('essai', marque);
        vrai(Store.restoreBackup(0), 'une sauvegarde marquée se restaure');
        eq('creePar' in Store.state.meta, false, 'sans sa marque non plus');
      } finally {
        [Store._undo, Store._prev, Store._lastPush] = pile;
        if (sauvegardes[1] === null) localStorage.removeItem(sauvegardes[0]);
        else localStorage.setItem(sauvegardes[0], sauvegardes[1]);
      }
    });
  });

  test('aucune écriture de la clef principale hors de ecrireLocal()', () => {
    for (const f of ['assets/app.js', 'assets/store.js']) {
      const src = lireSource(f).replace(/\/\*[\s\S]*?\*\//g, '');
      const n = (src.match(/localStorage\.setItem\(cleStockage\(\)/g) || []).length;
      eq(n, f === 'assets/store.js' ? 1 : 0, `${f} : ${n} écriture(s) directe(s)`);
    }
    const st = lireSource('assets/store.js');
    const i = st.indexOf('  ecrireLocal() {');
    vrai(i > 0 && /localStorage\.setItem\(cleStockage\(\)/.test(st.slice(i, st.indexOf('\n  },', i))),
      'la seule est dans ecrireLocal()');
  });
});

/* --- Le change d'une devise de cours ----------------------------------------
   `quotes.js` dans le bac a sable : un faux `fetch` repond par symbole, et
   `Store.save` est un temoin. Les positions sont celles du fixture. */
/* Une application installee sur telephone est gelee puis restauree, jamais
   rechargee : au retour, ce qu'un autre appareil ou le connecteur MCP a ecrit
   doit se relire, par le meme arbitrage qu'au demarrage. */
suite('Le retour sur l’application relit ce qui a bougé ailleurs', () => {
  test('un autre appareil a écrit : le retour rend sa version, à prendre', async () => {
    const { srv, cs } = await appareilAligne();
    srv.poser(etatSync(T2, { positions: [{ id: 'ailleurs' }] }));
    const r = await cs.relireAuRetour(100000);
    vrai(r && r.adopted, 'la version en ligne est à prendre, sans question');
    eq(r.data.positions[0].id, 'ailleurs', 'et c’est bien celle écrite ailleurs');
    eq(r.revision, srv.revision, 'avec sa révision, base du prochain envoi');
    eq(srv.puts, 0, 'la relecture n’écrit rien');
  });

  test('même date, autre corps : le retour le voit aussi', async () => {
    const { srv, cs } = await appareilAligne();
    srv.poser(etatSync(T1, { positions: [{ id: 'derive' }] }));
    const r = await cs.relireAuRetour(100000);
    vrai(r && r.adopted, 'un corps changé sans changer la date se prend aussi');
    eq(r.data.positions[0].id, 'derive', 'et c’est le corps en ligne');
  });

  test('rien n’a bougé : le retour ne prend rien et n’écrit rien', async () => {
    const { srv, cs } = await appareilAligne();
    const r = await cs.relireAuRetour(100000);
    vrai(r && !r.adopted && !r.newer && !r.aEnvoyer, 'aucun verdict à appliquer');
    eq(srv.puts, 0, 'aucune écriture');
    vrai(cs.aJour(), 'et l’appareil reste aligné');
  });

  test('une saisie attend ici : pas de relecture par-dessus', async () => {
    const { srv, store, cs } = await appareilAligne();
    srv.poser(etatSync(T2, { positions: [{ id: 'ailleurs' }] }));
    store.state = etatSync(T3, { positions: [{ id: 'saisie' }] });
    eq(cs.relireAuRetour(100000), null, 'ce qui attend passe par reprendre(), qui sait lire un refus');
  });

  test('une relecture à la fois, au plus une toutes les quinze secondes', async () => {
    const { srv, cs } = await appareilAligne();
    srv.lectureLente = true;
    const p = cs.relireAuRetour(100000);
    vrai(!!p, 'le premier retour relit');
    eq(cs.relireAuRetour(120000), null, 'un second retour pendant la lecture n’en lance pas une autre, même passé le délai');
    srv.lectureLente = false;
    srv.lecturesLentes.splice(0).forEach(r => r());
    await p;
    srv.poser(etatSync(T1, { positions: [{ id: 'temoin' }] }));
    eq(cs.relireAuRetour(110000), null, 'le délai compte depuis la relecture précédente');
    srv.poser(etatSync(T2, { positions: [{ id: 'ailleurs' }] }));
    const r = await cs.relireAuRetour(115000);
    vrai(r && r.adopted, 'quinze secondes après, la relecture repart et voit le changement');
  });

  test('un envoi pendant la lecture : la réponse, d’avant lui, ne s’applique pas', async () => {
    const { srv, store, cs } = await appareilAligne();
    srv.lectureLente = true;
    const p = cs.relireAuRetour(100000);
    await calme();
    /* Un cours rafraichi pendant la lecture : meme date, autre corps, envoye
       et accepte avant que la reponse de la lecture n'arrive. */
    store.state = etatSync(T1, { quotes: { lastRun: 'frais' } });
    const envoi = await cs.push();
    vrai(envoi && envoi.ok, 'l’envoi passe');
    srv.lectureLente = false;
    srv.lecturesLentes.splice(0).forEach(r => r());
    const r = await p;
    vrai(r && r.depasse && !r.adopted && !r.newer, 'la réponse d’avant l’envoi ne s’adopte pas');
    vrai(cs.aJour(), 'les repères restent ceux de l’envoi');
    store.state = etatSync(T2, { quotes: { lastRun: 'frais' }, positions: [{ id: 'saisie' }] });
    const suite = await cs.push();
    vrai(suite && suite.ok, 'la saisie suivante part sur la bonne base');
    eq(cs.status().conflict, null, 'sans conflit contre soi-même');
  });

  test('une saisie pendant la lecture : rien ne s’applique, la saisie partira', async () => {
    const { srv, store, cs } = await appareilAligne();
    srv.lectureLente = true;
    const p = cs.relireAuRetour(100000);
    await calme();
    store.state = etatSync(T2, { positions: [{ id: 'saisie' }] });
    srv.lectureLente = false;
    srv.lecturesLentes.splice(0).forEach(r => r());
    const r = await p;
    vrai(r && r.depasse, 'la lecture est caduque');
    const envoi = await cs.push();
    vrai(envoi && envoi.ok, 'et la saisie part normalement');
  });

  test('hors ligne au retour : la lecture manquée n’est pas un envoi refusé', async () => {
    const { srv, cs } = await appareilAligne();
    srv.lecturesEnPanne = 1;
    const r = await cs.relireAuRetour(100000);
    vrai(r && r.error, 'la lecture échoue');
    eq(cs.status().error, null, 'aucune erreur annoncée');
  });

  test('une lecture du retour qui aboutit efface l’erreur laissée par l’ouverture', async () => {
    const { srv, st, store } = await appareilAligne();
    /* L'application rouverte hors ligne : meme stockage, meme etat, et la
       lecture du demarrage echoue. */
    const cs = BacASable.charger({ srv, st, store });
    srv.lecturesEnPanne = 1;
    await cs.init();
    vrai(!!cs.status().error, 'l’ouverture hors ligne laisse une erreur');
    vrai(cs.aJour(), 'mais rien n’attend ici');
    const r = await cs.relireAuRetour(100000);
    vrai(r && !r.error, 'le réseau revenu, la relecture aboutit');
    eq(cs.status().error, null, 'et l’erreur s’efface');
  });

  test('le cloud vidé pendant que la page est ouverte : l’état d’ici repart', async () => {
    const { srv, cs } = await appareilAligne();
    srv.corps = null;
    const r = await cs.relireAuRetour(100000);
    vrai(r && r.empty, 'rien en ligne');
    const envoi = await cs.push();
    vrai(envoi && envoi.ok, 'l’envoi ne se croit pas inutile');
    eq(srv.puts, 1, 'l’état d’ici est de nouveau en ligne');
  });

  test('l’application applique le verdict du retour comme au chargement', () => {
    const src = lireSource('assets/app.js');
    vrai(/if \(CloudSync\.reprendre\(\)\) return;\s*const relue = CloudSync\.relireAuRetour\(\);/.test(src),
      'au retour : envoyer ce qui attend, sinon relire');
    vrai(/await brancherCloud\(await relue\)/.test(src), 'le verdict passe par brancherCloud, comme au chargement');
    vrai(/if \(document\.hidden\) CloudSync\.flushOnUnload\(\);\s*else revenir\(\);/.test(src),
      'le retour au premier plan relit');
    vrai(/if \(e\.persisted\) revenir\(\);/.test(src), 'la page restaurée du cache aussi');
  });
});

suite('Un cours qui change de devise prend son propre change', () => {
  function chargerQuotes(repondre) {
    const appels = [];
    const enregistrements = [];
    const fetch = async url => {
      appels.push(url);
      const symboles = decodeURIComponent(String(url).split('symbols=')[1] || '').split(',');
      const table = repondre(symboles, appels.length);
      if (!table) return { ok: false, status: 502, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ quotes: symboles.map(s => table[s] || { error: 'inconnu' }) }) };
    };
    const store = { get state() { return Store.state; }, save(o) { enregistrements.push(o); } };
    const Q = new Function('Store', 'fetch', 'location', lireSource('assets/quotes.js') + '\nreturn Quotes;')(
      store, fetch, { protocol: 'http:' });
    return { Q, appels, enregistrements };
  }
  const etf = () => Store.state.positions.find(p => p.id === 'p_etf');

  test('une devise nouvelle demande sa paire dans une seconde requête', async () => {
    Fixture.poser(s => { s.quotes = { fxBase: 'EUR' }; });
    const { Q, appels } = chargerQuotes((symboles, n) => n === 1
      ? { IWDA: { price: 100, currency: 'USD' }, GOLD: { price: 76, currency: 'EUR' } }
      : { 'EURUSD=X': { price: 1.25 } });
    await Q.refresh();
    eq(appels.length, 2, 'deux requêtes');
    vrai(/EURUSD%3DX|EURUSD=X/.test(appels[1]), 'la seconde demande EURUSD');
    eq(etf().currency, 'USD', 'la ligne passe en dollars');
    eq(etf().fx, 0.8, 'avec le change du dollar');
    eq(etf().price, 100, 'et son cours');
    Fixture.poser();
  });

  test('change indisponible : la ligne n’est pas touchée, et le dit', async () => {
    Fixture.poser(s => { s.quotes = { fxBase: 'EUR' }; });
    const { Q } = chargerQuotes((symboles, n) => n === 1
      ? { IWDA: { price: 100, currency: 'USD' }, GOLD: { price: 76, currency: 'EUR' } } : null);
    const r = await Q.refresh();
    eq(etf().currency, 'EUR', 'devise inchangée');
    eq(etf().price, 90, 'cours inchangé');
    eq(etf().fx, 1, 'change inchangé');
    const err = r.changes.find(c => c.symbol === 'IWDA');
    eq(err && err.error, trad('Change {c} indisponible').replace('{c}', 'USD'), 'l’erreur nomme la devise');
    eq(Store.state.positions.find(p => p.id === 'p_or').price, 76, 'les autres lignes avancent');
    Fixture.poser();
  });

  test('devise inchangée sans change du jour : l’ancien taux reste, s’il vaut quelque chose', async () => {
    Fixture.poser(s => {
      s.quotes = { fxBase: 'EUR' };
      const p = s.positions.find(x => x.id === 'p_etf'); p.currency = 'USD'; p.fx = 0.9; p.fxBase = 'EUR';
    });
    const { Q } = chargerQuotes((symboles, n) => n === 1 ? { IWDA: { price: 101, currency: 'USD' }, GOLD: { price: 76 } } : null);
    await Q.refresh();
    eq(etf().fx, 0.9, 'l’ancien taux sert');
    eq(etf().price, 101, 'et le cours avance');
    Fixture.poser(s => {
      s.quotes = { fxBase: 'EUR' };
      const p = s.positions.find(x => x.id === 'p_etf'); p.currency = 'USD'; p.fx = 0; p.fxBase = 'EUR';
    });
    const { Q: Q2 } = chargerQuotes((symboles, n) => n === 1 ? { IWDA: { price: 101, currency: 'USD' }, GOLD: { price: 76 } } : null);
    await Q2.refresh();
    eq(etf().price, 90, 'un ancien taux nul ne sert pas : la ligne reste');
    Fixture.poser();
  });

  test('devise du profil changée : l’ancien taux ne vaut plus, même au passage suivant', async () => {
    Fixture.poser(s => {
      s.meta.devise = 'USD';
      s.quotes = { fxBase: 'EUR' };
      const p = s.positions.find(x => x.id === 'p_etf'); p.currency = 'GBP'; p.fx = 1.15;
    });
    for (const passage of [1, 2]) {
      const { Q } = chargerQuotes((symboles, n) => n === 1 ? { IWDA: { price: 7, currency: 'GBP' }, GOLD: { price: 80, currency: 'USD' } } : null);
      const r = await Q.refresh();
      eq(etf().fx, 1.15, `passage ${passage} : la ligne n’est pas touchée`);
      eq(etf().price, 90, `passage ${passage} : ni son cours`);
      vrai(r.changes.some(c => c.symbol === 'IWDA' && c.error), `passage ${passage} : et elle le dit`);
    }
    eq(Store.state.quotes.fxBase, 'USD', 'la marque globale a pourtant suivi le profil');
    vrai(!etf().fxBase, 'la ligne, elle, n’a pas de taux de provenance connue');
    Fixture.poser();
  });

  test('un taux sans provenance ne sert pas, même sous une marque globale à jour', async () => {
    /* Un etat stocke peut porter un taux garde d'une autre devise, une marque
       globale a jour, et aucune marque de ligne : ce taux-la n'a pas de
       provenance. */
    Fixture.poser(s => {
      s.quotes = { fxBase: 'EUR' };
      const p = s.positions.find(x => x.id === 'p_etf'); p.currency = 'USD'; p.fx = 1.17;
    });
    const { Q } = chargerQuotes((symboles, n) => n === 1 ? { IWDA: { price: 101, currency: 'USD' }, GOLD: { price: 76 } } : null);
    const r = await Q.refresh();
    eq(etf().price, 90, 'la ligne attend son change');
    eq(etf().fx, 1.17, 'son taux n’est pas réutilisé');
    vrai(r.changes.some(c => c.symbol === 'IWDA' && c.error), 'et elle le dit');
    Fixture.poser();
  });
});


suite('Le relais du connecteur, côté application', () => {
  /* Le serveur reconnait un appareil qui a deja la version ecrite par le
     connecteur MCP, quand son lieu du reseau ne voit encore que l'ancienne :
     la lecture dit donc la version qu'on a. */
  test('la lecture dit la version qu’on a', async () => {
    const srv = BacASable.serveur(etatSync(T1));
    const urls = [];
    const f = srv.fetch;
    srv.fetch = (url, init) => { urls.push(url); return f(url, init); };
    const cs = BacASable.charger({ srv, st: BacASable.stockage(), store: { state: etatSync(T1) } });
    await cs.init();
    eq(urls.filter(u => u.startsWith('/api/state'))[0], '/api/state', 'au premier contact, aucune révision connue');
    await cs.pull();
    eq(urls.at(-1), '/api/state?connu=' + encodeURIComponent(T1), 'ensuite, la révision lue part avec la lecture');
  });

  test('la version jointe à un refus se lit telle quelle', async () => {
    const { cs } = await appareilAligne();
    const texte = JSON.stringify(etatSync(T3, { note: 'du connecteur' }));
    const lu = cs.versionJointe({ error: 'conflit', suite: { texte, revision: 'r1-connecteur' } });
    eq(lu.revision, 'r1-connecteur', 'sa révision');
    eq(lu.texte, texte, 'son texte exact');
    eq(lu.donnees.note, 'du connecteur', 'ses données');
    eq(cs.versionJointe({ error: 'conflit', remoteRevision: 'r1-autre' }), null, 'un refus ordinaire ne joint rien');
    eq(cs.versionJointe({ suite: { texte: '{pas du json', revision: 'r1-x' } }), null, 'une pièce illisible est ignorée');
    eq(cs.versionJointe({ suite: { texte } }), null, 'une pièce sans révision aussi');
  });
});

/* --- L'espace que le connecteur a cree vide ---------------------------------
   Une personne qui branche son IA avant d'ouvrir l'application trouve un espace
   vide en ligne, marque `meta.creePar`. Les tests jouent sa rencontre avec ce
   que l'appareil porte deja. */
suite('L’espace créé vide par le connecteur ne remplace pas une saisie', () => {
  const vide = (at = T2) => ({ positions: [], monthly: [], meta: { savedAt: at, creePar: 'connecteur' } });
  const saisie = at => etatSync(at, { positions: [{ id: 'ici' }] });
  const appareil = (srv, etat, reperes = {}, st = BacASable.stockage()) => {
    for (const [k, v] of Object.entries(reperes)) st.setItem('wealth-dashboard:' + k, v);
    const store = { state: etat };
    const cs = BacASable.charger({ srv, st, store });
    /* Le geste de l'application sur un envoi refuse. */
    const repris = [];
    cs.setOnConflit(async () => {
      const lu = await cs.pull();
      if (cs.passerDevant(lu)) { await cs.push(); return; }
      repris.push(lu);
    });
    return { cs, store, st, repris };
  };
  const enLigne = srv => JSON.parse(srv.corps);

  test('un navigateur neuf le prend, sans question', async () => {
    const srv = BacASable.serveur(vide());
    const { cs } = appareil(srv, { positions: [], monthly: [], meta: {} });
    const r = await cs.init();
    vrai(r.adopted && !r.newer, 'rien à perdre ici');
    eq(srv.puts, 0, 'rien n’est écrit');
  });

  test('une saisie jamais envoyée part, sur la révision exacte de cet espace', async () => {
    for (const at of [T1, T2, T3]) {
      const srv = BacASable.serveur();
      srv.poser(vide());
      const { cs } = appareil(srv, saisie(at));
      const r = await cs.init();
      vrai(r.aEnvoyer && !r.newer && !r.adopted, `saisie du ${at} : à envoyer`);
      vrai((await cs.push()).ok, 'acceptée sans « Imposer »');
      eq(enLigne(srv).positions[0].id, 'ici', 'la saisie est en ligne');
      eq(srv.refus, 0, 'au premier essai');
      vrai(cs.aJour(), 'et l’appareil est à jour');
    }
  });

  test('créé pendant le premier envoi : le refus se règle par un second envoi', async () => {
    const srv = BacASable.serveur();
    const { cs, repris } = appareil(srv, saisie(T1));
    vrai((await cs.init()).empty, 'rien en ligne à l’ouverture');
    srv.poser(vide());
    vrai((await cs.push()).conflict, 'l’espace est arrivé entre-temps');
    for (let n = 0; n < 5; n++) await calme();
    eq(enLigne(srv).positions[0].id, 'ici', 'la saisie est en ligne');
    eq(srv.refus, 1, 'un seul refus');
    eq(repris.length, 0, 'et rien n’a été repris par-dessus');
    eq(cs.status().conflict, null, 'le conflit est clos');
  });

  test('rempli par l’IA entre la lecture et l’envoi : l’arbitrage ordinaire reprend', async () => {
    const srv = BacASable.serveur();
    srv.poser(vide());
    const { cs, repris } = appareil(srv, saisie(T1));
    vrai((await cs.init()).aEnvoyer, 'vide à la lecture');
    srv.poser(etatSync(T3, { positions: [{ id: 'par-l-ia' }] }));
    vrai((await cs.push()).conflict, 'refusé');
    for (let n = 0; n < 5; n++) await calme();
    eq(enLigne(srv).positions[0].id, 'par-l-ia', 'ce que l’IA a écrit reste');
    eq(repris.length, 1, 'et l’application le prend, avec sa sauvegarde');
    eq(srv.puts, 0, 'rien n’a forcé le passage');
  });

  test('déjà rempli par l’IA : la version en ligne, comme avant', async () => {
    const srv = BacASable.serveur(etatSync(T2, { positions: [{ id: 'par-l-ia' }] }));
    const { cs } = appareil(srv, saisie(T3));
    vrai((await cs.init()).newer, 'sans marque, la règle du détenteur');
  });

  test('ni un état déjà synchronisé, ni un état suspendu, ni un exemple ne passe devant', async () => {
    const srv = BacASable.serveur();
    srv.poser(vide());
    const synchro = appareil(srv, saisie(T1), { 'synced-at': T1, 'synced-rev': 'r-ancienne' });
    vrai((await synchro.cs.init()).adopted, 'ce qui était en ligne a été effacé : c’était une décision');
    const suspendu = appareil(srv, saisie(T1));
    suspendu.store.envoiSuspendu = true;
    vrai((await suspendu.cs.init()).adopted, 'un état suspendu ne porte que la graine');
    vrai(!suspendu.cs.passerDevant(await suspendu.cs.pull()), 'à l’envoi non plus');
    const vierge = appareil(srv, vide(T1));
    vrai((await vierge.cs.init()).newer, 'un espace vide ne passe pas devant un autre');
    if (exempleDisponible()) {
      const exemple = appareil(srv, { ...saisie(T1), seedVersion: SEED_VERSION });
      vrai((await exemple.cs.init()).newer, 'un exemple n’est pas une saisie');
    }
    eq(srv.puts, 0, 'rien n’est écrit');
  });

  test('deux onglets sur le même espace vide : le second n’écrase pas le premier', async () => {
    const srv = BacASable.serveur();
    srv.poser(vide());
    const st = BacASable.stockage();
    const a = appareil(srv, saisie(T1), {}, st);
    const b = appareil(srv, etatSync(T1, { positions: [{ id: 'autre-onglet' }] }), {}, st);
    vrai((await a.cs.init()).aEnvoyer && (await b.cs.init()).aEnvoyer, 'les deux ont lu l’espace vide');
    vrai((await b.cs.push()).ok, 'le premier envoi passe');
    vrai((await a.cs.push()).conflict, 'l’autre est refusé');
    for (let n = 0; n < 5; n++) await calme();
    eq(enLigne(srv).positions[0].id, 'autre-onglet', 'le premier envoi reste en ligne');
    eq(a.repris.length, 1, 'et l’autre onglet reprend la version en ligne');
  });

  test('une lecture en retard ne fait pas boucler les envois', async () => {
    /* La lecture rend toujours l'espace vide, l'ecriture trouve toujours une
       autre revision : un second envoi, puis l'arbitrage ordinaire. */
    const srv = BacASable.serveur();
    const { cs, repris } = appareil(srv, saisie(T1));
    vrai((await cs.init()).empty, 'rien en ligne à l’ouverture');
    srv.poser(vide());
    const ecrire = srv.ecrire;
    srv.ecrire = (url, corps) => { srv.poser(vide()); return ecrire(url, corps); };
    vrai((await cs.push()).conflict, 'refusé');
    for (let n = 0; n < 30; n++) await calme();
    eq(srv.refus, 2, 'le premier envoi et un seul autre');
    eq(repris.length, 1, 'puis la version en ligne, avec sa sauvegarde');
  });

  test('un stockage local plein ne fait ni boucler, ni perdre la saisie', async () => {
    const srv = BacASable.serveur();
    const plein = { getItem: () => null, setItem() { throw new Error('plein'); }, removeItem() {} };
    const { cs, repris } = appareil(srv, saisie(T1), {}, plein);
    vrai((await cs.init()).empty, 'rien en ligne à l’ouverture');
    srv.poser(vide());
    vrai((await cs.push()).conflict, 'refusé');
    for (let n = 0; n < 30; n++) await calme();
    eq(srv.refus, 1, 'un seul refus');
    eq(enLigne(srv).positions[0].id, 'ici', 'la saisie est en ligne');
    eq(repris.length, 0, 'et rien n’a été repris par-dessus');
  });

  test('l’application essaie de passer devant avant de prendre la version en ligne', () => {
    const app = lireSource('assets/app.js');
    const i = app.indexOf('CloudSync.setOnConflit(');
    const bloc = app.slice(i, app.indexOf('\n  });', i));
    const devant = bloc.indexOf('CloudSync.passerDevant(lu)'), prendre = bloc.indexOf('prendreVersionEnLigne(');
    vrai(devant > 0 && devant < prendre, 'passerDevant() vient d’abord');
  });
});

finDePartieDeTests('tests/39-synchronisation.tests.js');
