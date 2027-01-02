partieDeTests('tests/44-pas-graphique-ventes.tests.js');
/* ------------------------------------------------------------------
   Le pas des barres du graphique des ventes : les mois du bilan regroupes
   par trimestre ou par annee civile. Un groupe ne cree ni ne perd un centime,
   et la courbe du cumul garde un point par mois. Montants fictifs.
   ------------------------------------------------------------------ */
suite('Le pas du graphique des ventes : mois, trimestre, année', () => {
  /* Une suite de mois consecutifs, tels que `bilanJournalVentes` les rend.
     Un nombre : des ventes au resultat connu. `null` : des ventes dont aucune
     n'a de resultat fiable. `undefined` : aucun mois de vente. Un objet
     `{ connu }` : un resultat connu a cote d'une vente qui n'en a pas. */
  const mois = (debut, valeurs) => {
    const depart = Number(debut.slice(0, 4)) * 12 + Number(debut.slice(5)) - 1;
    let cumul = 0;
    return valeurs.map((v, i) => {
      const partiel = v !== null && typeof v === 'object';
      const montant = partiel ? v.connu : v;
      const connu = typeof montant === 'number';
      if (connu) cumul += Math.round(montant * 100);
      const rang = depart + i;
      return { mois: `${Math.floor(rang / 12)}-${String(rang % 12 + 1).padStart(2, '0')}`,
        montant: v === null ? null : connu ? montant : 0, cumul: cumul / 100,
        incomplet: v === null || partiel, connu };
    });
  };
  /* De mars 2017 a janvier 2027 : 119 mois, deux annees partielles, des mois
     sans vente, des gains et des pertes au centime. */
  const longue = () => mois('2017-03', Array.from({ length: 119 }, (_, i) =>
    (i % 3 === 1 ? undefined : Math.round(((i * 37) % 211 - 90) * 7.13 * 100) / 100)));
  const somme = liste => liste.reduce((s, x) => s + Math.round((x.montant ?? 0) * 100), 0);

  test('à chaque pas, la somme des groupes vaut la somme des mois et le cumul finit au même montant', () => {
    const m = longue();
    for (const [pas, combien] of [['mois', 119], ['trimestre', 41], ['annee', 11]]) {
      const g = regrouperMoisVentes(m, pas);
      eq(g.length, combien, `le nombre de groupes au pas « ${pas} »`);
      eq(somme(g), somme(m), `la somme des groupes au pas « ${pas} »`);
      eq(g.at(-1).cumul, m.at(-1).cumul, `le cumul final au pas « ${pas} »`);
      eq(g.reduce((s, x) => s + x.points.length, 0), m.length, `chaque mois garde un point et un seul au pas « ${pas} »`);
      eq(g.flatMap(x => x.points.map(p => p.cumul)).join(), m.map(x => x.cumul).join(),
        `la courbe reprend le cumul de chaque mois, dans l’ordre, au pas « ${pas} »`);
      let compte = 0;
      for (const x of g) {
        compte += Math.round(x.montant * 100);
        eq(Math.round(x.cumul * 100), compte, `le cumul du groupe ${x.cle} est la somme des groupes jusqu’à lui`);
      }
    }
  });

  test('un groupe est un trimestre civil ou une année civile, partiels compris', () => {
    const m = longue();
    const t = regrouperMoisVentes(m, 'trimestre');
    eq([t[0].cle, t[0].debut, t[0].fin, t[0].annee, t[0].rang].join(), '2017-T1,2017-03,2017-03,2017,1', 'le premier trimestre n’a que mars');
    eq([t[1].cle, t[1].debut, t[1].fin].join(), '2017-T2,2017-04,2017-06');
    eq([t.at(-1).cle, t.at(-1).debut, t.at(-1).fin].join(), '2027-T1,2027-01,2027-01', 'le dernier n’a que janvier');
    const a = regrouperMoisVentes(m, 'annee');
    eq([a[0].cle, a[0].debut, a[0].fin, a[0].rang].join(), '2017,2017-03,2017-12,', 'la première année commence en mars');
    eq(a[0].points.length, 10);
    eq(a[1].points.length, 12);
    eq([a.at(-1).cle, a.at(-1).debut, a.at(-1).fin].join(), '2027,2027-01,2027-01');
    const parMois = regrouperMoisVentes(m, 'mois');
    eq([parMois[0].cle, parMois[0].rang, parMois.at(-1).cle, parMois.at(-1).rang].join(), '2017-03,3,2027-01,1');
  });

  test('un mois se place dans la bande de son groupe à sa position civile', () => {
    const m = longue();
    const a = regrouperMoisVentes(m, 'annee');
    pres(a[0].points[0].place, 2.5 / 12, 'mars dans son année');
    pres(a[0].points.at(-1).place, 11.5 / 12, 'décembre dans son année');
    pres(a.at(-1).points[0].place, 0.5 / 12, 'janvier dans la dernière année');
    const t = regrouperMoisVentes(m, 'trimestre');
    pres(t[0].points[0].place, 2.5 / 3, 'mars dans son trimestre');
    eq(t[1].points.map(p => p.place.toFixed(4)).join(), [0.5 / 3, 1.5 / 3, 2.5 / 3].map(x => x.toFixed(4)).join(), 'avril, mai, juin');
    vrai(regrouperMoisVentes(m, 'mois').every(g => g.points.length === 1 && g.points[0].place === 0.5), 'au mois, le point est au centre');
  });

  test('un groupe sans aucun résultat connu n’a pas de montant, et un zéro connu reste un zéro', () => {
    const trimestre = valeurs => regrouperMoisVentes(mois('2026-01', valeurs), 'trimestre')[0];
    const lire = g => `${g.montant}|${g.incomplet}`;
    eq(lire(trimestre([undefined, undefined, undefined])), '0|false', 'trois mois sans vente');
    eq(lire(trimestre([null, undefined, undefined])), 'null|true', 'une vente inconnue, deux mois sans vente');
    eq(lire(trimestre([0, null, undefined])), '0|true', 'une vente fiable à zéro, une inconnue');
    eq(lire(trimestre([100, -100, null])), '0|true', 'un gain, la même perte, une inconnue');
    eq(lire(trimestre([100, null, undefined])), '100|true', 'un gain, une inconnue, un mois sans vente');
    eq(lire(trimestre([{ connu: 40 }, 2.5, undefined])), '42.5|true', 'un mois partiel garde son montant connu');
    const annee = regrouperMoisVentes(mois('2026-01', [null, 0.1, 0.2, undefined]), 'annee')[0];
    eq(lire(annee), '0.3|true', 'les centimes s’additionnent sans dérive');
  });

  test('le pas d’ouverture est le plus fin qui reste lisible : 4 ans au mois, 12 ans au trimestre', () => {
    eq([1, 12, 48].map(pasParDefautVentes).join(), 'mois,mois,mois');
    eq([49, 144].map(pasParDefautVentes).join(), 'trimestre,trimestre');
    eq([145, 400].map(pasParDefautVentes).join(), 'annee,annee');
    eq(PAS_VENTES.join(), 'mois,trimestre,annee');
  });

  test('le bilan dit, mois par mois, s’il porte un résultat connu', () => {
    const vente = (id, champs = {}) => ({ id, date: '2026-01-08', name: 'Élan fictif', isin: 'TEST-ELAN',
      account: 'cto_fictif', currency: 'EUR', qty: 1, price: 115.26, gross: 115.26, buyPrice: 100,
      invested: 100, realised: 15.26, ...champs });
    Fixture.poser(s => {
      s.comptes.push({ id: 'cto_fictif', type: 'cto', libelle: 'CTO Fictif Nord', cash: [], lignes: [] });
      s.sales = [
        vente('gain'),
        vente('neutre', { date: '2026-03-04', gross: 100, realised: 0 }),
        vente('inconnue', { date: '2026-04-02', realised: null }),
        vente('connue', { date: '2026-05-06' }),
        vente('a-cote', { date: '2026-05-20', realised: null }),
      ];
    });
    const b = bilanJournalVentes(journalVentes({ range: '2026', perimetre: 'marches' }).lignes, '2026');
    eq(b.mois.slice(0, 5).map(m => `${m.montant}|${m.connu}|${m.incomplet}`).join(' '),
      '15.26|true|false 0|false|false 0|true|false null|false|true 15.26|true|true');
    const t = regrouperMoisVentes(b.mois, 'trimestre');
    eq(t.length, 4);
    eq(`${t[0].montant}|${t[0].incomplet} ${t[1].montant}|${t[1].incomplet}`, '15.26|false 15.26|true');
    pres(t.at(-1).cumul, 30.52, 'le cumul de l’année');
  });

  test('chaque pas a son titre, sa légende, son tableau et sa réserve en anglais', () => {
    const phrases = ['Pas du graphique', 'Mois', 'Trimestre', 'Année', 'T{n} {a}',
      'Résultat mensuel et cumul', 'Résultat trimestriel et cumul', 'Résultat annuel et cumul',
      'Barres · résultat du mois. Courbe · cumul des montants connus.',
      'Barres · résultat du trimestre. Courbe · cumul mensuel des montants connus.',
      'Barres · résultat de l’année. Courbe · cumul mensuel des montants connus.',
      'Montants par mois', 'Montants par trimestre', 'Montants par année',
      'Une partie du résultat de ce mois est inconnue.',
      'Une partie du résultat de ce trimestre est inconnue.',
      'Une partie du résultat de cette année est inconnue.'];
    for (const p of phrases) vrai(I18N.en[p] && I18N.en[p] !== p, `sans traduction : ${p}`);
  });
});

finDePartieDeTests('tests/44-pas-graphique-ventes.tests.js');
