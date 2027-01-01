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

/* ------------------------------------------------------------------
   Les periodes de la courbe. Deux familles : les releves (YTD, 1 an, Max) et
   les cours (1 j, 1 sem, 1 mois), ou les lignes du jour sont rejouees aux
   cours passes. Un lundi a 15 h, heure locale ; cours et montants fictifs.
   ------------------------------------------------------------------ */
suite('Les périodes de la courbe de Marchés', () => {
  const JOUR = '2026-03-16';
  const quand = (a, m, j, h = 0, min = 0) => new Date(a, m - 1, j, h, min).getTime();
  const sec = (...d) => Math.floor(quand(...d) / 1000);
  const MAINTENANT = quand(2026, 3, 16, 15, 0);
  const COTE = sec(2026, 3, 16, 14, 55);
  const TOTAL = 11250;
  /* Un lecteur d'historique qui a tout, et qui compte ses appels. */
  const memoire = (series, complet = true) => {
    const lire = (periode, symboles) => {
      lire.appels.push({ periode, symboles });
      return { complet, series, generation: 3 };
    };
    lire.appels = [];
    return lire;
  };
  const coter = (s, prix = {}) => {
    for (const p of s.positions) {
      p.quoteTime = COTE;
      if (prix[p.symbol] != null) p.prevClose = prix[p.symbol];
    }
  };
  const a = (cm, t) => {
    const p = cm.points.find(x => x.t === t);
    return p ? p.valeur : null;
  };
  const MOIS = () => ({
    IWDA: { devise: 'EUR', points: [
      [sec(2026, 3, 13, 17, 35), 88], [sec(2026, 2, 13, 17, 35), 80], [sec(2026, 2, 17, 17, 35), 82],
      [sec(2026, 2, 17, 17, 35), 82], [sec(2026, 2, 20, 17, 35), null], [sec(2026, 2, 21, 17, 35), NaN],
      [sec(2026, 3, 16, 14, 58), 999], [sec(2026, 3, 17, 17, 35), 999], 'bruit'] },
    GOLD: { devise: 'EUR', points: [[sec(2026, 2, 10, 17, 35), 70], [sec(2026, 3, 2, 17, 35), 72]] },
  });

  test('les bornes partent de minuit local, et un mois plus court ramène au dernier jour', () => {
    eq(debutPeriodeCours('1j', MAINTENANT), quand(2026, 3, 16), 'le jour part de minuit');
    eq(debutPeriodeCours('1s', MAINTENANT), quand(2026, 3, 9), 'la semaine, du même jour sept jours plus tôt');
    eq(debutPeriodeCours('1m', MAINTENANT), quand(2026, 2, 16), 'le mois, du même quantième');
    eq(debutPeriodeCours('1m', quand(2026, 3, 31, 9)), quand(2026, 2, 28), 'le 31 mars part du 28 février');
    eq(debutPeriodeCours('1m', quand(2028, 3, 31, 9)), quand(2028, 2, 29), 'et du 29 une année bissextile');
    eq(debutPeriodeCours('1m', quand(2026, 1, 15, 9)), quand(2025, 12, 15), 'janvier remonte à décembre');
    eq(debutPeriodeCours('1j', quand(2026, 3, 16)), quand(2026, 3, 16), 'à minuit pile, le jour commence');
    eq(debutPeriodeCours('1s', quand(2026, 3, 30, 12)), quand(2026, 3, 23), 'un changement d’heure ne décale pas minuit');
  });

  test('un mois : chaque point vaut le socle plus les lignes rejouées, et finit sur le total', () => {
    Fixture.poser(s => coter(s));
    const lire = memoire(MOIS());
    const cm = courbeMarches('1m', MAINTENANT, lire);
    eq(cm.etat, 'trace', 'la courbe se trace');
    eq(cm.famille, 'cours', 'sur les cours');
    eq(lire.appels.length, 1, 'l’historique se lit une fois');
    eq(lire.appels[0].symboles.join(','), 'IWDA,GOLD', 'pour les symboles des lignes cotées');
    eq(cm.requis.join(','), 'IWDA,GOLD', 'que le résultat nomme');
    eq(cm.generation, 3, 'avec la génération de la mémoire lue');
    pres(stockTotals().balance, TOTAL, 'le total de la carte');
    pres(cm.points[0].valeur, 1500 + 100 * 80 + 10 * 70,
      'au départ : le cash, et chaque ligne à sa dernière barre d’avant la borne');
    eq(cm.points[0].t, quand(2026, 2, 16), 'posé à la borne');
    pres(a(cm, quand(2026, 2, 17, 17, 35)), 1500 + 100 * 82 + 10 * 70, 'une ligne bouge, l’autre reporte son cours');
    pres(a(cm, quand(2026, 3, 2, 17, 35)), 1500 + 100 * 82 + 10 * 72, 'et inversement');
    pres(a(cm, quand(2026, 3, 13, 17, 35)), 1500 + 100 * 88 + 10 * 72, 'une barre rendue en désordre est à sa place');
    eq(a(cm, quand(2026, 2, 20, 17, 35)), null, 'une clôture absente ne fait pas de point');
    eq(a(cm, quand(2026, 2, 21, 17, 35)), null, 'une clôture qui n’est pas un nombre non plus');
    eq(a(cm, quand(2026, 3, 16, 14, 58)), null, 'une barre d’après le cours en mémoire est ignorée');
    vrai(cm.points.every(p => p.t <= MAINTENANT), 'aucun point dans le futur');
    vrai(cm.points.every((p, i) => !i || p.t > cm.points[i - 1].t), 'les instants avancent, sans doublon');
    pres(a(cm, COTE * 1000), TOTAL, 'le cours en mémoire clôt le chemin, à son heure');
    pres(cm.points.at(-1).valeur, TOTAL, 'le dernier point est le total');
    eq(cm.points.at(-1).t, MAINTENANT, 'posé à maintenant');
    pres(cm.montant, TOTAL - 10200, 'le montant est l’écart entre les deux bouts');
    pres(cm.pct, (TOTAL - 10200) / 10200 * 100, 'rapporté au départ');
    eq(cm.sansHistorique, 0, 'aucune ligne laissée de côté');
  });

  test('quand rien ne cote, la courbe reste à plat, puis reprend', () => {
    Fixture.poser(s => coter(s));
    const cm = courbeMarches('1m', MAINTENANT, memoire(MOIS()));
    pres(a(cm, quand(2026, 2, 17)), 10200, 'jusqu’au jour de la première barre : encore le départ');
    pres(a(cm, quand(2026, 3, 2)), 1500 + 8200 + 700, 'deux semaines sans barre : un palier jusqu’au jour de la reprise');
    /* Le vendredi 13 a cloture, le lundi 16 cote a 14 h 55. Le mouvement du
       lundi part de minuit, et non de la veille a la meme heure. */
    const vendredi = 1500 + 8800 + 720;
    pres(a(cm, quand(2026, 3, 16)), vendredi, 'le week-end reste au niveau du vendredi, jusqu’à lundi minuit');
    vrai(cm.points.filter(p => p.t > quand(2026, 3, 13, 17, 35) && p.t <= quand(2026, 3, 16))
      .every(p => Math.abs(p.valeur - vendredi) < 0.005), 'samedi et dimanche, rien ne bouge');
    vrai(!cm.points.some(p => p.t >= quand(2026, 3, 14) && p.t < quand(2026, 3, 16)),
      'et la reprise ne commence pas le dimanche');
    /* Une periode qui commence un dimanche : la premiere cloture, le lundi a
       9 h, est a trente-trois heures de la borne, moins d'un pas et demi. */
    const avril = quand(2026, 4, 1, 15, 0);
    const dimanche = courbeMarches('1m', avril, memoire({ IWDA: { devise: 'EUR', points: [
      [sec(2026, 2, 27, 17, 35), 80], [sec(2026, 3, 2, 9, 0), 82]] }, GOLD: null }));
    eq(dimanche.points[0].t, quand(2026, 3, 1), 'la période part du dimanche 1er mars');
    pres(a(dimanche, quand(2026, 3, 2)), 1500 + 750 + 8000, 'et reste au départ jusqu’à lundi minuit');
    vrai(!dimanche.points.some(p => p.t > quand(2026, 3, 1) && p.t < quand(2026, 3, 2)), 'rien ne bouge le dimanche');
    const memeJour = courbeMarches('1m', MAINTENANT, memoire({ IWDA: { devise: 'EUR', points: [
      [sec(2026, 2, 13, 17, 35), 80], [sec(2026, 2, 16, 9, 0), 82]] }, GOLD: null }));
    eq(memeJour.points[1].t, quand(2026, 2, 16, 9, 0), 'une séance du jour de la borne part de la borne, sans palier');
    const semaine = courbeMarches('1s', MAINTENANT, memoire({ IWDA: { devise: 'EUR', points: [
      [sec(2026, 3, 6, 17, 0), 80], [sec(2026, 3, 13, 17, 0), 88]] }, GOLD: null }));
    pres(a(semaine, quand(2026, 3, 13, 16, 0)), 1500 + 750 + 8000, 'sur la semaine, la reprise garde son pas d’une heure');
    const serre = { IWDA: { devise: 'EUR', points: [[sec(2026, 2, 13, 17, 35), 80],
      [sec(2026, 3, 12, 17, 35), 84], [sec(2026, 3, 13, 17, 35), 88]] }, GOLD: MOIS().GOLD };
    const suivi = courbeMarches('1m', MAINTENANT, memoire(serre));
    vrai(!suivi.points.some(p => p.t > quand(2026, 3, 12, 17, 35) && p.t < quand(2026, 3, 13, 17, 35)),
      'deux séances qui se suivent se relient sans palier');
  });

  test('à la même heure que la dernière barre, le cours en mémoire l’emporte', () => {
    Fixture.poser(s => coter(s));
    const series = MOIS();
    /* Une barre close a l'heure meme du cours en memoire, a un autre prix : le
       total porte 90, pas 85. Puis six heures sans cotation. */
    series.IWDA.points.push([COTE, 85]);
    const soir = quand(2026, 3, 16, 21, 0);
    const cm = courbeMarches('1m', soir, memoire(series));
    eq(cm.etat, 'trace', 'la courbe se trace');
    pres(a(cm, COTE * 1000), TOTAL, 'le chemin atteint le total à l’heure du cours');
    vrai(cm.points.filter(p => p.t >= COTE * 1000).every(p => Math.abs(p.valeur - TOTAL) < 0.005),
      'et les heures sans cotation restent à plat, jusqu’à maintenant');
    vrai(cm.points.every((p, i) => !i || p.t > cm.points[i - 1].t), 'sans doublon d’instant');
    eq(cm.points.at(-1).t, soir, 'le dernier point est posé à maintenant');
  });

  test('une ligne sans cours à la borne reste à plat et se compte', () => {
    Fixture.poser(s => coter(s));
    const series = MOIS();
    series.GOLD.points = [[sec(2026, 3, 2, 17, 35), 72]];
    const cm = courbeMarches('1m', MAINTENANT, memoire(series));
    eq(cm.etat, 'trace', 'l’autre ligne suffit à tracer');
    eq(cm.sansHistorique, 1, 'une ligne sans historique, annoncée');
    pres(cm.points[0].valeur, 1500 + 750 + 100 * 80, 'elle garde sa valeur du jour sur toute la période');
    pres(cm.points.at(-1).valeur, TOTAL, 'et le dernier point reste le total');
    series.GOLD = null;
    eq(courbeMarches('1m', MAINTENANT, memoire(series)).sansHistorique, 1, 'un échec connu compte de même');
    series.IWDA = null;
    const rien = courbeMarches('1m', MAINTENANT, memoire(series));
    eq(rien.etat, 'indisponible', 'sans aucune ligne rejouable, pas de courbe');
    eq(rien.montant, null, 'et pas de chiffre');
    eq(rien.points.length, 0, 'ni de point');
  });

  test('ce qui rend une conversion douteuse laisse la ligne hors du rejeu', () => {
    const cas = (modifier, series = MOIS()) => {
      Fixture.poser(s => { coter(s); modifier(s.positions[0], s); });
      return courbeMarches('1m', MAINTENANT, memoire(series));
    };
    eq(cas(p => { p.quoteTime = null; }).sansHistorique, 1, 'sans heure de cours');
    eq(cas(p => { p.symbol = ''; }).sansHistorique, 1, 'sans symbole');
    const autreDevise = MOIS();
    autreDevise.IWDA.devise = 'USD';
    eq(cas(() => {}, autreDevise).sansHistorique, 1, 'une série dans une autre devise que la position');
    const pence = MOIS();
    pence.IWDA.devise = 'GBp';
    eq(cas(p => { p.currency = 'GBP'; p.fx = 1.2; p.fxBase = 'EUR'; }, pence).sansHistorique, 1,
      'des pence pour une ligne en livres : la passerelle les convertit, une série brute ne sert pas');
    eq(cas(p => { p.currency = 'USD'; p.fx = 0.5; }, autreDevise).sansHistorique, 1,
      'une ligne étrangère dont le taux n’est marqué pour aucune devise');
    eq(cas(p => { p.currency = 'USD'; p.fx = 0; p.fxBase = 'EUR'; }, autreDevise).sansHistorique, 1,
      'ou sans taux');

    const usd = cas(p => { p.currency = 'USD'; p.fx = 0.5; p.fxBase = 'EUR'; }, autreDevise);
    eq(usd.sansHistorique, 0, 'avec un taux marqué pour la devise du profil, elle est rejouée');
    pres(stockTotals().balance, 1500 + 100 * 90 * 0.5 + 750, 'le total la compte au taux du jour');
    pres(usd.points[0].valeur, 1500 + 100 * 80 * 0.5 + 10 * 70, 'et le départ aussi : le change ne bouge pas');
    const change = cas((p, s) => {
      p.currency = 'USD'; p.fx = 0.5; p.fxBase = 'EUR';
      s.positions[1].fx = 1; s.positions[1].fxBase = 'EUR';
      s.meta.devise = 'USD';
    }, autreDevise);
    eq(deviseBase(), 'USD', 'le profil passe au dollar');
    /* La ligne en euros devient etrangere, avec un taux marque pour l'ancienne
       devise ; la ligne en dollars devient domestique, avec son ancien taux
       que sa valeur applique encore. Aucune des deux ne se rejoue. */
    eq(change.etat, 'indisponible', 'après un changement de devise, plus rien ne se rejoue avant des cours neufs');
    eq(change.montant, null, 'et aucun chiffre ne sort d’un ancien taux');
    eq(change.points.length, 0, 'ni aucun point');

    const ancienTaux = cas(p => { p.fx = 0.5; p.fxBase = 'USD'; });
    eq(deviseBase(), 'EUR', 'de retour à l’euro');
    eq(ancienTaux.sansHistorique, 1, 'une ligne domestique qui porte encore un taux reste hors du rejeu');
    pres(ancienTaux.points[0].valeur, 1500 + 100 * 90 * 0.5 + 10 * 70,
      'elle garde à plat la valeur que le total lui donne, et l’autre ligne se rejoue');
    pres(ancienTaux.points.at(-1).valeur, stockTotals().balance, 'jusqu’au total');
    eq(cas(p => { p.fx = 1; p.fxBase = 'EUR'; }).sansHistorique, 0, 'un taux de 1 ne l’écarte pas');
  });

  test('deux positions au même symbole se rejouent chacune avec sa quantité', () => {
    Fixture.poser(s => {
      s.positions.push({ ...s.positions[0], id: 'p_etf_cto', account: 'c_cto', qty: 5 });
      coter(s);
    });
    const lire = memoire(MOIS());
    const cm = courbeMarches('1m', MAINTENANT, lire);
    eq(lire.appels[0].symboles.join(','), 'IWDA,GOLD', 'le symbole se demande une fois');
    pres(cm.points[0].valeur, 1500 + 105 * 80 + 10 * 70, 'et pèse pour les deux lignes');
    pres(cm.points.at(-1).valeur, stockTotals().balance, 'jusqu’au total');
  });

  test('le pourcentage se tait quand le départ n’est pas positif', () => {
    Fixture.poser(s => {
      coter(s);
      s.comptes.find(c => c.id === 'c_pea').cash[0].montant = -20000;
    });
    const cm = courbeMarches('1m', MAINTENANT, memoire(MOIS()));
    vrai(cm.points[0].valeur < 0, 'un départ sous zéro');
    eq(cm.pct, null, 'aucun pourcentage');
    pres(cm.montant, stockTotals().balance - cm.points[0].valeur, 'le montant reste');
  });

  test('tant que l’historique manque, la courbe attend et dit quoi demander', () => {
    Fixture.poser(s => coter(s));
    const cm = courbeMarches('1s', MAINTENANT, memoire({}, false));
    eq(cm.etat, 'attente', 'en attente');
    eq(cm.requis.join(','), 'IWDA,GOLD', 'les symboles à demander');
    eq(cm.generation, 3, 'et la génération à laquelle se fier');
    eq(cm.points.length, 0, 'aucun point');
    eq(cm.montant, null, 'aucun chiffre sur une semaine');
    eq(courbeMarches('1s', MAINTENANT).etat, 'attente', 'sans lecteur, rien n’est en mémoire');
  });

  const JOURNEE = () => ({
    IWDA: { devise: 'EUR', points: [[sec(2026, 3, 13, 17, 35), 88], [sec(2026, 3, 16, 9, 5), 88.5],
      [sec(2026, 3, 16, 12, 0), 91], [sec(2026, 3, 16, 14, 50), 89.5]] },
    GOLD: { devise: 'EUR', points: [[sec(2026, 3, 16, 10, 0), 75.5]] },
  });

  test('un jour : les deux bouts refont le chiffre du jour, et chaque point suit les barres', () => {
    auJour(JOUR, () => {
      Fixture.poser(s => coter(s, { IWDA: 88, GOLD: 76 }));
      const j = dayPerformance();
      pres(j.eur, 100 * 2 - 10 * 1, 'le jour : une ligne monte, l’autre baisse');
      const cm = courbeMarches('1j', MAINTENANT, memoire(JOURNEE()));
      eq(cm.etat, 'trace', 'la courbe se trace');
      pres(cm.montant, j.eur, 'le chiffre est celui du jour');
      pres(cm.pct, j.pct, 'son pourcentage aussi');
      eq(cm.points[0].t, quand(2026, 3, 16), 'le premier point est à minuit');
      pres(cm.points[0].valeur, TOTAL - j.eur, 'tout à la clôture de la veille');
      pres(a(cm, quand(2026, 3, 16, 9, 0)), TOTAL - j.eur, 'à plat jusqu’à la première barre');
      pres(a(cm, quand(2026, 3, 16, 9, 5)), TOTAL - j.eur + 100 * 0.5, 'une ligne a coté, l’autre est à sa veille');
      pres(a(cm, quand(2026, 3, 16, 10, 0)), TOTAL - j.eur + 100 * 0.5 - 10 * 0.5, 'puis la seconde');
      pres(a(cm, quand(2026, 3, 16, 12, 0)), TOTAL - j.eur + 100 * 3 - 10 * 0.5, 'chacune reporte son dernier cours');
      pres(a(cm, COTE * 1000), TOTAL, 'le cours en mémoire ramène au total');
      pres(cm.points.at(-1).valeur, TOTAL, 'le dernier point est le total');
      pres(cm.points.at(-1).valeur - cm.points[0].valeur, j.eur, 'et l’écart des deux bouts est le chiffre du jour');
      vrai(!cm.points.some(p => p.t < quand(2026, 3, 16)), 'la barre de vendredi n’entre pas dans le jour');
    });
  });

  test('une séance qui monte puis revient à sa clôture de veille trace son aller-retour', () => {
    auJour(JOUR, () => {
      Fixture.poser(s => {
        coter(s, { IWDA: 90, GOLD: 75 });
        s.positions[1].quoteTime = sec(2026, 3, 13, 17, 35);
      });
      const j = dayPerformance();
      pres(j.eur, 0, 'le jour vaut zéro');
      vrai(!j.toutHorsSeance, 'mais une ligne a coté');
      const lire = memoire({ IWDA: { devise: 'EUR', points: [[sec(2026, 3, 16, 10, 0), 94],
        [sec(2026, 3, 16, 14, 0), 90]] } });
      const cm = courbeMarches('1j', MAINTENANT, lire);
      eq(lire.appels[0].symboles.join(','), 'IWDA', 'seule la ligne qui a coté se demande');
      eq(cm.etat, 'trace', 'la courbe se trace');
      pres(a(cm, quand(2026, 3, 16, 10, 0)), TOTAL + 100 * 4, 'la montée est là');
      pres(a(cm, quand(2026, 3, 16, 14, 0)), TOTAL, 'et le retour');
      pres(cm.montant, 0, 'sous un chiffre nul');
    });
  });

  test('un jour sans séance : un trait plat, sans chiffre et sans appel', () => {
    auJour(JOUR, () => {
      Fixture.poser(s => {
        coter(s, { IWDA: 88, GOLD: 76 });
        for (const p of s.positions) p.quoteTime = sec(2026, 3, 13, 17, 35);
      });
      const lire = memoire(JOURNEE());
      const cm = courbeMarches('1j', MAINTENANT, lire);
      eq(cm.etat, 'plat', 'à plat');
      eq(lire.appels.length, 0, 'aucune lecture d’historique');
      eq(cm.requis.length, 0, 'rien à demander');
      eq(cm.points.length, 2, 'deux points');
      eq(cm.points[0].t, quand(2026, 3, 16), 'de minuit');
      eq(cm.points[1].t, MAINTENANT, 'à maintenant');
      pres(cm.points[0].valeur, TOTAL, 'au total');
      pres(cm.points[1].valeur, TOTAL, 'des deux côtés');
      eq(cm.montant, null, 'et aucun chiffre : la section du jour dit pourquoi');
    });
  });

  test('sans clôture de référence, ni trait ni zéro', () => {
    auJour(JOUR, () => {
      Fixture.poser(s => coter(s));
      const lire = memoire(JOURNEE());
      const cm = courbeMarches('1j', MAINTENANT, lire);
      eq(cm.etat, 'sans-reference', 'rien ne se mesure');
      eq(cm.points.length, 0, 'aucun point');
      eq(cm.montant, null, 'aucun chiffre');
      eq(lire.appels.length, 0, 'aucune lecture d’historique');
    });
  });

  test('quand l’historique du jour manque, la courbe se retire et le chiffre reste', () => {
    auJour(JOUR, () => {
      const cas = (modifier, series = JOURNEE()) => {
        Fixture.poser(s => { coter(s, { IWDA: 88, GOLD: 76 }); if (modifier) modifier(s); });
        return courbeMarches('1j', MAINTENANT, memoire(series));
      };
      const indisponible = (cm, pourquoi) => {
        eq(cm.etat, 'indisponible', pourquoi);
        eq(cm.points.length, 0, `${pourquoi} : aucun point`);
        pres(cm.montant, dayPerformance().eur, `${pourquoi} : le chiffre du jour reste`);
      };
      const sansOr = JOURNEE();
      sansOr.GOLD = null;
      indisponible(cas(null, sansOr), 'un historique partiel');
      const avantMinuit = JOURNEE();
      avantMinuit.GOLD.points = [[sec(2026, 3, 13, 17, 35), 76]];
      indisponible(cas(null, avantMinuit), 'une ligne qui a coté sans barre depuis minuit');
      indisponible(cas(s => { s.positions[1].quoteTime = null; }), 'une ligne qui a coté sans heure de cours');
      indisponible(cas(s => { s.positions[1].dateAchat = JOUR; }), 'un achat du jour qui a un effet');

      const achatNeutre = cas(s => { s.positions[1].dateAchat = JOUR; s.positions[1].buyPrice = 75; });
      eq(achatNeutre.etat, 'trace', 'un achat du jour sans effet reste à plat et n’empêche rien');
      vrai(achatNeutre.achatDuJour, 'et la carte sait qu’il y en a un');
      pres(achatNeutre.points.at(-1).valeur - achatNeutre.points[0].valeur, dayPerformance().eur,
        'les deux bouts refont encore le chiffre');

      const attente = (() => {
        Fixture.poser(s => coter(s, { IWDA: 88, GOLD: 76 }));
        return courbeMarches('1j', MAINTENANT, memoire({}, false));
      })();
      eq(attente.etat, 'attente', 'avant la réponse, la courbe attend');
      pres(attente.montant, dayPerformance().eur, 'et le chiffre du jour est déjà là');
    });
  });

  test('les relevés : YTD part de décembre, Max prend tout, et rien sans périmètre commun', () => {
    const releve = (date, pea) => ({ date, comment: '', v: { c_courant: 3000, c_pea: pea, c_cto: 750 } });
    Fixture.poser(s => {
      s.monthly = [releve('2024-06-30', 5000), releve('2025-11-30', 8000), releve('2025-12-31', 9000),
                   releve('2026-02-28', 10000)];
    });
    const ytd = pointsMarchesReleves('ytd', JOUR);
    eq(ytd.map(p => p.jour).join(','), `2025-12-31,2026-02-28,${JOUR}`, 'décembre compris, novembre non');
    pres(ytd[0].valeur, 9750, 'le niveau de fin d’année');
    eq(pointsMarchesReleves('max', JOUR).length, 5, 'Max : tous les relevés, puis le jour');
    eq(pointsMarchesReleves('1y', JOUR).map(p => p.jour).join(','), pointsCourbeMarches(JOUR).map(p => p.jour).join(','),
      '1 an garde la fenêtre de l’aperçu');

    const cm = courbeMarches('max', MAINTENANT);
    eq(cm.famille, 'releves', 'une période de relevés');
    eq(cm.etat, 'trace', 'tracée');
    pres(cm.montant, TOTAL - 5750, 'le montant : le total moins le premier relevé');
    eq(cm.pct, null, 'sans pourcentage : les versements y sont');
    eq(cm.depuis, fmtMoisAn('2024-06-30'), 'le départ est nommé par le premier relevé');
    pres(cm.points.at(-1).valeur, TOTAL, 'le dernier point est le total');
    vrai(cm.points.every(p => Number.isFinite(p.t)), 'chaque point porte son instant');
    eq(cm.requis.length, 0, 'rien à demander au réseau');

    Fixture.poser(s => { s.monthly = [releve('2026-02-28', 10000)]; });
    eq(pointsMarchesReleves('ytd', JOUR).length, 2, 'sans décembre, le premier relevé de l’année');
    Fixture.poser(s => { s.monthly = [releve('2026-02-28', 10000)]; s.monthly[0].v = { c_courant: 3000 }; });
    eq(pointsMarchesReleves('ytd', JOUR).length, 0, 'un relevé muet sur les marchés ne fait pas de départ');
    eq(pointsMarchesReleves('max', JOUR).length, 0, 'sur aucune période');
    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    eq(pointsMarchesReleves('max', JOUR).length, 0, 'un jour qui ne se compare pas aux relevés : aucune série');
  });

  test('seules les périodes qui se tracent sont offertes, et le choix s’y replie', () => {
    Fixture.poser();
    const tout = courbeMarches('1y', MAINTENANT);
    eq(tout.offertes.join(','), '1j,1s,1m,ytd,1y,max', 'tout est offert, de la plus courte à la plus longue');
    eq(tout.periode, '1y', 'la période choisie sert');
    eq(courbeMarches('5y', MAINTENANT).periode, '1y', 'une période inconnue cède à 1 an');

    Fixture.poser(s => {
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    const sansReleves = courbeMarches('1y', MAINTENANT, memoire({}));
    eq(sansReleves.offertes.join(','), '1j,1s,1m', 'sans relevés comparables, restent les cours');
    eq(sansReleves.periode, null, 'aucune ne sert d’office');
    eq(sansReleves.etat, 'choisir', 'la carte invite à choisir');
    eq(courbeMarches('1m', MAINTENANT, memoire({}, false)).periode, '1m', 'et une période de cours choisie sert');

    Fixture.poser(s => { for (const p of s.positions) { p.manual = true; p.value = p.qty * p.price; } });
    const sansCours = courbeMarches('1m', MAINTENANT);
    eq(sansCours.offertes.join(','), 'ytd,1y,max', 'sans ligne cotée, restent les relevés');
    eq(sansCours.periode, '1y', 'et un choix de cours se replie sur 1 an');

    Fixture.poser(s => {
      for (const p of s.positions) { p.manual = true; p.value = p.qty * p.price; }
      s.monthly = [];
    });
    const rien = courbeMarches('1y', MAINTENANT);
    eq(rien.offertes.length, 0, 'ni cours ni relevés : rien à offrir');
    eq(rien.etat, 'vide', 'et pas de bloc');
  });

  test('le chiffre du jour n’a de pourcentage que sur une base positive', () => {
    auJour(JOUR, () => {
      Fixture.poser(s => {
        coter(s, { IWDA: 88, GOLD: 76 });
        s.comptes.find(c => c.id === 'c_pea').cash[0].montant = -20000;
      });
      const j = dayPerformance();
      vrai(j.base < 0, 'une base sous zéro');
      eq(j.pct, null, 'aucun pourcentage');
      pres(j.eur, 190, 'le montant reste juste');
    });
  });

  test('la carte, le montage et l’action lisent la même courbe', () => {
    const vue = lireSource('assets/app-03-positions.js') || '';
    vrai(vue, 'la vue doit être lisible pour ce contrôle');
    eq((vue.match(/= courbeMarches\(/g) || []).length, 1, 'la courbe se calcule à un seul endroit de la vue');
    vrai(/const cm = courbeMarches\(periodeMarches, Date\.now\(\), Quotes\.historiqueGarde\);\s+courbeMarchesRendue = cm;/.test(vue),
      'au rendu, avec la mémoire de la passerelle, et elle se garde');
    const montage = vue.slice(vue.indexOf('function mountPositions()'));
    vrai(/const cm = courbeMarchesRendue;/.test(montage) && !/pointsCourbeMarches|= courbeMarches\(/.test(montage),
      'le montage trace ce qui a été rendu, sans recalcul');
    vrai(/if \(cm && cm\.etat === 'attente' && \$\('#view \.ptf-graphique'\)\) demanderHistoriqueMarches\(cm\);/.test(montage),
      'et ne demande l’historique que pour une courbe qui l’attend');
    const demande = vue.slice(vue.indexOf('function demanderHistoriqueMarches('), vue.indexOf('function sectionJour()'));
    for (const garde of ["currentView() !== 'positions'", "rendue.etat !== 'attente'", 'rendue.periode !== periode',
                         "rendue.requis.join(',') !== requis", 'garde.generation !== generation']) {
      vrai(demande.includes(garde), `la réponse ne redessine pas si : ${garde}`);
    }
    vrai(/let periodeMarches = '1y';/.test(vue), 'la période par défaut est celle des relevés, sans réseau');
    const source = lireSource('assets/quotes.js') || '';
    vrai(/Store\.save\(\{ derive: true \}\);[\s\S]{0,400}oublierHistorique\('1j'\);/.test(source),
      'des cours neufs jettent l’historique du jour');
  });
});

/* La memoire de l'historique, cote navigateur. `quotes.js` s'evalue dans un
   bac a sable, avec une passerelle tenue en main : chaque appel attend qu'on
   le libere, et rien ne sort. Chaque test part d'une memoire vide. */
suite('L’historique des cours en mémoire', () => {
  const serieDe = symbole => ({ symbol: symbole, currency: 'EUR', points: [[1800000000, 10]] });
  async function avecPasserelle(faire) {
    const appels = [];
    const fetch = url => {
      const symboles = decodeURIComponent(String(url).split('symbols=')[1] || '').split(',');
      return new Promise(rendre => appels.push({ symboles, repondre: (statut = 200) => rendre({
        ok: statut === 200, status: statut, json: async () => ({ series: symboles.map(serieDe) }) }) }));
    };
    const Quotes = new Function('Store', 'fetch', 'location', lireSource('assets/quotes.js') + '\nreturn Quotes;')(
      { get state() { return Store.state; }, save() {} }, fetch, { protocol: 'http:' });
    await faire(appels, Quotes);
  }

  test('deux demandes de la même série partagent un seul appel', async () => {
    await avecPasserelle(async (appels, Quotes) => {
      const une = Quotes.historique('1s', ['AAA']);
      const deux = Quotes.historique('1s', ['aaa', 'BBB']);
      eq(appels.length, 2, 'un appel par série nouvelle');
      eq(appels[0].symboles.join(','), 'AAA', 'la première demande part');
      eq(appels[1].symboles.join(','), 'BBB', 'la seconde ne redemande pas ce qui est déjà en route');
      appels.forEach(x => x.repondre());
      const [r1, r2] = await Promise.all([une, deux]);
      vrai(r1.complet && r1.series.AAA.points.length === 1, 'la première a sa série');
      vrai(r2.complet && r2.series.AAA && r2.series.BBB, 'la seconde a les deux');
      eq(r2.series.AAA.devise, 'EUR', 'avec leur devise');
      const encore = await Quotes.historique('1s', ['AAA', 'BBB']);
      vrai(encore.complet, 'et une troisième est servie de mémoire');
      eq(appels.length, 2, 'sans nouvel appel');
    });
  });

  test('une réponse partie avant l’oubli ne s’écrit pas dans la mémoire d’après', async () => {
    await avecPasserelle(async (appels, Quotes) => {
      const avant = Quotes.historiqueGarde('1s', ['AAA']).generation;
      const demande = Quotes.historique('1s', ['AAA']);
      Quotes.oublierHistorique('1s');
      appels[0].repondre();
      const r = await demande;
      eq(r.generation, avant + 1, 'l’oubli avance la génération, que l’appelant compare à la sienne');
      eq(r.complet, false, 'la mémoire d’après n’a pas la série');
      eq(Quotes.historiqueGarde('1s', ['AAA']).series.AAA, undefined, 'l’ancienne réponse n’y est pas écrite');
      const suivante = Quotes.historique('1s', ['AAA']);
      eq(appels.length, 2, 'et la demande suivante repart, sans se brancher sur l’appel oublié');
      appels[1].repondre();
      vrai((await suivante).complet, 'elle, elle s’écrit');
      Quotes.oublierHistorique('1j');
      vrai(Quotes.historiqueGarde('1s', ['AAA']).complet, 'l’oubli d’une période ne jette pas les autres');
    });
  });

  test('de deux lots, celui qui échoue ne retire rien à l’autre', async () => {
    await avecPasserelle(async (appels, Quotes) => {
      const symboles = Array.from({ length: 41 }, (_, i) => 'S' + i);
      const demande = Quotes.historique('1m', symboles);
      eq(appels.map(x => x.symboles.length).join(','), '40,1', 'quarante symboles par appel, la limite de la route');
      appels[0].repondre();
      appels[1].repondre(502);
      const r = await demande;
      vrai(r.complet, 'la réponse est complète : un échec connu est une réponse');
      vrai(r.series.S0 && r.series.S39 && r.series.S0.points.length === 1, 'le lot réussi garde ses séries');
      eq(r.series.S40, null, 'la série du lot en échec est dite absente');
      await Quotes.historique('1m', symboles);
      eq(appels.length, 2, 'et l’échec, connu, ne se redemande pas aussitôt');
    });
  });
});

finDePartieDeTests('tests/42-courbe-marches.tests.js');
