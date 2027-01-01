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

  test('la série suit les relevés de la fenêtre et finit sur le grand chiffre', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-28', FEVRIER)); });
    const jour = marchesDuJour();
    vrai(jour.comparable, 'tout le cash à investir vit chez le courtier : le jour se compare aux relevés');
    pres(jour.valeur, stockTotals().balance, 'la valeur des comptes de marché est le total affiché');
    const pts = pointsMarchesAn('2026-01-31', JOUR);
    eq(pts.length, 3, 'deux relevés et le jour');
    pres(pts[0].valeur, 11250, 'janvier');
    pres(pts[1].valeur, 11560, 'février');
    pres(pts[2].valeur, stockTotals().balance, 'le dernier point est le total de la carte');
    eq(pts[2].jour, JOUR, 'posé au jour');
    eq(pts[2].label, trad('Auj.'), 'et nommé comme celui de l’aperçu');
    eq(pointsMarchesAn('2026-02-01', JOUR).length, 2, 'un relevé d’avant la fenêtre n’y entre pas');
    eq(pointsMarchesAn('2026-01-31', '2026-02-10').length, 2, 'ni un relevé daté après le jour');
    eq(pointsMarchesAn(null, JOUR).length, 0, 'sans fenêtre, aucune série');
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
    const pts = pointsMarchesAn('2026-01-31', JOUR);
    eq(pts.length, 3, 'le relevé muet est sauté, le relevé à zéro est gardé');
    eq(pts[1].valeur, 0, 'et il vaut zéro');
    eq(pts[1].jour, '2026-03-01', 'à sa date');
  });

  test('du cash à investir sur un livret : pas de série', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    vrai(!marchesDuJour().comparable, 'le total du jour compte un cash que les relevés rangent à la banque');
    eq(pointsMarchesAn('2026-01-31', JOUR).length, 0, 'aucune série');
    eq(pointsCourbeMarches(JOUR).length, 0, 'donc aucune courbe');
  });

  test('du cash de précaution chez le courtier : pas de série', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_pea').cash.push({ montant: 500, affectation: 'precaution' });
    });
    vrai(!marchesDuJour().comparable, 'les relevés du compte portent un cash que le total du jour laisse dehors');
    eq(pointsMarchesAn('2026-01-31', JOUR).length, 0, 'aucune série');
  });

  test('deux écarts qui se compensent ne passent pas pour une égalité', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
      s.comptes.find(c => c.id === 'c_pea').cash.push({ montant: 500, affectation: 'precaution' });
    });
    const jour = marchesDuJour();
    pres(jour.valeur, jour.total, 'les deux totaux tombent au même centime');
    vrai(!jour.comparable, 'et le jour ne se compare pourtant pas aux relevés');
    eq(pointsMarchesAn('2026-01-31', JOUR).length, 0, 'aucune série');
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
    eq(pointsMarchesAn('2026-01-31', JOUR).length, 0, 'aucune série');
    eq(pointsCourbeMarches(JOUR).length, 0, 'donc aucune courbe');
  });

  test('un cash à zéro, quelle que soit son affectation, ne retire pas la courbe', () => {
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 0, affectation: 'investir' });
      s.comptes.find(c => c.id === 'c_cto').cash.push({ montant: 0, affectation: 'courant' });
    });
    vrai(marchesDuJour().comparable, 'une case vide ne change aucun périmètre');
  });

  test('la courbe de la carte prend la fenêtre de l’aperçu, ou rien', () => {
    Fixture.poser();
    const v = variationAn(JOUR, true);
    eq(v.depuis, '2026-01-31', 'la fenêtre est celle du héros de l’aperçu');
    const pts = pointsCourbeMarches(JOUR);
    eq(pts.length, 2, 'un relevé et le jour');
    eq(pts.map(p => p.jour).join(','), pointsAn(v.depuis, true, JOUR).map(p => p.jour).join(','),
      'les mêmes jours que la courbe du patrimoine');

    eq(pointsCourbeMarches('2026-01-31').length, 0, 'au jour du seul relevé, pas de fenêtre donc pas de courbe');
    Fixture.poser(s => { s.monthly = []; });
    eq(pointsCourbeMarches(JOUR).length, 0, 'sans relevé non plus');
    Fixture.poser(s => { s.monthly[0].v = { c_courant: 3000, c_livret: 2000 }; });
    eq(pointsCourbeMarches(JOUR).length, 0, 'un seul point, celui du jour, ne trace rien');
  });

  test('sur la graine, la courbe finit au centime sur la valeur du portefeuille', () => {
    Store.state = structuredClone(SEED);
    Store.migrate();
    refreshAccounts();
    const pts = pointsCourbeMarches();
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
    const v = variationAn(todayISO(), true);
    const premier = Store.state.monthly.find(r => String(r.date) >= String(v.depuis)
      && valeurMarchesDuReleve(r) != null);
    pres(pts[0].valeur, valeurMarchesDuReleve(premier), 'son premier point est le premier relevé de la fenêtre');
    pres(pts[0].valeur, ACCOUNTS.filter(a => a.group === 'bourse')
      .reduce((s, a) => s + num(premier.v[a.id]), 0), 'colonnes de cash des courtiers comprises');
  });
});

finDePartieDeTests('tests/42-courbe-marches.tests.js');
