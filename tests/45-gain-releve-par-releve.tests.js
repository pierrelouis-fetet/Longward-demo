partieDeTests('tests/45-gain-releve-par-releve.tests.js');
/* ------------------------------------------------------------------
   Le gain hors versements, releve par releve : un releve pris avec les
   montants du jour garde le gain de ce jour-la, et la carte de Marches relie
   ces photos au chiffre du jour. Rien ne se reconstruit. Montants fictifs.

   La fixture : +1 050 de plus-value latente, aucune vente, soit 105 000
   centimes de gain le jour du test.
   ------------------------------------------------------------------ */
const GainReleves = (() => {
  const GAIN_JOUR = 105000;
  const photo = (le, centimes, plus = {}) => ({ le, centimes, devise: 'EUR',
    convention: CONVENTION_GAIN_MARCHES, sansBase: 0, ventesEcartees: 0, ...plus });
  const releve = (date, le, centimes, plus) => ({ date, comment: '', v: { c_pea: 10000 },
    gainMarches: photo(le, centimes, plus) });
  const vente = (id, plus = {}) => ({
    id, date: '2026-02-10', name: 'Titre ' + id, isin: '', symbol: '',
    assetClass: 'actions', role: 'core', account: 'c_cto', cashAccount: 'c_cto',
    qty: 10, price: 110, currency: 'EUR', fxSell: 1, buyPrice: 100, fxBuy: 1,
    gross: 1100, invested: 1000, realised: 100, note: '', typeActif: 'titre', ...plus });
  /* Une courbe tracee, telle que le modele la rend : des photos, puis le jour. */
  const courbe = (photos, jour, centimes) => ({ etat: 'trace', depuis: photos[0][0],
    points: [...photos.map(([j, c]) => ({ jour: j, centimes: c })), { jour, centimes }] });
  return { GAIN_JOUR, photo, releve, vente, courbe };
})();

suite('Le gain se compte en centimes par ses termes', () => {
  const { GAIN_JOUR, vente } = GainReleves;

  test('sur la fixture, les centimes sont ceux de la plus-value latente', () => {
    Fixture.poser();
    const g = gainHorsVersements();
    eq(g.centimes, GAIN_JOUR, 'le gain');
    eq(g.centimesLatent, GAIN_JOUR, 'tout vient des lignes détenues');
    eq(g.centimesRealise, null, 'aucune vente : le terme est absent, pas nul');
    pres(g.montant, g.centimes / 100, 'et le montant dit la même chose');
  });

  test('les centimes du gain sont la somme de ceux de ses deux termes', () => {
    /* -0,125 de latent et +2,51 de realise : arrondi a part, le total ferait
       238 centimes sous deux lignes qui en font 239. */
    Fixture.poser(s => {
      s.positions = [{ ...s.positions[0], qty: 1, buyPrice: 10.125, price: 10 }];
      s.sales = [vente('a', { realised: 2.51, gross: 1002.51 })];
    });
    const g = gainHorsVersements();
    eq(g.centimesLatent, -12, 'le latent');
    eq(g.centimesRealise, 251, 'le réalisé');
    eq(g.centimes, 239, 'le gain est leur somme');
    eq(Math.round(g.montant * 100), 238, 'ce que donnerait un arrondi fait à part');
  });

  test('un terme absent reste absent, et sans aucun terme il n’y a pas de centimes', () => {
    Fixture.poser(s => { s.positions = []; s.sales = [vente('a')]; });
    let g = gainHorsVersements();
    eq(g.centimesLatent, null, 'sans position, pas de latent');
    eq(g.centimes, 10000, 'le gain est le résultat des ventes');
    Fixture.poser(s => { s.positions = []; s.sales = []; });
    g = gainHorsVersements();
    eq(g.montant, null, 'sans rien');
    eq(g.centimes, null, 'ni montant ni centimes, jamais zéro');
  });
});

