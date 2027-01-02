partieDeTests('tests/43-gain-hors-versements.tests.js');
/* ------------------------------------------------------------------
   Le gain hors versements de l'ecran Marches : la plus-value latente des
   lignes detenues, plus le resultat des ventes du journal. Ni un versement,
   ni un achat au cours du jour, ni une vente au cours du jour ne le font
   bouger. Montants fictifs.

   La fixture : MSCI 100 x 80 cote 90 sur le PEA (+1 000), or 10 x 70 cote 75
   sur le CTO (+50). Latent 1 050 sur 8 700 de prix d'achat.

   Le seul pourcentage est celui des positions detenues, `pctLatent` : le gain
   entier n'a pas de base a laquelle se rapporter.
   ------------------------------------------------------------------ */
suite('Le gain hors versements : latent plus réalisé', () => {
  const LATENT = 1050, COUT = 8700;
  const indexDe = id => Store.state.positions.findIndex(p => p.id === id);
  const creditDe = compte => ({ cashAccount: destinationAuto(compte),
    cashPart: partieSuggeree(destinationAuto(compte), { credit: true }) });
  const vendre = (id, qty, price, date = '2026-02-10') => sellPosition({
    index: indexDe(id), qty, price, fxSell: 1, date,
    ...creditDe(Store.state.positions[indexDe(id)].account) });
  /* Une vente du journal, ecrite telle qu'une vente de titres la laisse :
     1 100 de produit pour 1 000 de prix d'achat, 100 de resultat. */
  const vente = (id, plus = {}) => ({
    id, date: '2026-02-10', name: 'Titre ' + id, isin: '', symbol: '',
    assetClass: 'actions', role: 'core', account: 'c_cto', cashAccount: 'c_cto',
    qty: 10, price: 110, currency: 'EUR', fxSell: 1, buyPrice: 100, fxBuy: 1,
    gross: 1100, invested: 1000, realised: 100, note: '', typeActif: 'titre', ...plus });
  const proche = (a, b, message) => vrai(Math.abs(a - b) <= 0.011, `${message} : ${a} au lieu de ${b}`);

  test('sans vente, le gain est la plus-value latente et son pourcentage', () => {
    Fixture.poser();
    const g = gainHorsVersements();
    pres(g.montant, LATENT, 'le montant');
    pres(g.latent, LATENT, 'tout vient des lignes détenues');
    eq(g.realise, null, 'aucune vente : le réalisé est absent, pas nul');
    pres(g.pctLatent, LATENT / COUT * 100, 'le pourcentage rapporte la plus-value au prix d’achat des lignes');
    pres(g.pctLatent, latentPnl().pct, 'c’est celui de la plus-value latente, sans recalcul');
    vrai(!('pct' in g) && !('base' in g), 'le gain entier n’a ni pourcentage ni base');
    eq(g.ventes, 0, 'aucune vente comptée');
    eq(g.ventesEcartees, 0, 'aucune écartée');
    eq(g.basesVentes.length, 0, 'et aucune base de frais à dire');
    pres(g.montant, latentPnl().pnl, 'c’est alors la plus-value latente, au centime');
  });

  test('le montant vaut la somme de ses deux termes', () => {
    Fixture.poser(s => { s.sales = [vente('a'), vente('b', { realised: -40, invested: 1140 })]; });
    const g = gainHorsVersements();
    pres(g.latent, LATENT, 'le latent ne change pas');
    pres(g.realise, 60, 'le réalisé additionne gains et pertes');
    pres(g.montant, g.latent + g.realise, 'le total est la somme de ses parts');
    pres(g.pctLatent, LATENT / COUT * 100, 'le pourcentage reste celui des positions : les ventes n’y entrent pas');
    eq(g.ventes, 2, 'deux ventes comptées');
  });

  test('un versement ne le fait pas bouger', () => {
    Fixture.poser(s => { s.sales = [vente('a')]; });
    const avant = gainHorsVersements(), total = stockTotals().balance;
    vrai(mouvementCash('c_pea', 500, 'investir'), 'le versement passe');
    const apres = gainHorsVersements();
    pres(stockTotals().balance, total + 500, 'la valeur du portefeuille monte du versement');
    pres(apres.montant, avant.montant, 'le gain ne bouge pas');
    pres(apres.pctLatent, avant.pctLatent, 'le pourcentage des positions non plus');
  });

  test('un achat au cours du jour ne le fait pas bouger', () => {
    Fixture.poser();
    const avant = gainHorsVersements();
    const r = acheterTitres({ index: indexDe('p_etf'), qty: 5, price: 90,
                              source: { compteId: 'c_pea', partie: 'investir' } });
    vrai(r && !r.erreur, 'l’achat passe');
    const apres = gainHorsVersements();
    /* Le prix de revient moyen s'arrondit a quatre decimales : le centime de
       tolerance couvre cet arrondi, qui n'est pas celui de ce calcul. */
    proche(apres.montant, avant.montant, 'le gain ne bouge pas');
    vrai(apres.pctLatent < avant.pctLatent, 'le pourcentage se dilue : le prix d’achat a grossi de 450');
    proche(apres.pctLatent, LATENT / (COUT + 450) * 100, 'au centième près');
  });

  test('une vente au cours du jour fait passer le latent au réalisé', () => {
    Fixture.poser();
    const avant = gainHorsVersements();
    vrai(!vendre('p_etf', 40, 90).erreur, 'la vente partielle passe');
    const partielle = gainHorsVersements();
    pres(partielle.realise, 400, 'quarante parts à dix de gain');
    pres(partielle.latent, LATENT - 400, 'sortis du latent');
    pres(partielle.montant, avant.montant, 'le total ne bouge pas');
    pres(partielle.pctLatent, (LATENT - 400) / (COUT - 40 * 80) * 100,
      'le pourcentage suit les positions qui restent');
  });

  test('vendre au-dessus du cours connu ajoute l’écart, et rien d’autre', () => {
    Fixture.poser();
    vrai(!vendre('p_etf', 40, 95).erreur, 'la vente passe');
    pres(gainHorsVersements().montant, LATENT + 40 * 5, 'cinq de mieux sur quarante parts');
  });

  test('la dernière position vendue, le gain reste entier dans le réalisé', () => {
    Fixture.poser();
    vrai(!vendre('p_etf', 40, 90).erreur && !vendre('p_etf', 60, 90).erreur && !vendre('p_or', 10, 75).erreur,
      'les trois ventes passent');
    eq(Store.state.positions.length, 0, 'plus aucune position');
    const g = gainHorsVersements();
    eq(g.latent, null, 'le latent est absent');
    pres(g.realise, LATENT, 'tout le gain est réalisé');
    pres(g.montant, LATENT, 'et le montant est toujours là');
    eq(g.pctLatent, null, 'plus de position : plus de pourcentage, le résultat des ventes n’en porte pas');
    const bilan = bilanJournalVentes(ventesDuJournalMarches(), 'all');
    pres(bilan.bases.reduce((s, b) => s + b.total, 0), g.realise, 'le journal des ventes rend la même somme');
  });

  test('le produit d’une vente réinvesti : même gain, et jamais de pourcentage sur des achats cumulés', () => {
    Fixture.poser();
    vrai(!vendre('p_or', 10, 75).erreur, 'l’or est vendu');
    const vendu = gainHorsVersements();
    pres(vendu.montant, LATENT, 'la vente au cours du jour n’a rien changé');
    vrai(!acheterTitres({ index: indexDe('p_etf'), qty: 5, price: 90,
                          source: { compteId: 'c_pea', partie: 'investir' } }).erreur, 'le rachat passe');
    const reinvesti = gainHorsVersements();
    proche(reinvesti.montant, LATENT, 'le gain est le même');
    proche(reinvesti.pctLatent, 1000 / (8000 + 450) * 100,
      'le pourcentage ne porte que sur ce qui est détenu : l’or vendu n’y compte plus');
    /* Tout revendre : le meme capital a ete achete deux fois. Le gain reste
       entier, et aucun pourcentage ne le rapporte a ces achats successifs. */
    vrai(!vendre('p_etf', 105, 90).erreur, 'la dernière vente passe');
    const solde = gainHorsVersements();
    eq(solde.latent, null, 'plus aucune position');
    proche(solde.realise, LATENT, 'tout le gain est réalisé');
    proche(solde.montant, LATENT, 'et il n’a pas bougé');
    eq(solde.pctLatent, null, 'des ventes seules, après réinvestissement : aucun pourcentage');
  });

  test('le réalisé est celui du journal, frais compris quand ils sont connus', () => {
    const cas = (ventes) => { Fixture.poser(s => { s.sales = ventes; }); return gainHorsVersements(); };
    const journal = () => bilanJournalVentes(ventesDuJournalMarches(), 'all').bases
      .reduce((s, b) => s + b.total, 0);

    let g = cas([vente('brut')]);
    pres(g.realise, 100, 'sans frais connus, le résultat enregistré');
    eq(g.basesVentes.join(), 'brut', 'sa base est brute');

    g = cas([vente('frais', { feesEUR: 8 })]);
    pres(g.realise, 92, 'des frais connus se retranchent d’un résultat brut');
    eq(g.basesVentes.join(), 'net', 'et la base devient nette');
    pres(g.realise, journal(), 'comme dans le journal');

    g = cas([vente('net', { realisedBasis: 'net', feesEUR: 8, realised: 92 })]);
    pres(g.realise, 92, 'un résultat déjà net ne perd pas ses frais une seconde fois');
    eq(g.basesVentes.join(), 'net', 'sa base est nette');

    g = cas([vente('memo', { declaree: true, typeActif: undefined, account: '', compteJournal: 'c_cto',
                             buyPrice: null, qty: null, price: null })]);
    pres(g.realise, 100, 'une vente pour mémoire compte pour son résultat');
    eq(g.basesVentes.join(), 'inconnu', 'sa base de frais est inconnue, seule, et elle se dit');

    g = cas([vente('brut'), vente('frais', { feesEUR: 8 }),
             vente('memo', { declaree: true, typeActif: undefined, account: '', compteJournal: 'c_cto',
                             buyPrice: null, qty: null, price: null })]);
    pres(g.realise, 100 + 92 + 100, 'le mélange additionne chaque vente sur sa base');
    eq(g.basesVentes.join(), 'net,brut,inconnu', 'et les trois bases sont nommées');
    pres(g.realise, journal(), 'la somme est celle des bases du journal');
    pres(g.montant, LATENT + g.realise, 'ajoutée au latent');
  });

  test('ce qui n’est pas une vente de Marchés n’y entre pas', () => {
    Fixture.poser(s => {
      s.sales = [vente('bien', { typeActif: 'bien', gross: 125000, invested: 120000, realised: 5000 }),
                 vente('cession', { cession: true, typeActif: undefined, realised: 300 })];
    });
    const g = gainHorsVersements();
    eq(g.realise, null, 'ni le bien ni la cession d’un placement non coté');
    pres(g.montant, LATENT, 'le gain reste celui des lignes');
    eq(g.ventes + g.ventesEcartees, 0, 'elles ne sont ni comptées ni écartées');
  });

  test('une vente sans résultat calculable est écartée, et comptée à part', () => {
    Fixture.poser(s => {
      s.sales = [vente('ok'), vente('sansCout', { buyPrice: 0 }), vente('incoherente', { realised: 500 })];
    });
    const g = gainHorsVersements();
    pres(g.realise, 100, 'seule la vente fiable compte');
    eq(g.ventes, 1, 'une comptée');
    eq(g.ventesEcartees, 2, 'deux écartées : sans prix d’achat, et incohérente');
    pres(g.montant, LATENT + 100, 'elles ne pèsent ni pour zéro ni pour leur produit');
  });

  test('absent n’est pas zéro', () => {
    Fixture.poser(s => { for (const p of s.positions) p.buyPrice = 0; });
    let g = gainHorsVersements();
    eq(g.montant, null, 'ni ligne avec prix d’achat ni vente : pas de montant');
    eq(g.pctLatent, null, 'ni de pourcentage');
    eq(g.sansBase, 2, 'et les deux lignes sans base sont comptées');

    Fixture.poser(s => { for (const p of s.positions) p.buyPrice = 0; s.sales = [vente('a')]; });
    g = gainHorsVersements();
    eq(g.latent, null, 'sans base, le latent reste absent');
    pres(g.montant, 100, 'le réalisé seul fait le montant');
    eq(g.pctLatent, null, 'sans pourcentage : il n’y a pas de position à laquelle le rapporter');

    Fixture.poser(s => { s.positions[0].price = 80; s.positions[1].price = 70; });
    g = gainHorsVersements();
    eq(g.montant, 0, 'des cours au prix d’achat : un vrai zéro');
    eq(g.latent, 0, 'le latent est présent, et nul');
    eq(g.pctLatent, 0, 'et zéro pour cent, pas une absence');

    Fixture.poser(s => { s.sales = [vente('nul', { price: 100, gross: 1000, realised: 0 })]; });
    g = gainHorsVersements();
    eq(g.realise, 0, 'une vente au prix d’achat : un réalisé présent, et nul');
    pres(g.montant, LATENT, 'qui n’ajoute rien au latent');
  });

  test('une vente au coût inconnu ne retire pas le pourcentage des positions', () => {
    const memo = plus => vente('memo', { declaree: true, typeActif: undefined, account: '',
      compteJournal: 'c_cto', buyPrice: null, qty: null, price: null, gross: 400, realised: 40, ...plus });
    Fixture.poser(s => { s.sales = [memo({ invested: null })]; });
    let g = gainHorsVersements();
    pres(g.montant, LATENT + 40, 'la vente compte dans le montant');
    pres(g.pctLatent, LATENT / COUT * 100, 'et son coût inconnu ne touche pas à la base des positions');

    Fixture.poser(s => { s.positions[1].buyPrice = 0; s.sales = [vente('a'), vente('b', { buyPrice: 0 })]; });
    g = gainHorsVersements();
    eq(g.sansBase, 1, 'une ligne sans prix d’achat');
    eq(g.ventesEcartees, 1, 'et une vente écartée, en même temps');
    pres(g.montant, 1000 + 100, 'le montant ne porte que sur ce qui se calcule');
    pres(g.pctLatent, 1000 / 8000 * 100, 'et le pourcentage sur la seule ligne qui a un prix d’achat');
  });

  test('une position courte fait taire le pourcentage, pas le montant', () => {
    const courte = (qty, buyPrice, price) => ({ id: 'p_courte', name: 'Vente à découvert', isin: '',
      symbol: 'SHRT', currency: 'EUR', qty, buyPrice, price, fx: 1, fxBuy: 1, account: 'c_cto',
      manual: false, assetClass: 'actions', role: 'satellite' });
    Fixture.poser(s => { s.positions = [courte(-10, 100, 90)]; });
    let g = gainHorsVersements();
    pres(g.montant, 100, 'seule : dix parts vendues 100, rachetables 90');
    eq(g.pctLatent, null, 'et pas de pourcentage sur un coût négatif');

    /* Une longue de 10 000 et une courte de -9 900 : la base tomberait a 100,
       et un gain de 200 s'afficherait a +200 %. */
    Fixture.poser(s => {
      s.positions = [{ ...courte(100, 100, 101), id: 'p_longue' }, courte(-99, 100, 99)];
    });
    g = gainHorsVersements();
    pres(g.montant, 100 + 99, 'mêlée à une longue, les deux gains s’additionnent');
    pres(latentPnl().invested, 100, 'la base signée s’amincit');
    eq(g.pctLatent, null, 'et le pourcentage se tait plutôt que d’afficher un ratio sans rapport');

    Fixture.poser(s => { s.positions = [courte(-10, 100, 90)]; s.sales = [vente('a'), vente('b')]; });
    g = gainHorsVersements();
    pres(g.montant, 100 + 200, 'avec des ventes gagnantes, le montant compte tout');
    eq(g.pctLatent, null, 'et le pourcentage reste muet tant qu’une courte est détenue');
  });

  test('un portefeuille qui ne vaut plus rien garde sa perte', () => {
    Fixture.poser(s => { for (const p of s.positions) p.price = 0; });
    let g = gainHorsVersements();
    pres(g.montant, -COUT, 'la perte totale est le prix d’achat');
    pres(g.pctLatent, -100, 'soit moins cent pour cent');

    /* Deux lignes qui se compensent : la valeur est nulle, la composition n'a
       aucune part a montrer, et le gain se calcule toujours. */
    Fixture.poser(s => {
      s.positions[1] = { ...s.positions[0], id: 'p_inverse', symbol: 'INV', qty: -100, buyPrice: 85 };
    });
    pres(latentPnl().value, 0, 'les deux lignes se compensent');
    g = gainHorsVersements();
    pres(g.montant, 1000 - 500, 'dix de gain sur la longue, cinq de perte sur la courte');
    eq(g.pctLatent, null, 'sans pourcentage, une courte est détenue');
  });

  test('le change : le prix d’achat et la valeur au taux du jour', () => {
    const usd = (price, fx) => ({ id: 'p_usd', name: 'Titre en dollars', isin: '', symbol: 'USDX',
      currency: 'USD', qty: 10, buyPrice: 100, price, fx, fxBuy: 0.8, account: 'c_cto',
      manual: false, assetClass: 'actions', role: 'core' });
    Fixture.poser(s => { s.positions = [usd(100, 0.9)]; });
    pres(gainHorsVersements().montant, 0, 'au prix d’achat, le gain est nul');
    Fixture.poser(s => { s.positions = [usd(100, 0.95)]; });
    pres(gainHorsVersements().montant, 0, 'et il le reste quand le taux monte : l’effet du change n’y est pas');
    Fixture.poser(s => { s.positions = [usd(110, 0.9)]; });
    pres(gainHorsVersements().montant, 10 * 10 * 0.9, 'au-dessus du prix d’achat, l’écart au taux du jour');
    Fixture.poser(s => { s.positions = [usd(110, 0.95)]; });
    pres(gainHorsVersements().montant, 10 * 10 * 0.95, 'qui suit donc le nouveau taux');
  });
});

