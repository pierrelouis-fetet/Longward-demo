partieDeTests('tests/42-courbe-marches.tests.js');
/* ------------------------------------------------------------------
   La courbe de l'ecran Marches : la valeur des comptes de marche, releve par
   releve, qui finit sur le total ecrit au-dessus d'elle. Montants fictifs.
   ------------------------------------------------------------------ */
suite('La courbe du portefeuille finit sur son total', () => {
  const JOUR = '2026-03-15';
  const releve = (date, v) => ({ date, comment: '', v });
  const FEVRIER = { c_courant: 3100, c_livret: 2000, c_pea: 10800, c_cto: 760, c_immo: 120000, c_pe: 2000 };

  test('un relevé vaut la somme de ses comptes de marché, et de rien d’autre', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-28', FEVRIER)); });
    pres(valeurMarchesDuReleve(Store.state.monthly[0]), 10500 + 750, 'janvier : le PEA et le CTO');
    pres(valeurMarchesDuReleve(Store.state.monthly[1]), 10800 + 760, 'février : les mêmes deux comptes');
  });

  test('la série suit tous les relevés et finit sur le grand chiffre', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-28', FEVRIER)); });
    const jour = marchesDuJour();
    vrai(jour.comparable, 'tout le cash à investir vit chez le courtier : le jour se compare aux relevés');
    pres(jour.valeur, stockTotals().balance, 'la valeur des comptes de marché est le total affiché');
    const pts = pointsMarches(JOUR);
    eq(pts.length, 3, 'deux relevés et le jour');
    pres(pts[0].valeur, 11250, 'janvier');
    pres(pts[1].valeur, 11560, 'février');
    pres(pts[2].valeur, stockTotals().balance, 'le dernier point est le total de la carte');
    eq(pts[2].jour, JOUR, 'posé au jour');
    eq(pts[2].label, trad('Auj.'), 'et nommé comme celui de l’aperçu');
    eq(pointsMarches('2026-02-10').length, 2, 'un relevé daté après le jour n’y entre pas');
  });

  test('un compte archivé et une ancienne colonne de cash comptent dans leur mois', () => {
    Fixture.poser(s => {
      s.comptes.push({ id: 'c_ancien', etabId: 'e_courtier', type: 'cto', statut: 'archive',
                       libelle: 'Ancien CTO', court: 'Ancien CTO', cash: [], lignes: [] });
      s.accounts.push({ id: 'x_cash_courtier', label: 'Cash courtier', group: 'bourse', type: 'cto' });
      s.accounts.push({ id: 'x_cash_banque', label: 'Cash banque', group: 'cash', type: 'courant' });
      s.monthly[0].v.c_ancien = 300;
      s.monthly[0].v.x_cash_courtier = 40;
      s.monthly[0].v.x_cash_banque = 7;
    });
    pres(valeurMarchesDuReleve(Store.state.monthly[0]), 11250 + 300 + 40,
      'le compte archivé et la colonne du courtier, pas celle de la banque');
    vrai(marchesDuJour().comparable, 'un compte archivé ne pèse pas sur le jour');
    pres(marchesDuJour().valeur, stockTotals().balance, 'et le jour reste le total affiché');
  });

  test('absent n’est pas zéro', () => {
    Fixture.poser();
    eq(valeurMarchesDuReleve(releve('2026-02-28', { c_courant: 3000, c_livret: 2000 })), null,
      'un relevé qui ne parle que de la banque ne dit rien des marchés');
    eq(valeurMarchesDuReleve(releve('2026-02-28', { c_livret: 2000, c_pea: null, c_cto: '' })), null,
      'null et la chaîne vide comptent pour absents, même à côté d’un livret renseigné');
    eq(valeurMarchesDuReleve(releve('2026-02-28', { c_pea: 0, c_cto: 0 })), 0, 'un zéro déclaré est un zéro');
    eq(valeurMarchesDuReleve(releve('2026-02-28', { c_pea: '', c_cto: 760 })), 760,
      'un compte renseigné suffit, l’autre ne compte pas pour zéro déclaré mais pour rien');
    eq(valeurMarchesDuReleve({ date: '2026-02-28' }), null, 'un relevé sans montants non plus');

    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-28', { c_courant: 3000, c_pea: null, c_cto: '' }));
      s.monthly.push(releve('2026-03-01', { c_courant: 3000, c_pea: 0, c_cto: 0 }));
    });
    const pts = pointsMarches(JOUR);
    eq(pts.length, 3, 'le relevé muet est sauté, le relevé à zéro est gardé');
    eq(pts[1].valeur, 0, 'et il vaut zéro');
    eq(pts[1].jour, '2026-03-01', 'à sa date');
  });

  test('du cash à investir sur un livret : pas de série', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    vrai(!marchesDuJour().comparable, 'le total du jour compte un cash que les relevés rangent à la banque');
    eq(pointsMarches(JOUR).length, 0, 'aucune série');
    eq(courbeMarches(JOUR).etat, 'vide', 'donc aucune courbe');
  });

  test('du cash de précaution chez le courtier : pas de série', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_pea').cash.push({ montant: 500, affectation: 'precaution' });
    });
    vrai(!marchesDuJour().comparable, 'les relevés du compte portent un cash que le total du jour laisse dehors');
    eq(pointsMarches(JOUR).length, 0, 'aucune série');
  });

  test('deux écarts qui se compensent ne passent pas pour une égalité', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
      s.comptes.find(c => c.id === 'c_pea').cash.push({ montant: 500, affectation: 'precaution' });
    });
    const jour = marchesDuJour();
    pres(jour.valeur, jour.total, 'les deux totaux tombent au même centime');
    vrai(!jour.comparable, 'et le jour ne se compare pourtant pas aux relevés');
    eq(pointsMarches(JOUR).length, 0, 'aucune série');
  });

  test('sans affectation fautive, l’égalité des totaux garde seule', () => {
    /* Un titre reste sur un compte archive : le total du jour le compte, la
       valeur des comptes ouverts non, et aucune affectation de cash ne le
       dit. Seule la derniere garde retire la serie. */
    Fixture.poser(s => {
      s.comptes.push({ id: 'c_ancien', etabId: 'e_courtier', type: 'cto', statut: 'archive',
                       libelle: 'Ancien CTO', court: 'Ancien CTO', cash: [], lignes: [] });
      s.positions.push({ ...s.positions[0], id: 'p_restee', account: 'c_ancien', qty: 2 });
    });
    const jour = marchesDuJour();
    pres(jour.total - jour.valeur, 2 * 90, 'l’écart est la valeur du titre resté sur le compte archivé');
    vrai(!jour.comparable, 'le jour ne se compare pas aux relevés');
    eq(pointsMarches(JOUR).length, 0, 'aucune série');
    eq(courbeMarches(JOUR).etat, 'vide', 'donc aucune courbe');
  });

  test('un cash à zéro, quelle que soit son affectation, ne retire pas la courbe', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 0, affectation: 'investir' });
      s.comptes.find(c => c.id === 'c_cto').cash.push({ montant: 0, affectation: 'courant' });
    });
    vrai(marchesDuJour().comparable, 'une case vide ne change aucun périmètre');
  });

  test('sur la graine, la courbe finit au centime sur la valeur du portefeuille', () => {
    Store.state = structuredClone(SEED);
    Store.migrate();
    refreshAccounts();
    const pts = courbeMarches().points;
    /* La beta et l'arbre prive n'ont pas de `SEED_VERSION` : leur graine est
       vide ou n'est pas une demonstration, et rien n'y promet une courbe. Ce
       qui s'y trace finit quand meme sur le total. */
    if (typeof SEED_VERSION === 'undefined') {
      vrai(pts.length === 0 || pts.length >= 2, 'aucune courbe, ou une courbe entière');
      if (pts.length) pres(pts.at(-1).valeur, stockTotals().balance, 'son dernier point est le total affiché');
      return;
    }
    vrai(pts.length >= 2, 'la démonstration montre la courbe');
    pres(pts.at(-1).valeur, stockTotals().balance, 'son dernier point est le total affiché');
    const premier = Store.state.monthly.find(r => valeurMarchesDuReleve(r) != null);
    pres(pts[0].valeur, valeurMarchesDuReleve(premier), 'son premier point est le premier relevé qui parle des marchés');
    pres(pts[0].valeur, ACCOUNTS.filter(a => a.group === 'bourse')
      .reduce((s, a) => s + num(premier.v[a.id]), 0), 'colonnes de cash des courtiers comprises');
  });
});