suite('La photo du gain appartient au relevé du jour', () => {
  const { GAIN_JOUR, photo, releve, vente } = GainReleves;

  test('la photo relève le gain du jour, sa devise et ses réserves', () => {
    Fixture.poser();
    const p = gainPhotographie('2026-03-15');
    eq(JSON.stringify(p), JSON.stringify(photo('2026-03-15', GAIN_JOUR)), 'ce que la carte affiche ce jour-là');
    vrai(!('latent' in p) && !('realise' in p) && !('montant' in p), 'sans ses deux termes ni son montant');
    Fixture.poser(s => { s.positions[1].buyPrice = 0; });
    eq(gainPhotographie('2026-03-15').sansBase, 1, 'une ligne sans prix d’achat se note avec elle');
  });

  test('sans gain calculable, la photo ne note rien, et surtout pas zéro', () => {
    Fixture.poser(s => { s.positions = []; s.sales = []; });
    eq(gainPhotographie('2026-03-15'), null, 'rien');
  });

  test('elle n’est admise que sur le relevé du mois où elle est prise', () => {
    const mars = { date: '2026-03-01' }, cloture = { date: '2026-03-31' };
    vrai(photoGainAdmise(mars, photo('2026-03-15', 100)), 'le même mois');
    vrai(photoGainAdmise(mars, photo('2026-03-01', 100)), 'le jour même du relevé');
    vrai(photoGainAdmise(cloture, photo('2026-03-31', 100)), 'une ligne de clôture, prise ce jour-là');
    vrai(!photoGainAdmise(mars, photo('2026-04-02', 100)), 'pas une reprise dans un mois passé');
    vrai(!photoGainAdmise(mars, photo('2026-02-28', 100)), 'ni dans un mois à venir');
    vrai(!photoGainAdmise(cloture, photo('2026-03-15', 100)), 'ni avant la date de la ligne');
    vrai(!photoGainAdmise(mars, photo('2026-03-32', 100)), 'une date qui n’existe pas');
    vrai(!photoGainAdmise(mars, photo(20260315, 100)), 'une date qui n’est pas un texte');
    vrai(!photoGainAdmise(mars, photo('2026-03-15', 10.5)), 'des centimes décimaux');
    vrai(!photoGainAdmise(mars, photo('2026-03-15', 2 ** 60)), 'des centimes hors borne');
    vrai(!photoGainAdmise(mars, photo('2026-03-15', Number.MAX_SAFE_INTEGER)),
      'le plus grand entier exact non plus : une différence avec lui ne le serait plus');
    vrai(photoGainAdmise(mars, photo('2026-03-15', CENTIMES_GAIN_MAX))
      && photoGainAdmise(mars, photo('2026-03-15', -CENTIMES_GAIN_MAX))
      && !photoGainAdmise(mars, photo('2026-03-15', CENTIMES_GAIN_MAX + 1)), 'la borne est le quart de cet entier');
    eq(CENTIMES_GAIN_MAX, Math.floor(Number.MAX_SAFE_INTEGER / 4), 'le quart, pour que la plus grande variation reste sous sa moitié');
    vrai(!photoGainAdmise(mars, null) && !photoGainAdmise(null, photo('2026-03-15', 100)), 'sans photo ou sans ligne');
    vrai(photoGainAdmise(mars, photo('2026-03-15', 0)) && photoGainAdmise(mars, photo('2026-03-15', -4200)),
      'zéro et une perte sont des gains relevés');
  });

  test('enregistrer après une photo remplace le champ ; sans photo, il ne bouge pas', () => {
    const ligne = { date: '2026-03-01', comment: '', v: { c_pea: 10000 } };
    noterGainDuReleve(ligne, photo('2026-03-15', 80000));
    eq(ligne.gainMarches.centimes, 80000, 'la photo se pose');
    const donnee = photo('2026-03-20', 90000);
    noterGainDuReleve(ligne, donnee);
    eq(ligne.gainMarches.centimes, 90000, 'une nouvelle photo la remplace');
    donnee.centimes = 1;
    eq(ligne.gainMarches.centimes, 90000, 'et la ligne garde sa copie');
    noterGainDuReleve(ligne, null);
    vrai(!('gainMarches' in ligne), 'une photo sans gain calculable retire l’ancienne');
    noterGainDuReleve(ligne, photo('2026-03-15', 80000));
    noterGainDuReleve(ligne, photo('2026-07-04', 99000));
    vrai(!('gainMarches' in ligne), 'une photo reprise dans un autre mois aussi : les montants ont été remplacés');
    const f = lireSource('assets/app-10-formulaire-generique.js') || '';
    vrai(/\n  noterGainDuReleve\(row, saisi\.gain\);/.test(f),
      'l’écriture du relevé confie toujours au modèle ce que l’enregistrement apporte, photo ou non');
    vrai(/photoGain = gainPhotographie\(\);/.test(f) && /gain: photoPrise \? photoGain : undefined/.test(f),
      'la fenêtre relève le gain au clic de la photo et ne le confie qu’à un enregistrement qui la suit');
    vrai(/photoPrise = false;\s+photoGain = undefined;/.test(f), 'et l’oublie une fois écrit');
  });

  test('une correction sans photo garde le champ, sauf si elle vide le relevé', () => {
    const ligne = { date: '2026-03-01', comment: '', dettes: 0, v: { c_pea: 10000 } };
    noterGainDuReleve(ligne, photo('2026-03-15', 80000));
    const gardee = JSON.stringify(ligne.gainMarches);
    ligne.v = { c_pea: 10400 }; ligne.comment = 'Note fictive';
    noterGainDuReleve(ligne);
    eq(JSON.stringify(ligne.gainMarches), gardee, 'un montant corrigé à la main : la photo reste, champ pour champ');
    ligne.v = { c_pea: 0 };
    noterGainDuReleve(ligne);
    eq(JSON.stringify(ligne.gainMarches), gardee, 'un compte déclaré à zéro n’est pas un relevé vide');
    ligne.v = {}; ligne.dettes = 500;
    noterGainDuReleve(ligne);
    eq(JSON.stringify(ligne.gainMarches), gardee, 'ni un relevé qui ne porte plus que des dettes');
    /* Plus aucun montant et des dettes a zero : le releve est vide sans etre
       passe par l'effacement. Sa photo reviendrait sous les montants saisis
       ensuite. */
    ligne.dettes = 0;
    vrai(rowIsEmpty(ligne), 'le relevé est vide au sens du modèle');
    noterGainDuReleve(ligne);
    vrai(!('gainMarches' in ligne), 'un relevé vidé par une correction perd sa photo');
    ligne.v = { c_pea: 9000 };
    noterGainDuReleve(ligne);
    vrai(!('gainMarches' in ligne), 'et la remplir de nouveau ne la ramène pas');
    const vide = { date: '2026-03-01', comment: '', dettes: 0, v: {} };
    noterGainDuReleve(vide, photo('2026-03-15', 80000));
    vrai(!('gainMarches' in vide), 'une photo ne se pose pas sur un relevé vide');
  });

  test('effacer un relevé retire sa photo ; « Annuler » et une sauvegarde restaurée la rendent', () => {
    /* Les vrais chemins : `Store.save()`, `Store.undo()` et
       `Store.restoreBackup()`, migration comprise. Ils ecrivent le stockage de
       cette origine : chaque chaine brute est mise de cote, puis remise telle
       quelle. */
    const demo0 = modeDemo();
    setModeDemo(false);
    const cles = [cleStockage(), cleSauvegardes()];
    const bruts = cles.map(k => localStorage.getItem(k));
    const etat0 = Store.state, pile0 = [Store._undo, Store._prev, Store._lastPush, Store._ecritureKo, Store.illisible];
    const cs0 = Object.getOwnPropertyDescriptor(globalThis, 'CloudSync');
    const flash0 = Object.getOwnPropertyDescriptor(globalThis, 'flashSaved');
    const ligne = () => Store.state.monthly.find(r => r.date === '2026-02-01');
    const serie = () => courbeGainMarches(gainHorsVersements(), '2026-03-15');
    const attendue = JSON.stringify(photo('2026-02-14', 80000));
    try {
      globalThis.CloudSync = { isAvailable: () => true, status: () => ({}), aJour: () => true, getUser: () => null,
                               push() {}, schedulePush() {} };
      if (!flash0) globalThis.flashSaved = () => {};
      Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
      Store.illisible = null; Store._undo = []; Store._prev = structuredClone(Store.state); Store._lastPush = 0;
      eq(serie().etat, 'trace', 'la série se trace');

      clearMonthRow(ligne(), 'comment');
      Store.save();
      vrai(!('gainMarches' in ligne()), 'le relevé effacé ne garde pas sa photo');
      eq(serie().etat, 'vide', 'et la série la perd');
      vrai(!JSON.parse(localStorage.getItem(cles[0])).monthly.some(r => r.gainMarches), 'dans le stockage non plus');

      vrai(Store.undo(), '« Annuler » défait l’effacement');
      eq(JSON.stringify(ligne().gainMarches), attendue, 'la photo revient entière, champ pour champ');
      eq(serie().points[0].centimes, 80000, 'et reprend sa place dans la série');
      eq(JSON.stringify(JSON.parse(localStorage.getItem(cles[0])).monthly.find(r => r.date === '2026-02-01').gainMarches),
        attendue, 'le stockage la porte de nouveau');

      Store.addBackup('essai');
      clearMonthRow(ligne(), 'comment');
      Store.save();
      eq(serie().etat, 'vide', 'effacé de nouveau');
      vrai(Store.restoreBackup(0), 'la sauvegarde se restaure');
      eq(JSON.stringify(ligne().gainMarches), attendue, 'la restauration, migration comprise, rend la photo entière');
      eq(serie().points[0].centimes, 80000, 'et la série la retrouve');
    } finally {
      cles.forEach((k, i) => { if (bruts[i] === null) localStorage.removeItem(k); else localStorage.setItem(k, bruts[i]); });
      setModeDemo(demo0);
      if (cs0) Object.defineProperty(globalThis, 'CloudSync', cs0); else delete globalThis.CloudSync;
      if (!flash0) delete globalThis.flashSaved;
      [Store._undo, Store._prev, Store._lastPush, Store._ecritureKo, Store.illisible] = pile0;
      Store.state = etat0;
      Fixture.poser();
    }
    cles.forEach((k, i) => eq(localStorage.getItem(k), bruts[i], `${k} rendue telle quelle`));
  });

  test('un import de relevés n’écrit pas de photo et n’en retire pas', () => {
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.monthly.push({ date: '2026-03-01', comment: '', v: { c_pea: 10000 } });
    });
    vrai(ecrireImport({ cible: 'releves', mois: { '2026-02-01': { v: { c_livret: 2500 } },
                                                 '2026-03-01': { v: { c_livret: 2600 } } } }, { sauver: false }).ok,
      'l’import passe');
    const fev = Store.state.monthly.find(r => r.date === '2026-02-01');
    const mars = Store.state.monthly.find(r => r.date === '2026-03-01');
    eq(fev.v.c_livret, 2500, 'les montants de février sont corrigés');
    eq(fev.gainMarches.centimes, 80000, 'sa photo du gain reste : elle a sa propre date');
    vrai(!('gainMarches' in mars), 'et un relevé qui n’en avait pas n’en reçoit pas');
  });

  test('le remplissage automatique de la démonstration n’écrit aucune photo', () => {
    const socle = lireSource('assets/store-01-socle.js') || '';
    vrai(socle, 'le socle doit être lisible pour ce contrôle');
    vrai(!/gainMarches|gainPhotographie|noterGainDuReleve/.test(socle), 'la graine et ses relevés automatiques n’y touchent pas');
  });

  test('une photo prise ne bouge plus quand le gain change', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
    const serie = () => courbeGainMarches(gainHorsVersements(), '2026-03-15').points.map(p => p.centimes);
    eq(serie().join('|'), `80000|${GAIN_JOUR}`, 'au départ');
    vrai(mouvementCash('c_pea', 500, 'investir'), 'un versement passe');
    eq(serie().join('|'), `80000|${GAIN_JOUR}`, 'un versement ne déplace aucun point');
    Store.state.sales.push(vente('ancienne', { date: '2025-06-01' }));
    eq(serie().join('|'), `80000|${GAIN_JOUR + 10000}`,
      'une vente ancienne saisie tard bouge le jour, pas la photo');
    Store.state.positions[0].buyPrice = 70;
    eq(serie().join('|'), `80000|${GAIN_JOUR + 10000 + 100000}`,
      'un prix d’achat corrigé aussi');
    Store.state.positions.push({ ...Store.state.positions[1], id: 'p_ancien', qty: 10, buyPrice: 10, price: 60 });
    eq(serie().join('|'), `80000|${GAIN_JOUR + 10000 + 100000 + 50000}`,
      'une ligne ajoutée avec une plus-value déjà acquise arrive le jour de sa saisie');
  });
});