suite('Le gain ne dépend pas de la courbe', () => {
  const JOUR = '2026-03-16';
  const releve = (date, pea, cto = 750) => ({ date, comment: '', v: { c_courant: 3000, c_pea: pea, c_cto: cto } });

  test('le gain et le tracé peuvent être de signes opposés', () => {
    /* Les cours sous le prix d'achat, et des versements qui font monter la
       valeur : la courbe grimpe, le gain est une perte. */
    Fixture.poser(s => {
      s.positions[0].price = 70;
      s.monthly = [releve('2024-06-30', 2000, 500), releve('2026-02-28', 8000)];
    });
    const cm = courbeMarches(JOUR);
    pres(gainHorsVersements().montant, -1000 + 50, 'une perte sur le MSCI, un gain sur l’or');
    vrai(cm.points.at(-1).valeur > cm.points[0].valeur, 'pendant que la valeur tracée monte');
  });

  test('une vente antérieure au premier relevé compte dans le gain', () => {
    Fixture.poser(s => {
      s.monthly = [releve('2026-02-28', 10000)];
      s.sales = [{ id: 'ancienne', date: '2021-03-01', name: 'Ancien titre', isin: '', symbol: '',
        assetClass: 'actions', role: 'core', account: 'c_cto', cashAccount: 'c_cto', qty: 10, price: 110,
        currency: 'EUR', fxSell: 1, buyPrice: 100, fxBuy: 1, gross: 1100, invested: 1000, realised: 100,
        note: '', typeActif: 'titre' }];
    });
    pres(gainHorsVersements().montant, 1050 + 100, 'elle s’ajoute au latent, bien avant le départ du tracé');
    vrai(courbeMarches(JOUR).points[0].jour > '2021-03-01', 'le tracé, lui, commence après elle');
  });

  test('chacun existe sans l’autre', () => {
    Fixture.poser(s => { s.monthly = []; });
    eq(courbeMarches(JOUR).etat, 'vide', 'sans relevé, pas de courbe');
    pres(gainHorsVersements().montant, 1050, 'le gain se calcule quand même');

    Fixture.poser(s => {
      for (const p of s.positions) p.buyPrice = 0;
      s.monthly = [releve('2024-06-30', 5000), releve('2026-02-28', 10000)];
    });
    eq(courbeMarches(JOUR).etat, 'trace', 'sans prix d’achat, la courbe se trace');
    eq(gainHorsVersements().montant, null, 'et le gain reste absent : aucun repli sur l’écart de valeur');
  });
});