/* ------------------------------------------------------------------
   La carte n'a pas de periode : une courbe, la valeur depuis le premier
   releve, et aucun chiffre sur elle. Montants fictifs.
   ------------------------------------------------------------------ */
suite('La carte du portefeuille n’a pas de période', () => {
  const JOUR = '2026-03-16';
  const TOTAL = 11250;
  const releve = (date, pea) => ({ date, comment: '', v: { c_courant: 3000, c_pea: pea, c_cto: 750 } });
  const ANCIENS = () => [releve('2024-06-30', 5000), releve('2025-11-30', 8000), releve('2025-12-31', 9000),
                         releve('2026-02-28', 10000)];

  test('la courbe prend tous les relevés, même anciens, et nomme son départ', () => {
    Fixture.poser(s => { s.monthly = ANCIENS(); });
    const cm = courbeMarches(JOUR);
    eq(cm.etat, 'trace', 'tracée');
    eq(cm.points.map(p => p.jour).join(','), `2024-06-30,2025-11-30,2025-12-31,2026-02-28,${JOUR}`,
      'tous les relevés, puis le jour');
    pres(cm.points[0].valeur, 5750, 'le tracé part du premier relevé');
    eq(cm.depuis, fmtMoisAn('2024-06-30'), 'qui nomme le départ');
    pres(cm.points.at(-1).valeur, TOTAL, 'le dernier point est le total');
    vrai(cm.points.every(p => Number.isFinite(p.t)), 'chaque point porte son instant');
    vrai(cm.points.every((p, i, l) => !i || p.t > l[i - 1].t), 'dans l’ordre du temps');
  });

  test('elle ne porte aucun chiffre, et ne choisit aucune période', () => {
    Fixture.poser(s => { s.monthly = ANCIENS(); });
    const cm = courbeMarches(JOUR);
    for (const champ of ['montant', 'pct', 'mesure', 'gain', 'periode', 'offertes', 'famille', 'requis'])
      vrai(!(champ in cm), `la courbe ne rend pas « ${champ} »`);
    eq(Object.keys(cm).sort().join(','), 'depuis,etat,points', 'seulement son état, son départ et ses points');
  });

  test('rien ne se trace sans durée ni périmètre commun', () => {
    Fixture.poser(s => { s.monthly = [releve('2026-02-28', 10000)]; s.monthly[0].v = { c_courant: 3000 }; });
    eq(courbeMarches(JOUR).etat, 'vide', 'un relevé muet sur les marchés ne fait pas de départ');
    eq(courbeMarches(JOUR).points.length, 0, 'et aucun point ne sort');
    eq(courbeMarches(JOUR).depuis, null, 'ni aucun départ');
    Fixture.poser(s => { s.monthly = []; });
    eq(courbeMarches(JOUR).etat, 'vide', 'sans relevé, le jour seul ne trace rien');
    Fixture.poser();
    eq(courbeMarches('2026-01-31').etat, 'vide', 'au jour du seul relevé, deux points sans durée');
    eq(courbeMarches(JOUR).points.length, 2, 'le lendemain, un relevé et le jour');
    Fixture.poser(s => { s.monthly.push(releve('2026-09-30', 12000)); });
    eq(courbeMarches(JOUR).points.length, 2, 'un relevé daté après le jour n’y entre pas');
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    eq(courbeMarches(JOUR).etat, 'vide', 'un jour qui ne se compare pas aux relevés : aucune courbe');
  });

  test('la carte et le montage lisent la même courbe, et rien ne choisit de période', () => {
    const vue = lireSource('assets/app-03-positions.js') || '';
    vrai(vue, 'la vue doit être lisible pour ce contrôle');
    eq((vue.match(/= courbeMarches\(/g) || []).length, 1, 'la courbe se calcule à un seul endroit de la vue');
    vrai(/const cm = courbeMarches\(\);/.test(vue) && /const courbes = courbesMarches\(cm, gain\);/.test(vue)
      && /courbeMarchesRendue = vue\.montre === 'valeur' \? cm : null;/.test(vue),
      'au rendu, et elle se garde quand c’est elle que la carte montre');
    const debut = vue.indexOf('function mountPositions()');
    vrai(debut >= 0, 'le montage se lit');
    const montage = vue.slice(debut);
    vrai(/const cm = courbeMarchesRendue;/.test(montage) && !/= courbeMarches\(/.test(montage),
      'le montage trace ce qui a été rendu, sans recalcul');
    const app = lireSource('assets/app.js') || '';
    vrai(app, 'l’application doit être lisible pour ce contrôle');
    for (const reste of ['periode-marches', 'periodeMarches', 'ptf-periodes', 'demanderHistoriqueMarches',
                         'Quotes.historique'])
      vrai(!app.includes(reste), `plus rien ne choisit de période : ${reste}`);
    const cotations = lireSource('assets/quotes.js') || '';
    vrai(cotations, 'la passerelle des cours doit être lisible pour ce contrôle');
    vrai(!cotations.includes('/api/history'), 'et plus rien ne demande un historique de cours');
  });
});

finDePartieDeTests('tests/42-courbe-marches.tests.js');