suite('La série du gain, relevé par relevé', () => {
  const { GAIN_JOUR, photo, releve } = GainReleves;
  const JOUR = '2026-03-15';
  const trace = (jour = JOUR) => courbeGainMarches(gainHorsVersements(), jour);

  test('une photo et le jour suffisent, et le dernier point est le chiffre de la carte', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
    const g = gainHorsVersements(), c = courbeGainMarches(g, JOUR);
    eq(c.etat, 'trace', 'deux dates distinctes font un chemin');
    eq(c.depuis, '2026-02-14', 'elle part du jour de la photo');
    eq(c.points.length, 2, 'la photo, puis le jour');
    eq(c.points[0].jour, '2026-02-14', 'le jour où la photo a été prise, pas la date du relevé');
    eq(c.points[0].label, fmtJourMoisAn('2026-02-14'), 'nommé par ce jour');
    eq(c.points[1].centimes, g.centimes, 'le dernier point est le gain reçu, sans recalcul');
    eq(c.points[1].jour, JOUR, 'posé au jour');
    eq(c.points[1].label, trad('Auj.'), 'et nommé comme celui de la courbe de valeur');
    pres(c.points[0].valeur, 800, 'les valeurs tracées sont les centimes, en unités');
    eq(c.points[0].t, Date.parse('2026-02-14'), 'chaque point porte son instant');
  });

  test('sans photo d’un autre jour, rien ne se trace', () => {
    Fixture.poser();
    eq(trace().etat, 'vide', 'aucun relevé n’a pris de photo');
    Fixture.poser(s => { s.monthly.push(releve('2026-03-01', JOUR, 90000)); });
    eq(trace().etat, 'vide', 'une photo du jour même : le point du jour prévaut, et il est seul');
    eq(trace('2026-03-16').etat, 'trace', 'le lendemain, elle compte');
    eq(trace('2026-03-16').points.length, 2, 'la photo de la veille, puis le jour');
  });

  test('le gain du jour décide d’abord', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); s.positions[1].buyPrice = 0; });
    eq(trace().etat, 'reserves', 'une ligne sans prix d’achat sort du chiffre : il ne se compare à aucune photo');
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); s.positions = []; s.sales = []; });
    eq(trace().etat, 'incalculable', 'sans gain, pas de courbe');
    eq(courbeGainMarches(null, JOUR).etat, 'incalculable', 'ni sans rien recevoir');
  });

  test('ce qui ne se compare pas sort de la série, sans être remplacé', () => {
    const avec = plus => {
      Fixture.poser(s => {
        s.monthly.push(releve('2026-01-01', '2026-01-10', 70000));
        s.monthly.push({ ...releve('2026-02-01', '2026-02-14', 80000), ...plus });
      });
      return trace().points.map(p => p.centimes).join('|');
    };
    const sans = `70000|${GAIN_JOUR}`;
    eq(avec({}), `70000|80000|${GAIN_JOUR}`, 'deux photos admises');
    eq(avec({ v: {} }), sans, 'un relevé vide');
    eq(avec({ date: '2026-04-01', gainMarches: photo('2026-04-02', 80000) }), sans, 'un relevé daté après le jour');
    eq(avec({ gainMarches: photo('2026-02-31', 80000) }), sans, 'une date qui n’existe pas');
    eq(avec({ gainMarches: photo('2026-03-02', 80000) }), sans, 'une photo d’un autre mois que son relevé');
    eq(avec({ date: '2026-02-20' }), sans, 'une photo antérieure à la date de sa ligne');
    eq(avec({ gainMarches: photo('2026-02-14', 800.5) }), sans, 'des centimes décimaux');
    eq(avec({ gainMarches: photo('2026-02-14', 80000, { devise: 'USD' }) }), sans, 'une autre devise');
    eq(avec({ gainMarches: photo('2026-02-14', 80000, { convention: CONVENTION_GAIN_MARCHES + 1 }) }), sans,
      'une autre convention de calcul');
    eq(avec({ gainMarches: photo('2026-02-14', 80000, { sansBase: 1 }) }), sans, 'une ligne sans prix d’achat ce jour-là');
    eq(avec({ gainMarches: photo('2026-02-14', 80000, { ventesEcartees: 2 }) }), sans, 'une vente sans résultat ce jour-là');
    eq(avec({ gainMarches: { le: '2026-02-14', centimes: 80000 } }), sans, 'une photo sans devise ni réserves écrites');
  });

  test('aucune variation ne sort des entiers exacts', () => {
    /* Le plus grand entier exact en photo et -2 aujourd'hui : leur ecart ne
       s'ecrit plus exactement, et le stock plus la variation ferait -1. */
    const faux = 9007199254740991;
    eq((-2 - faux) + faux, -1, 'le contre-exemple : la somme perd une unité');
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', faux)); });
    eq(trace().etat, 'vide', 'une telle photo n’entre pas dans la série');
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
    const g = gainHorsVersements();
    eq(courbeGainMarches({ ...g, centimes: CENTIMES_GAIN_MAX + 1 }, JOUR).etat, 'incalculable',
      'un gain du jour hors borne ne ferme aucune courbe');
    eq(courbeGainMarches({ ...g, centimes: 0.5 }, JOUR).etat, 'incalculable', 'ni un gain qui n’est pas un entier de centimes');
    /* Aux deux bornes opposees, l'ecart le plus grand possible reste exact. */
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', CENTIMES_GAIN_MAX)); });
    const extreme = courbeGainMarches({ ...g, centimes: -CENTIMES_GAIN_MAX }, JOUR);
    eq(extreme.etat, 'trace', 'les deux bornes se tracent');
    const e = evolutionGainMarches(extreme);
    vrai(e.lignes.every(l => Number.isSafeInteger(l.centimes)), 'chaque ligne reste un entier exact');
    eq(e.lignes.reduce((s, l) => s + l.centimes, 0), -CENTIMES_GAIN_MAX, 'et leur somme est le gain du jour, à l’unité');
  });

  test('changer de devise principale retire les photos de l’ancienne', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
    eq(trace().etat, 'trace', 'en euros');
    Store.state.meta.devise = 'USD';
    eq(trace().etat, 'vide', 'en dollars, la photo en euros ne se compare plus');
    Store.state.meta.devise = 'EUR';
    eq(trace().etat, 'trace', 'et rien n’a été effacé');
  });

  test('les photos se rangent par leur jour, une par jour', () => {
    Fixture.poser(s => {
      s.monthly.push(releve('2026-03-01', '2026-03-05', 90000));
      s.monthly.push(releve('2026-02-10', '2026-02-14', 81000));
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.monthly.push(releve('2025-12-01', '2025-12-20', 0));
      s.monthly.push(releve('2026-01-01', '2026-01-10', -5000));
    });
    const pts = trace().points;
    eq(pts.map(p => p.jour).join('|'), `2025-12-20|2026-01-10|2026-02-14|2026-03-05|${JOUR}`,
      'l’ordre est celui des jours, quel que soit celui du journal');
    eq(pts.map(p => p.centimes).join('|'), `0|-5000|81000|90000|${GAIN_JOUR}`,
      'zéro et une perte sont des points ; de deux lignes du même jour, la plus tardive par sa date reste, même rangée avant l’autre');
    vrai(pts.every((p, i) => i === 0 || p.t > pts[i - 1].t), 'et les instants ne reculent jamais');
  });
});