suite('Le gain hors versements à l’écran', () => {
  const vue = () => lireSource('assets/app-03-positions.js') || '';
  /* Les bornes sont des declarations, jamais un commentaire : l'arbre publie
     n'en a plus. Une borne introuvable arrete le controle au lieu de rendre
     une tranche qui couvrirait toute la vue. */
  const tranche = (debut, fin) => {
    const v = vue(), d = v.indexOf(debut), f = v.indexOf(fin, d);
    vrai(d >= 0 && f > d, `bornes introuvables : ${debut} … ${fin}`);
    return v.slice(d, f);
  };
  /* Les trois fonctions qui ecrivent le gain, evaluees hors de la vue : elles
     ne lisent que le gain qu'on leur passe. `aide` rend son texte entre deux
     reperes, pour le relire. */
  const ecriture = () => new Function('cls', 'aide',
    tranche('function aideGainMarches(', 'function carteGainSeul(')
      + '\nreturn { aideGainMarches, gainMarchesEcrit, blocGainMarches };')(
    v => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat'), texte => `[aide]${texte}[/aide]`);
  /* Les centimes se derivent des deux termes, comme dans le modele : la vue
     n'ecrit que ceux-la. */
  const gain = plus => {
    const g = { montant: 1200, latent: 900, realise: 300, pctLatent: 5.1, sansBase: 0,
                ventes: 1, ventesEcartees: 0, basesVentes: ['brut'], ...plus };
    const c = v => (v === null ? null : (Math.round(v * 100) || 0));
    return { centimesLatent: c(g.latent), centimesRealise: c(g.realise),
             centimes: g.montant === null ? null : (c(g.latent) || 0) + (c(g.realise) || 0), ...g };
  };

  test('il est écrit à un seul endroit de la carte : sous le total, avant la courbe', () => {
    const v = vue();
    vrai(v, 'la vue doit être lisible pour ce contrôle');
    const total = v.indexOf('<p class="ptf-total">'), bloc = v.indexOf('${blocGainMarches(gain, courbes)}', total),
      courbe = v.indexOf('${courbes.bloc}', bloc), compo = v.indexOf('<dl class="ptf-compo">', total);
    vrai(total >= 0 && total < bloc && bloc < courbe && courbe < compo,
      'le total, le gain, la courbe, puis la composition');
    eq((v.match(/\$\{blocGainMarches\(gain, courbes\)\}/g) || []).length, 2,
      'une seule fois par carte : celle du portefeuille, et celle du gain seul');
    vrai(/const gain = gainHorsVersements\(\);\s+const courbes = courbesMarches\(cm, gain\);/.test(v),
      'le gain se calcule une fois, pour le chiffre et pour sa courbe');
    vrai(!/gainDitAuDessus|jourDitAuDessus|cm\.montant|cm\.mesure/.test(v),
      'et la courbe ne porte plus aucun chiffre qui le doublerait');
  });

  test('aucun filtre de la page ne l’atteint', () => {
    eq(gainHorsVersements.length, 0, 'le calcul ne reçoit aucun argument');
    const appels = vue().match(/gainHorsVersements\([^)]*\)/g) || [];
    vrai(appels.length >= 2 && appels.every(a => a === 'gainHorsVersements()'),
      'et la vue ne lui en passe aucun');
  });

  test('avec des ventes, deux lignes nomment la plus-value latente et le résultat des ventes', () => {
    const e = ecriture().gainMarchesEcrit(gain());
    vrai(e.valeur.includes(fmtSigned(1200)) && !e.valeur.includes('%'),
      'le chiffre de tête est le gain, sans pourcentage');
    vrai(/class="ptf-pv-val up"/.test(e.valeur), 'à sa couleur');
    eq(e.lignes.length, 2, 'deux lignes de détail, et aucune réserve');
    eq(e.lignes[0], trad('Plus-value latente : {m}').replace('{m}', `${fmtSigned(900)} (${fmtSignedPct(5.1)})`),
      'la plus-value latente, avec le pourcentage des positions détenues');
    eq(e.lignes[1], trad('Résultat des ventes : {m}').replace('{m}', fmtSigned(300)), 'le résultat des ventes, sans pourcentage');

    const sansPct = ecriture().gainMarchesEcrit(gain({ pctLatent: null }));
    vrai(!sansPct.valeur.includes('%') && !sansPct.lignes.join(' ').includes('%'),
      'un pourcentage absent ne s’écrit nulle part');
  });

  test('les signes restent explicites, et les deux lignes refont le chiffre', () => {
    const lignes = g => ecriture().gainMarchesEcrit(gain(g));
    const centimes = v => (v >= 0 ? '+' : '−') + fmtEUR(Math.abs(v), 2);
    let e = lignes({ montant: 400, latent: 900, realise: -500 });
    vrai(e.lignes[0].includes(fmtSigned(900)) && e.lignes[1].includes(fmtSigned(-500)),
      'un latent positif et des ventes à perte');
    e = lignes({ montant: -400, latent: -900, realise: 500, pctLatent: -9 });
    vrai(e.lignes[0].includes(fmtSigned(-900)) && e.lignes[1].includes(fmtSigned(500))
      && /class="ptf-pv-val down"/.test(e.valeur), 'l’inverse, et le chiffre de tête en perte');
    e = lignes({ montant: 0, latent: 100, realise: -100 });
    vrai(e.valeur.includes(fmtSigned(0)) && /class="ptf-pv-val flat"/.test(e.valeur)
      && e.lignes[0].includes(fmtSigned(100)) && e.lignes[1].includes(fmtSigned(-100)),
      'une compensation exacte : zéro en tête, et ses deux termes dessous');
    /* +10,20 et +20,20 font +30,40 : 10 et 20 font 30, les arrondis
       s'accordent et rien ne passe au centime. */
    e = lignes({ montant: 30.4, latent: 10.2, realise: 20.2 });
    vrai(e.valeur.includes(fmtSigned(30)) && e.lignes[0].includes(fmtSigned(10)) && e.lignes[1].includes(fmtSigned(20))
      && !e.valeur.includes(','), 'des arrondis qui font le total restent à l’euro');
    /* +10,49 et +20,49 : arrondis chacun pour soi ils feraient +30 sous un
       chiffre qui dit +31. Les trois montants passent au centime. */
    e = lignes({ montant: 30.98, latent: 10.49, realise: 20.49 });
    vrai(e.valeur.includes(centimes(30.98)) && e.lignes[0].includes(centimes(10.49))
      && e.lignes[1].includes(centimes(20.49)), 'des arrondis qui divergent : les trois montants au centime');
    /* -0,50 et +1,00 : combler l'ecart ferait dire +2 aux ventes quand le
       journal dit +1. */
    e = lignes({ montant: 0.5, latent: -0.5, realise: 1, pctLatent: -1 });
    vrai(e.valeur.includes(centimes(0.5)) && e.lignes[0].includes(centimes(-0.5))
      && e.lignes[1].includes(centimes(1)), 'une petite moins-value latente ne double pas le résultat des ventes');
    vrai(e.lignes[1] === trad('Résultat des ventes : {m}').replace('{m}', centimes(1)),
      'la ligne des ventes dit ce que le journal dit');
    /* Une petite perte realisee reste une perte. */
    e = lignes({ montant: 9.9, latent: 10.4, realise: -0.5, pctLatent: 1 });
    vrai(e.lignes[1].includes('−') && !e.lignes[1].includes('+'), 'une petite perte réalisée ne s’écrit pas en gain');
  });

  test('sur la fixture, la plus-value latente du détail est celle de l’Aperçu', () => {
    Fixture.poser(s => {
      s.positions[0].price = 90.49;
      s.sales = [{ id: 'a', date: '2026-02-10', name: 'Titre a', isin: '', symbol: '', assetClass: 'actions',
        role: 'core', account: 'c_cto', cashAccount: 'c_cto', qty: 10, price: 110.049, currency: 'EUR', fxSell: 1,
        buyPrice: 100, fxBuy: 1, gross: 1100.49, invested: 1000, realised: 100.49, note: '', typeActif: 'titre' }];
    });
    const g = gainHorsVersements(), lat = latentPnl();
    pres(g.realise, 100.49, 'la vente compte, avec ses centimes');
    const e = ecriture().gainMarchesEcrit(g);
    vrai(e.lignes[0].includes(`${fmtSigned(lat.pnl)} (${fmtSignedPct(lat.pct)})`),
      'le montant et le pourcentage que l’Aperçu affiche sous « Plus-value latente »');
    vrai(e.valeur.includes(fmtSigned(g.montant)), 'sous le gain entier');
  });

  test('avec un seul terme, une ligne dit lequel, et le pourcentage suit les positions', () => {
    const positions = ecriture().gainMarchesEcrit(gain({ montant: 900, realise: null, ventes: 0, basesVentes: [] }));
    vrai(positions.valeur.includes(`${fmtSigned(900)} (${fmtSignedPct(5.1)})`),
      'sans vente, le gain est la plus-value latente : le pourcentage monte en tête');
    eq(positions.lignes.join('|'), trad('Plus-value latente de tes positions détenues'), 'et une ligne le dit');

    const ventes = ecriture().gainMarchesEcrit(gain({ montant: 300, latent: null, pctLatent: null }));
    vrai(ventes.valeur.includes(fmtSigned(300)) && !ventes.valeur.includes('%'),
      'sans position, le résultat des ventes n’a pas de pourcentage');
    eq(ventes.lignes.join('|'), trad('Résultat de tes ventes enregistrées'), 'et une ligne le dit');
  });

  test('les réserves suivent le chiffre', () => {
    const e = ecriture().gainMarchesEcrit(gain({ sansBase: 2, ventesEcartees: 1 }));
    eq(e.lignes.length, 3, 'une troisième ligne');
    eq(e.lignes[2], [trad('hors {n} sans prix d’achat').replace('{n}', 2),
      trad('hors {n} vente(s) sans résultat calculable').replace('{n}', 1)].join(' · '),
      'les lignes sans prix d’achat et les ventes sans résultat calculable');
    const f = tranche('function gainMarchesEcrit(', 'function blocGainMarches(');
    vrai(/gain\.pctLatent == null \? '' : ` \(\$\{fmtSignedPct\(gain\.pctLatent\)\}\)`/.test(f),
      'le pourcentage est gardé contre l’impression');
  });

  test('le bloc porte son intitulé, et dit quand rien ne se calcule', () => {
    const { blocGainMarches } = ecriture();
    const plein = blocGainMarches(gain());
    vrai(/<div class="ptf-pv ptf-gain">/.test(plein) && plein.includes(trad('Gain hors versements')),
      'le bloc porte son intitulé');
    eq((plein.match(/class="ptf-pv-sec"/g) || []).length, 2, 'et une rangée par ligne de détail');
    const vide = blocGainMarches(gain({ montant: null, latent: null, realise: null, pctLatent: null,
                                        ventes: 0, basesVentes: [] }));
    vrai(vide.includes(trad('Indisponible'))
      && vide.includes(trad('Aucun gain calculable sur tes positions ou tes ventes enregistrées.')),
      'sans aucun terme, il le dit');
    vrai(!/class="ptf-pv-val (up|down|flat)"/.test(vide) && !/\d/.test(vide.replace(/\[aide\][\s\S]*?\[\/aide\]/, '')),
      'sans zéro ni écart de valeur à la place');
  });

  test('la courbe de valeur dit ce qu’elle trace, et ne porte ni chiffre ni bouton', () => {
    const f = tranche('function blocCourbeMarches(', 'function choixCourbeMarches(');
    vrai(/trad\('Valeur du portefeuille, versements compris'\)/.test(f), 'sa légende est écrite');
    vrai(/class="hors-ecran">, \$\{\s*trad\('depuis \{mois\}'\)\.replace\('\{mois\}', esc\(cm\.depuis\)\)\}/.test(f),
      'et le lecteur d’écran reçoit en plus le mois du départ');
    vrai(!/ptf-pv-val|fmtSigned|ecrireGain|data-action|<button/.test(f), 'ni montant, ni bouton à elle');
    vrai(/if \(cm\.etat !== 'trace'\) return pied \?/.test(f),
      'et quand elle ne se trace pas, rien ne se rend, sinon la phrase qu’on lui confie');
  });

  test('le seul choix de la carte est une mesure, jamais une période', () => {
    const f = tranche('function choixCourbeMarches(', 'function libelleEvolutionGain(');
    eq((f.match(/mot\('/g) || []).length, 2, 'deux mots');
    vrai(/\$\{mot\('valeur', trad\('Valeur'\)\)\}\$\{mot\('gain', trad\('Gain'\)\)\}/.test(f), 'la valeur, puis le gain');
    vrai(/data-action="courbe-marches"/.test(f) && /aria-pressed=/.test(f), 'chacun est un bouton qui dit son état');
    const suite = tranche('function choixCourbeMarches(', 'function sectionJour(');
    vrai(!/periode|période|data-plage|1 an|Max/.test(suite.replace(/\/\*[\s\S]*?\*\//g, '')),
      'et rien, dans ces blocs, ne choisit une période');
  });

  test('l’aide dit ce qu’est le chiffre, la base du pourcentage, et ce qu’il ne voit pas', () => {
    const { aideGainMarches } = ecriture();
    const texte = g => aideGainMarches(gain(g));
    const deux = texte();
    vrai(deux.includes('La plus-value latente de tes positions détenues, leur valeur moins leur prix d’achat, plus le résultat de tes ventes enregistrées')
      || deux.includes(trad('La plus-value latente de tes positions détenues, leur valeur moins leur prix d’achat, plus le résultat de tes ventes enregistrées ({frais}).').split(' (')[0]),
      'elle nomme les deux termes');
    vrai(!/\d/.test(deux), 'sans redire aucun montant : la carte les écrit sous le chiffre');
    for (const [bases, mots] of [[['net', 'brut'], 'frais déduits ou non selon la vente'], [['net'], 'frais déduits'],
                                 [['brut'], 'avant frais'],
                                 [['inconnu'], 'frais déduits ou non, l’enregistrement ne le dit pas']])
      vrai(texte({ basesVentes: bases }).includes(`(${trad(mots)})`), `la base de frais se dit : ${mots}`);
    vrai(deux.includes(trad('Un versement ou un retrait ne change pas ce montant.')),
      'un versement ne change pas le montant');
    const phrasePct = trad('Le pourcentage ne porte que sur tes positions détenues : leur plus-value rapportée à leur prix d’achat. Un achat peut modifier ce pourcentage.');
    vrai(deux.includes(phrasePct), 'le pourcentage ne porte que sur les positions détenues, et un achat peut le modifier');
    vrai(!texte({ pctLatent: null }).includes(phrasePct), 'cette phrase ne s’écrit qu’avec lui');
    vrai(deux.includes(trad('Une vente absente du journal n’y est pas, et Longward ne suit aucun dividende. Le prix d’achat en devise d’une position détenue est converti au taux du jour : l’effet du change depuis l’achat n’y est pas. Une vente garde ses montants enregistrés.')),
      'et elle nomme la vente oubliée, les dividendes et le change des positions détenues');
    const seules = texte({ realise: null, ventes: 0, basesVentes: [] });
    vrai(seules.includes(trad('La plus-value latente de tes positions détenues : leur valeur moins leur prix d’achat. Aucune vente n’y entre pour l’instant.'))
      && !seules.includes('frais'), 'sans vente, ni vente ni frais annoncés');
    const f = tranche('function aideGainMarches(', 'function gainMarchesEcrit(');
    vrai(!/impôt|fiscal/.test(f.replace(/\/\*[\s\S]*?\*\//g, '')), 'sans rien affirmer sur l’impôt');
  });

  test('quand la carte du portefeuille ne se rend pas, le gain garde la sienne', () => {
    const v = vue();
    vrai(/\$\{carteGainSeul\(\)\}\s+\$\{composerMarches\(blocsMarches, \{ seulement: \['ventes', 'achats'\] \}\)\}/.test(v),
      'elle se rend avant les journaux, sur l’écran sans position');
    vrai(/if \(!parts\.length\) return carteGainSeul\(\);/.test(v),
      'et à la place de la carte, quand la composition n’a aucune part à montrer');
    vrai(/if \(gain\.montant === null\) return '';/.test(tranche('function carteGainSeul(', 'function blocCourbeMarches(')),
      'seulement quand un montant se calcule');
  });

  test('chaque phrase a sa traduction', () => {
    const bloc = tranche('function aideGainMarches(', 'function sectionJour(');
    const phrases = [...bloc.matchAll(/trad\('([^']+)'\)/g)].map(m => m[1]);
    vrai(phrases.length >= 30, `les phrases du gain se lisent : ${phrases.length}`);
    /* Un mot qui s'ecrit pareil dans les deux langues se nomme ici : tout
       autre texte rendu tel quel serait une traduction oubliee. */
    const MEMES = ['Gain'];
    for (const p of phrases)
      vrai(I18N.en[p] && (I18N.en[p] !== p || MEMES.includes(p)), `sans traduction : ${p}`);
  });
});

finDePartieDeTests('tests/43-gain-hors-versements.tests.js');