suite('Les variations du gain nomment deux jours réels', () => {
  const { courbe } = GainReleves;
  const lignes = c => evolutionGainMarches(c).lignes;
  const ecrit = c => lignes(c).map(l => `${l.type}:${l.du || ''}>${l.au}=${l.centimes}`).join(' ');
  const somme = c => lignes(c).reduce((s, l) => s + l.centimes, 0);

  test('une photo : ce qui a changé depuis, puis le stock de ce jour-là', () => {
    const c = courbe([['2027-02-03', 18000]], '2027-03-10', 21000);
    eq(ecrit(c), 'depuis:2027-02-03>2027-03-10=3000 stock:>2027-02-03=18000', 'deux lignes');
    eq(evolutionGainMarches(c).total, 21000, 'le total est le gain du jour');
    eq(somme(c), 21000, 'et les lignes le refont');
  });

  test('trois ans de relevés : une borne par fin d’année photographiée', () => {
    const c = courbe([['2027-02-03', 18000], ['2027-06-01', 40000], ['2027-12-31', 82000],
                      ['2028-06-01', 150000], ['2029-01-02', 200000]], '2029-03-10', 231000);
    eq(ecrit(c), ['depuis:2029-01-02>2029-03-10=31000', 'entre:2027-12-31>2029-01-02=118000',
                  'entre:2027-02-03>2027-12-31=64000', 'stock:>2027-02-03=18000'].join(' '),
      'du plus récent au plus ancien, chaque ligne entre deux photos');
    eq(somme(c), 231000, 'la somme est le gain du jour, au centime');
  });

  test('la borne d’une fin d’année est la photo la plus proche du 31 décembre', () => {
    const debut = ['2027-03-01', 1000];
    eq(lignes(courbe([debut, ['2027-12-27', 2000], ['2028-01-02', 3000]], '2028-06-01', 5000))[0].du, '2028-01-02',
      'le 2 janvier est plus près que le 27 décembre');
    eq(lignes(courbe([debut, ['2027-12-29', 2000], ['2028-01-02', 3000]], '2028-06-01', 5000))[0].du, '2027-12-29',
      'à égalité, la plus ancienne');
    eq(lignes(courbe([debut, ['2027-12-24', 2000], ['2028-01-08', 3000]], '2028-06-01', 5000)).length, 2,
      'hors de la fenêtre du 25 décembre au 7 janvier, aucune borne');
    eq(lignes(courbe([debut, ['2027-12-25', 2000]], '2028-06-01', 5000))[0].du, '2027-12-25', 'le 25 décembre en est');
    eq(lignes(courbe([debut, ['2028-01-07', 2000]], '2028-06-01', 5000))[0].du, '2028-01-07', 'le 7 janvier aussi');
  });

  test('une fin d’année sans photo ne s’invente pas de clôture', () => {
    let c = courbe([['2027-03-01', 1000], ['2030-06-01', 4000]], '2031-02-01', 9000);
    eq(ecrit(c), 'depuis:2027-03-01>2031-02-01=8000 stock:>2027-03-01=1000',
      'quatre fins d’année sans photo : un seul intervalle');
    c = courbe([['2027-03-01', 1000], ['2029-12-30', 3000], ['2030-06-01', 4000]], '2031-02-01', 9000);
    eq(ecrit(c), ['depuis:2029-12-30>2031-02-01=6000', 'entre:2027-03-01>2029-12-30=2000',
                  'stock:>2027-03-01=1000'].join(' '),
      'les années sans borne se fondent dans l’intervalle qui les contient');
    eq(somme(c), 9000, 'et la somme tient');
  });

  test('la première photo et le jour ne sont jamais des clôtures de trop', () => {
    eq(ecrit(courbe([['2028-01-03', 1000], ['2028-06-01', 2000]], '2028-09-01', 5000)),
      'depuis:2028-01-03>2028-09-01=4000 stock:>2028-01-03=1000', 'une première photo de début janvier ouvre la liste');
    eq(ecrit(courbe([['2027-12-28', 1000], ['2028-01-20', 2000]], '2028-09-01', 5000)),
      'depuis:2027-12-28>2028-09-01=4000 stock:>2027-12-28=1000',
      'une première photo de fin décembre est sa propre borne');
    eq(ecrit(courbe([['2027-12-26', 1000], ['2028-01-02', 2000]], '2028-09-01', 5000)),
      'depuis:2028-01-02>2028-09-01=3000 entre:2027-12-26>2028-01-02=1000 stock:>2027-12-26=1000',
      'une photo plus proche du 31 décembre la suit : l’intervalle garde ses deux jours réels');
    eq(ecrit(courbe([['2027-06-01', 1000]], '2028-01-03', 5000)),
      'depuis:2027-06-01>2028-01-03=4000 stock:>2027-06-01=1000',
      'un jour de début janvier ferme le dernier intervalle sans devenir une borne');
    eq(ecrit(courbe([['2027-06-01', 1000], ['2027-12-30', 3000]], '2028-01-03', 5000)),
      'depuis:2027-12-30>2028-01-03=2000 entre:2027-06-01>2027-12-30=2000 stock:>2027-06-01=1000',
      'la photo de fin décembre, elle, en est une');
  });

  test('des centimes entiers, signés, sans reste', () => {
    const c = courbe([['2027-01-10', -12], ['2027-12-31', -1050]], '2028-02-01', 239);
    eq(ecrit(c), 'depuis:2027-12-31>2028-02-01=1289 entre:2027-01-10>2027-12-31=-1038 stock:>2027-01-10=-12',
      'une perte de départ, une perte qui se creuse, un gain qui revient');
    eq(somme(c), 239, 'la somme est le gain du jour');
    vrai(lignes(c).every(l => Number.isInteger(l.centimes)), 'chaque ligne est un entier de centimes');
  });

  test('sans courbe tracée, pas de lignes', () => {
    eq(evolutionGainMarches({ etat: 'vide', points: [] }), null, 'une série vide');
    eq(evolutionGainMarches(null), null, 'rien');
  });

  test('un jour se nomme avec son année, sauf au début d’un intervalle que sa fin date', () => {
    eq(fmtJourMoisAn('2027-02-03'), `3 ${moisCourts()[1]} 2027`, 'le jour, le mois, l’année');
    eq(fmtJourMoisAn('2027-02-03', false), `3 ${moisCourts()[1]}`, 'sans l’année quand on le demande');
    eq(fmtJourMoisAn(''), '', 'rien ne rend rien');
  });
});

suite('Ce que la carte de Marchés trace', () => {
  const { GAIN_JOUR, releve, vente } = GainReleves;
  const source = () => lireSource('assets/app-03-positions.js') || '';
  /* Les fonctions de la carte, evaluees hors de la vue. Les deux courbes
     retenues pour le montage se declarent ici : la vue les tient en dehors de
     la tranche lue. */
  const carte = () => {
    const v = source(), d = v.indexOf('function aideGainMarches('), f = v.indexOf('function sectionJour(', d);
    vrai(d >= 0 && f > d, 'les fonctions de la carte se lisent');
    return new Function('cls', 'aide', 'esc',
      'let courbeMarchesRendue = null, courbeGainRendue = null;\n' + v.slice(d, f)
      + '\nreturn { courbesMarches, carteGainSeul, blocGainMarches, gainAuCentime, ecrireGain, libelleEvolutionGain,'
      + ' rendues: () => ({ cm: courbeMarchesRendue, cg: courbeGainRendue }) };')(
      x => (x > 0 ? 'up' : x < 0 ? 'down' : 'flat'), texte => `[aide]${texte}[/aide]`, x => String(x));
  };
  const rendre = () => {
    const c = carte(), gain = gainHorsVersements(), courbes = c.courbesMarches(courbeMarches(), gain);
    return { ...courbes, ...c.rendues(), gain, haut: c.blocGainMarches(gain, courbes) };
  };
  const choix = html => /data-action="courbe-marches"/.test(html);
  const LEGENDE_VALEUR = 'Valeur du portefeuille, versements compris';
  const LEGENDE_GAIN = 'Gain hors versements, relevé par relevé';
  const PAUSE_VIDE = 'La courbe du gain est en pause : elle attend un relevé pris un autre jour, avec les montants du jour.';
  const PAUSE_RESERVES = 'La courbe du gain est en pause : le chiffre du jour laisse de côté une ligne ou une vente.';

  test('le modèle décide : deux mots seulement quand les deux courbes existent', () => {
    const v = (valeur, gain, pref) => { const r = vueCourbeMarches(valeur, gain, pref); return `${r.choix}|${r.montre}|${r.raison}`; };
    eq(v('trace', 'trace', 'valeur'), 'true|valeur|null', 'les deux : un choix, la valeur par défaut');
    eq(v('trace', 'trace', 'gain'), 'true|gain|null', 'les deux, le gain choisi');
    eq(v('trace', 'vide', 'valeur'), 'false|valeur|null', 'la valeur seule : la carte d’avant, sans un mot');
    eq(v('trace', 'vide', 'gain'), 'false|valeur|vide', 'le gain choisi ne se trace plus : la valeur, et pourquoi');
    eq(v('trace', 'reserves', 'gain'), 'false|valeur|reserves', 'de même avec des réserves');
    eq(v('trace', 'incalculable', 'gain'), 'false|valeur|null', 'un gain incalculable le dit déjà dans son bloc');
    eq(v('vide', 'trace', 'valeur'), 'false|gain|null', 'le gain seul se montre sans choix : aucune vue vide à proposer');
    eq(v('vide', 'vide', 'valeur'), 'false|null|null', 'ni l’une ni l’autre : rien');
    eq(v('vide', 'reserves', 'gain'), 'false|null|reserves', 'rien à tracer, mais la raison reste dite');
  });

  test('la mesure choisie s’enregistre, et seul l’écart au défaut s’écrit', () => {
    Fixture.poser();
    eq(preferenceCourbeMarches(), 'valeur', 'sans réglage, la valeur');
    ecrirePreferenceCourbeMarches('gain');
    eq(Store.state.meta.courbeMarches, 'gain', 'le gain s’écrit');
    eq(preferenceCourbeMarches(), 'gain', 'et se relit');
    ecrirePreferenceCourbeMarches('valeur');
    vrai(!('courbeMarches' in Store.state.meta), 'revenir à la valeur retire la clef');
    Store.state.meta.courbeMarches = 'semaine';
    eq(preferenceCourbeMarches(), 'valeur', 'une valeur inconnue rend le défaut');
    const actions = lireSource('assets/app-08-actions-marches.js') || '';
    vrai(/'courbe-marches'\(btn\) \{[\s\S]{0,400}ecrirePreferenceCourbeMarches\(mesure\);\s+Store\.save\(\); render\(\);/.test(actions),
      'le mot touché l’écrit et l’enregistre');
  });

  test('sans photo, la carte est celle d’avant', () => {
    Fixture.poser();
    const r = rendre();
    vrai(!choix(r.bloc), 'aucun choix ne se propose');
    vrai(r.bloc.includes(trad(LEGENDE_VALEUR)) && !r.bloc.includes(trad(LEGENDE_GAIN)), 'la courbe de valeur, et elle seule');
    vrai(!r.bloc.includes('ptf-pause') && !r.bloc.includes('ptf-evol'), 'sans phrase ni lignes de plus');
    vrai(r.cm && r.cm.etat === 'trace' && r.cg === null, 'le montage trace la valeur');
    eq(r.evolution, null, 'aucune variation à l’écran');
    vrai(!r.haut.includes('Chaque relevé pris') && !r.haut.includes(trad('Les relevés antérieurs ne sont pas reconstruits.')),
      'et l’aide du gain ne parle pas de relevés');
  });

  test('avec une photo, deux mots, et la valeur reste devant', () => {
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', 80000)); });
    const r = rendre();
    vrai(choix(r.bloc), 'les deux mots sont là');
    vrai(/data-courbe="valeur" class="on"\s+aria-pressed="true"/.test(r.bloc)
      && /data-courbe="gain" class=""\s+aria-pressed="false"/.test(r.bloc), 'la valeur est choisie');
    vrai(r.bloc.includes(trad(LEGENDE_VALEUR)) && !r.bloc.includes('ptf-evol'), 'la courbe de valeur est tracée');
    vrai(r.cm && r.cg === null, 'une seule courbe au montage');
    vrai(r.haut.includes(trad('Chaque relevé pris avec les montants du jour garde ce chiffre, et la courbe relie ces relevés. Une vente saisie plus tard, un prix d’achat corrigé ou une ligne ajoutée le font bouger le jour de la saisie, pas à leur date. Les relevés antérieurs ne sont pas reconstruits.')),
      'l’aide du gain dit d’où vient sa courbe');
  });

  test('le gain choisi : sa courbe, sa légende, ses variations', () => {
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.meta.courbeMarches = 'gain';
    });
    const r = rendre();
    vrai(/data-courbe="gain" class="on"\s+aria-pressed="true"/.test(r.bloc), 'le gain est choisi');
    vrai(r.bloc.includes(trad(LEGENDE_GAIN)) && !r.bloc.includes(trad(LEGENDE_VALEUR)), 'la légende dit ce que la courbe trace');
    vrai(r.bloc.includes(trad('Évolution du gain enregistré')), 'les lignes ont leur intitulé');
    vrai(r.bloc.includes(fmtJourMoisAn('2026-02-14')) && r.bloc.includes(trad('Aujourd’hui')), 'ses deux dates sont écrites');
    eq((r.bloc.match(/<dt>/g) || []).length, 2, 'une variation et le stock');
    vrai(r.bloc.includes(trad('Depuis le {d}').replace('{d}', fmtJourMoisAn('2026-02-14')))
      && r.bloc.includes(trad('Gain au {d}').replace('{d}', fmtJourMoisAn('2026-02-14'))), 'nommés par le jour de la photo');
    vrai(r.bloc.includes(`<dd class="up">${fmtSigned((GAIN_JOUR - 80000) / 100)}</dd>`)
      && r.bloc.includes(`<dd class="stock">${fmtSigned(800)}</dd>`), 'la variation à sa couleur, le stock sans');
    vrai(r.cm === null && r.cg && r.cg.points.length === 2, 'le montage trace le gain, et lui seul');
    eq(r.cg.points[1].centimes, r.gain.centimes, 'son dernier point est le chiffre écrit au-dessus');
    eq(r.evolution.lignes.reduce((s, l) => s + l.centimes, 0), r.gain.centimes, 'et ses lignes le refont');
    const montage = source().slice(source().indexOf('function mountPositions()'));
    vrai(/\.\.\.\(cg \? \{ zero: true, format: v => ecrireGain\(Math\.round\(v \* 100\), cg\.auCentime\) \}/.test(montage),
      'au montage, seul le gain se trace autour de zéro');
  });

  test('le gain choisi qui ne se trace plus : la valeur, une phrase, et la préférence reste', () => {
    Fixture.poser(s => { s.meta.courbeMarches = 'gain'; });
    let r = rendre();
    vrai(!choix(r.bloc) && r.bloc.includes(trad(LEGENDE_VALEUR)), 'la courbe de valeur reprend sa place, sans choix');
    vrai(r.bloc.includes(trad(PAUSE_VIDE)), 'et la carte dit ce que la courbe du gain attend');
    eq(Store.state.meta.courbeMarches, 'gain', 'la préférence n’est pas effacée');
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.meta.courbeMarches = 'gain';
      s.positions[1].buyPrice = 0;
    });
    r = rendre();
    vrai(r.bloc.includes(trad(PAUSE_RESERVES)) && !r.bloc.includes('ptf-evol'), 'des réserves le jour même : l’autre phrase');
    eq(Store.state.meta.courbeMarches, 'gain', 'la préférence reste encore');
    Store.state.positions[1].buyPrice = 70;
    r = rendre();
    vrai(r.bloc.includes(trad(LEGENDE_GAIN)) && r.cg, 'et la courbe du gain revient dès qu’elle se trace');
  });

  test('le gain se trace sans la valeur : seul, et sans choix', () => {
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.comptes.find(c => c.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
    });
    eq(courbeMarches().etat, 'vide', 'la courbe de valeur ne se compare pas aux relevés');
    const r = rendre();
    vrai(!choix(r.bloc), 'aucun choix : il n’y a qu’une vue');
    vrai(r.bloc.includes(trad(LEGENDE_GAIN)) && r.cg && r.cm === null, 'la courbe du gain se montre seule');
  });

  test('la dernière position vendue garde le chemin de son gain', () => {
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 80000));
      s.positions = [];
      s.sales = [vente('a')];
    });
    const c = carte(), html = c.carteGainSeul(), r = c.rendues();
    vrai(/class="card ptf-gain-seul"/.test(html), 'la carte du gain seul');
    vrai(html.includes(trad(LEGENDE_GAIN)) && html.includes('id="ptfSpark"'), 'avec la courbe du gain');
    vrai(!choix(html), 'et sans choix, faute de courbe de valeur');
    vrai(r.cg && r.cm === null, 'le montage la trace');
    eq(r.cg.points[1].centimes, 10000, 'elle finit sur le gain réalisé');
    /* La meme carte, rendue de nouveau sans gain : ce qu'elle avait retenu
       pour le montage ne doit pas survivre au rendu suivant. */
    Fixture.poser(s => { s.positions = []; s.sales = []; });
    eq(c.carteGainSeul(), '', 'sans gain calculable, la carte ne se rend pas');
    vrai(c.rendues().cg === null && c.rendues().cm === null, 'et rien ne reste à monter du rendu précédent');
    /* De meme apres la carte du portefeuille, qui avait retenu la valeur. */
    Fixture.poser();
    c.courbesMarches(courbeMarches(), gainHorsVersements());
    vrai(c.rendues().cm && c.rendues().cm.etat === 'trace', 'la carte du portefeuille retient la courbe de valeur');
    Fixture.poser(s => { s.positions = []; s.sales = [vente('a')]; });
    vrai(c.carteGainSeul().includes('ptf-gain-seul'), 'puis la carte du gain seul, sans courbe');
    vrai(c.rendues().cg === null && c.rendues().cm === null, 'ne monte pas la courbe de l’écran précédent');
  });

  test('le chiffre, ses deux lignes et les variations s’écrivent à la même précision', () => {
    const c = carte();
    const evolution = lignes => ({ total: lignes.reduce((s, l) => s + l, 0), lignes: lignes.map(x => ({ centimes: x })) });
    const g = { centimes: 105000, centimesLatent: 105000, centimesRealise: null };
    vrai(!c.gainAuCentime(g), 'un seul terme, aucune variation : à l’euro');
    vrai(!c.gainAuCentime(g, evolution([103951, 1049])), '1 040 et 10 font 1 050 : à l’euro');
    vrai(c.gainAuCentime(g, evolution([103950, 1050])), '1 040 et 11 feraient 1 051 sous 1 050 : au centime');
    vrai(c.gainAuCentime({ centimes: 3098, centimesLatent: 1049, centimesRealise: 2049 }),
      'les deux termes seuls peuvent aussi l’exiger');
    eq(c.ecrireGain(103950, true), '+' + fmtEUR(1039.5, 2), 'au centime, signé');
    eq(c.ecrireGain(-1050, true), '−' + fmtEUR(10.5, 2), 'une perte aussi');
    eq(c.ecrireGain(103951, false), fmtSigned(1039.51), 'à l’euro, comme le reste de la carte');
    /* Dans la carte : une photo a 10,50 fait passer le chiffre du haut et ses
       lignes au centime avec elle. */
    Fixture.poser(s => {
      s.monthly.push(releve('2026-02-01', '2026-02-14', 1050));
      s.meta.courbeMarches = 'gain';
    });
    const r = rendre();
    vrai(r.cg.auCentime, 'la carte passe au centime');
    vrai(r.bloc.includes(`<dd class="stock">+${fmtEUR(10.5, 2)}</dd>`) && r.bloc.includes(`+${fmtEUR(1039.5, 2)}`),
      'ses variations');
    vrai(r.haut.includes(`+${fmtEUR(1050, 2)}`), 'et le chiffre du haut, qu’elles refont');
    Store.state.meta.courbeMarches = 'valeur';
    vrai(rendre().haut.includes(fmtSigned(1050)) && !rendre().haut.includes(fmtEUR(1050, 2)),
      'sans les variations à l’écran, le chiffre reste à l’euro');
  });

  test('aux bornes des centimes, chaque ligne s’écrit encore au centime près', () => {
    /* Le stock a la borne et le gain du jour a la borne opposee : la plus
       grande variation possible. Chaque montant ecrit doit porter exactement
       les chiffres de ses centimes ; divise par cent, un ecart plus grand
       s'arrondirait au centime voisin. */
    const { ecrireGain } = carte();
    const chiffres = texte => texte.replace(/\D/g, '');
    Fixture.poser(s => { s.monthly.push(releve('2026-02-01', '2026-02-14', CENTIMES_GAIN_MAX)); });
    const g = { ...gainHorsVersements(), centimes: -CENTIMES_GAIN_MAX };
    const e = evolutionGainMarches(courbeGainMarches(g, '2026-03-15'));
    eq(e.lignes.map(l => l.centimes).join('|'), `${-2 * CENTIMES_GAIN_MAX}|${CENTIMES_GAIN_MAX}`, 'la variation, puis le stock');
    for (const c of [...e.lignes.map(l => l.centimes), e.total, -2 * CENTIMES_GAIN_MAX + 1, 2 * CENTIMES_GAIN_MAX - 1])
      eq(chiffres(ecrireGain(c, true)), String(Math.abs(c)), `les chiffres écrits sont ceux des centimes : ${c}`);
    vrai(ecrireGain(e.lignes[0].centimes, true).startsWith('−') && ecrireGain(e.lignes[1].centimes, true).startsWith('+'),
      'avec leur signe');
  });

  test('une variation se nomme par ses deux jours', () => {
    const { libelleEvolutionGain } = carte();
    eq(libelleEvolutionGain({ type: 'stock', au: '2027-02-03' }),
      trad('Gain au {d}').replace('{d}', fmtJourMoisAn('2027-02-03')), 'le stock, par le jour où il a été relevé');
    eq(libelleEvolutionGain({ type: 'depuis', du: '2029-01-02', au: '2029-03-10' }),
      trad('Depuis le {d}').replace('{d}', fmtJourMoisAn('2029-01-02')), 'l’intervalle en cours, par son début');
    eq(libelleEvolutionGain({ type: 'entre', du: '2027-02-03', au: '2027-12-31' }),
      trad('Du {a} au {b}').replace('{a}', fmtJourMoisAn('2027-02-03', false)).replace('{b}', fmtJourMoisAn('2027-12-31')),
      'dans la même année, elle ne s’écrit qu’une fois');
    eq(libelleEvolutionGain({ type: 'entre', du: '2027-12-31', au: '2029-01-02' }),
      trad('Du {a} au {b}').replace('{a}', fmtJourMoisAn('2027-12-31')).replace('{b}', fmtJourMoisAn('2029-01-02')),
      'sur deux années, chacune porte la sienne');
    const bloc = source().slice(source().indexOf('function blocCourbeGain('), source().indexOf('function courbesMarches('));
    vrai(!/%|fmtPct|fmtSignedPct/.test(bloc.replace(/\/\*[\s\S]*?\*\//g, '')), 'et aucune ne porte de pourcentage');
  });

  test('le tracé ancre l’aplat d’une grandeur signée sur zéro', () => {
    const g = lireSource('assets/charts.js') || '';
    vrai(g, 'les graphiques doivent être lisibles pour ce contrôle');
    vrai(/const yDepart = y\(zero \? 0 : values\[0\]\);/.test(g), 'sous `zero`, le niveau de référence est zéro');
    vrai(/const sousDepart = !!opts\.relief && !!baisse && \(zero\s+\|\| \(!!opts\.sousDepart && values\.some\(v => y\(v\) - yDepart >= 1\)\)\);/.test(g),
      'et l’aplat s’y ancre toujours, qu’une valeur passe dessous ou non');
    vrai(/Math\.min\(\.\.\.values, \.\.\.\(zero \? \[0\] : \[\]\)\)/.test(g) && /Math\.max\(\.\.\.values, \.\.\.\(zero \? \[0\] : \[\]\)\)/.test(g),
      'zéro entre dans le cadrage');
  });
});

finDePartieDeTests('tests/45-gain-releve-par-releve.tests.js');
