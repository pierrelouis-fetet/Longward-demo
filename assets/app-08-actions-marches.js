/*! Longward — personal wealth dashboard
 *  Copyright (C) 2026 Longward
 *  Licensed under the GNU Affero General Public License, version 3 or later.
 *  Source: https://github.com/pierrelouis-fetet/Longward-demo
 *  Distributed WITHOUT ANY WARRANTY. See the LICENSE file for the full terms.
 */
Object.assign(ACTIONS, {
  'sales-range'(btn) {
    const v = String(btn.dataset.range ?? btn.dataset.year ?? btn.value ?? '');
    if (v !== 'all' && !estAnnee(v)) return;
    salesRange = v;
    JOURNAUX.ventes.titre = null;
    render();
  },
  'sales-account'(sel) {
    choisirCompteJournalVentes(sel.value === '*' ? null : sel.value);
    document.querySelector('[data-action-change="sales-account"]')?.focus({ preventScroll: true });
  },
  'ventes-compte'(btn) {
    journalDeroule = true;
    choisirCompteJournalVentes(btn.dataset.i);
    ouvrirOperationsVentes();
  },
  'ventes-retour-comptes'() {
    choisirCompteJournalVentes(null);
    const titre = $('#titreVentesParCompte') || document.querySelector('[data-action-change="sales-account"]');
    titre?.focus({ preventScroll: true });
    titre?.scrollIntoView({ block: 'center' });
  },
  'ventes-titre'(btn) {
    JOURNAUX.ventes.titre = { cle: btn.dataset.titre, nom: btn.dataset.nom };
    ouvrirOperationsVentes();
  },
  'ventes-titre-effacer'() {
    JOURNAUX.ventes.titre = null;
    remplirJournal('ventes');
    $('#pliVentes summary')?.focus();
  },
  async 'del-sale'(btn) {
    const i = +btn.dataset.i;
    const v = Store.state.sales[i];
    if (!v) return;
    if (v.declaree) {
      if (!await askConfirm(`${trad('Retirer')} ${guill(v.name)} ${trad('du journal ?')}\n\n`
        + trad("Cette vente était déclarée pour mémoire : elle n'avait rien écrit "
        + "d'autre, il n'y a rien à défaire. Réversible avec Ctrl+Z."),
        { ok: 'Retirer du journal', danger: true })) return;
      const avant = structuredClone(Store.state);
      const r = annulerVente(i);
      if (!r || r.erreur) { toast((r && r.erreur) || trad('Rien n’a été modifié.')); return; }
      Store.addBackup('avant retrait d’une vente déclarée', avant);
      fermerApercuSi('vente');
      Store.save(); render();
      toast(trad('Vente retirée du journal'));
      return;
    }
    const refus = verifierAnnulation(i);
    if (refus) { toast(refus); return; }
    if (v.typeActif === 'bien') { await annulerVenteDeBien(i, v); return; }
    if (v.cession) { await annulerCessionDePlacement(i, v); return; }
    const ou = v.cashAccount ? ACC[v.cashAccount]?.label || compteById(v.cashAccount)
      && nomCompteV2(compteById(v.cashAccount)) || 'le cash' : null;
    if (!await askConfirm(trad('Annuler cette vente ?') + '\n'
      + `${v.name}, ${num(v.qty)} × ${fmtCur(num(v.price), v.currency)}, ${fmtSigned(v.realised)}.\n\n`
      + trad('Les {n} titres reviennent sur leur ligne').replace('{n}', num(v.qty))
      + (ou ? ` ${trad('et {m} repartent de {ou}').replace('{m}', fmtEUR(num(v.gross))).replace('{ou}', ou)}` : '')
      + `, ${trad('et la vente quitte le journal.')}\n\n`
      + trad("Le total ne revient pas forcément à l'euro d'avant : les titres rendus valent le "
      + 'cours du jour. Réversible avec Ctrl+Z.'), { ok: 'Annuler la vente', danger: true })) return;
    const avant = structuredClone(Store.state);
    const r = annulerVente(i);
    if (!r || r.erreur) { toast((r && r.erreur) || trad('Rien n’a été modifié.')); return; }
    Store.addBackup('avant annulation de vente', avant);
    fermerApercuSi('vente');
    refreshAccounts();
    Store.save(); render();
    toast(`${trad('Vente annulée,')} ${num(v.qty)} ${trad('titres rendus')}`);
  },
  async 'sell-position'() {
    const v = await askSale();
    if (!v) return;
    if (v.passee) {
      const d = declarerVente(v);
      if (d.erreur) { toast(d.erreur); return; }
      Store.save(); render();
      toast(`${guill(v.name)} ${trad('ajoutée au journal')} · ${fmtSigned(num(v.realised))}`);
      return;
    }
    const avant = structuredClone(Store.state);
    const a = sellPosition(v);
    if (!a || a.erreur) { toast((a && a.erreur) || trad('Vente impossible')); return; }
    Store.addBackup('avant vente', avant);
    Store.save(); render();
    const ou = v.cashAccount
      ? ` · ${trad('encaissé sur')} ${ACC[v.cashAccount]?.label || trad('le cash')}` : '';
    toast(a.realised == null ? `${trad('Vente enregistrée')} · ${trad('Résultat non calculable : prix de revient non renseigné')}${ou}`
      : `${a.realised >= 0 ? trad('Plus-value') : trad('Moins-value')} ${trad('de')} ${fmtSigned(a.realised)}${ou}`);
  },
  /* Ajouter une ligne : un seul chemin, et c'est la recherche.

     Deux surfaces pour un seul travail, c'est le defaut que ce projet defait
     partout ailleurs : on ne les met pas cote a cote, on en garde une. Le bouton
     ouvre donc la recherche, et la saisie a la main reste au pied de cette
     carte, pour un titre sans ISIN ou cote nulle part.

     Le drapeau plutot qu'un `requestAnimationFrame` : changer de vue passe par
     `hashchange`, donc le champ n'existe pas encore au retour de cette
     fonction. `render()` le consomme quand la carte est posee. */
  'ajouter-ligne'(btn) {
    compteVisePourAjout = btn?.dataset.compte || null;
    ouvrirRechercheApresRendu = true;
    if (location.hash.startsWith('#/positions')) render();
    else location.hash = '#/positions';
  },

  async 'add-position'() {
    const v = await askForm({
      titre: trad('Nouvelle ligne de titres'),
      sous: trad('L’ISIN suffit : le symbole et le cours se remplissent à la prochaine actualisation'),
      lie: [{ de: 'assetClass', vers: 'account', options: comptesPourListe,
              prefere: c => compteDeDepart(c),
              vide: 'aucun compte ne peut porter cette classe' },
            ...liensCompteParDefaut(() => ($('#f_assetClass') || {}).value || 'actions', true)],
      champs: [
        { cle: 'name', label: 'Nom', type: 'texte', requis: true, max: NOM_LIGNE_MAX,
          exemple: 'ex. MSCI World',
          aide: trad('{n} caractères au plus : ce nom se lit dans une colonne de tableau. '
            + 'Le nom officiel du titre reste sur sa fiche').replace('{n}', NOM_LIGNE_MAX) },
        { cle: 'isin', label: 'ISIN', type: 'texte', exemple: 'ex. IE000OJ5TQP4',
          aide: trad('douze caractères, laisse vide si tu saisis le cours à la main') },
        { cle: 'assetClass', label: trad('Classe d’actif'), type: 'liste', options: OPTIONS_CLASSE, valeur: 'actions' },
        { cle: 'role', label: 'Rôle', type: 'liste', options: OPTIONS_ROLE, valeur: 'satellite',
          aide: trad('coeur de portefeuille ou pari satellite') },
        /* `nomCompte()` rend un champ de renommage, pas un libelle : dans une
           liste deroulante il s'afficherait comme du HTML brut. */
        { cle: 'account', label: 'Compte', type: 'liste', options: comptesPourListe('actions'),
          valeur: compteDeDepart('actions'), aide: trad('limité aux comptes compatibles') },
        champCompteParDefaut('actions', compteDeDepart('actions')),
        { cle: 'qty', label: 'Quantité', type: 'nombre', exemple: '0' },
        { cle: 'buyPrice', label: trad('Prix de revient unitaire'), type: 'nombre', exemple: '0' },
        { cle: 'currency', label: 'Devise', type: 'liste', options: CURRENCIES.map(c => [c, c]), valeur: 'EUR' },
        { cle: 'dateAchat', label: trad('Date d’achat'), type: 'date', valeur: todayISO(),
          aide: DATE_ACHAT_AIDE },
        { cle: 'manual', label: trad('Valeur saisie à la main'), type: 'case',
          aide: trad('coche si aucun cours ne peut être récupéré') },
      ],
    });
    if (!v) return;
    if (!v.account) { toast(trad('Ouvre d’abord un compte qui accepte cette catégorie')); return; }
    const isin = v.isin.toUpperCase();
    if (isin && !isinIsValid(isin)) toast(trad('ISIN accepté, mais sa clé de contrôle est incorrecte'));
    Store.state.positions.push({
      id: 'p' + Date.now(), name: v.name, isin, symbol: '', currency: v.currency,
      qty: v.qty, buyPrice: v.buyPrice, price: 0, fx: 1,
      assetClass: v.assetClass, role: v.role, account: v.account, manual: v.manual,
      dateAchat: v.dateAchat || '',
    });
    poserCompteParDefaut(v.assetClass, v.account, !!v[CLE_CASE_DEFAUT]);
    Store.save(); render();
    toast(`${guill(v.name)} ${trad('ajoutée')}`);
  },
  'marches-editer'() {
    marchesEdition = true;
    marchesFocus = { titre: true };
    retourHautDemande = true;
    render(); retourHaptique();
  },
  'marches-terminer'() {
    marchesEdition = false;
    retourHautDemande = true;
    render(); retourHaptique();
    $('.sous-onglets button.on')?.focus({ preventScroll: true });
  },
  'marches-monter'(btn) { deplacerSurMarches(btn.dataset.carte, -1); },
  'marches-descendre'(btn) { deplacerSurMarches(btn.dataset.carte, 1); },
  'marches-visibilite'(btn) {
    const id = btn.dataset.carte;
    if (!basculerCarteMarches(id)) return;
    Store.save();
    marchesAnnonce = trad(dispositionMarches().masquees.includes(id) ? '{c}, carte masquée' : '{c}, carte affichée')
      .replace('{c}', NOMS_CARTES_MARCHES[id]());
    marchesFocus = { carte: id, action: 'marches-visibilite' };
    render(); retourHaptique();
  },
  'marches-retablir'() {
    retablirDispositionMarches();
    Store.save();
    marchesAnnonce = trad('Disposition par défaut rétablie');
    marchesFocus = { titre: true };
    retourHautDemande = true;
    render(); retourHaptique();
  },
  async 'achat-noter'() {
    const v = await askForm({
      titre: trad('Noter un achat passé'),
      sous: trad('Pour mémoire : cet achat ne modifie ni les titres, ni le prix de revient, ni les espèces.'),
      ok: 'Enregistrer', champs: champsAchat(), valide: erreurAchat,
    });
    if (!v) return;
    const r = declarerAchat(v);
    if (r.erreur) { toast(r.erreur); return; }
    Store.save(); render();
    toast(`${guill(r.achat.name)} ${trad('ajouté au journal')}`);
  },
  async 'achat-modifier'(btn) {
    const id = btn.dataset.i;
    const a = (Store.state.purchases || []).find(x => x.id === id);
    if (!a) return;
    const v = await askForm({
      titre: trad('Modifier cet achat'),
      sous: trad('Pour mémoire : cet achat ne modifie ni les titres, ni le prix de revient, ni les espèces.'),
      ok: 'Enregistrer', valide: erreurAchat,
      champs: [...champsAchat(a),
        { cle: 'supprimer', label: trad('Retirer cet achat du journal'), type: 'case',
          aide: trad('L’achat disparaît du journal en validant. Rien d’autre ne bouge.') }],
    });
    if (!v) return;
    if (v.supprimer) {
      if (!await askConfirm(`${trad('Retirer cet achat du journal ?')}\n\n${a.name}, ${fmtDate(a.date)}`,
        { ok: 'Retirer du journal', danger: true })) return;
      Store.addBackup('avant retrait d’un achat du journal');
      retirerAchat(id);
      Store.save(); render();
      toast(trad('Achat retiré du journal'));
      return;
    }
    const r = modifierAchat(id, v);
    if (r.erreur) { toast(r.erreur); return; }
    Store.save(); render();
    toast(`${guill(r.achat.name)} ${trad('modifié')}`);
  },
  'filtrer-role'(btn) { posRole = btn.dataset.role; render(); },
  /* Deux routeurs de `change` visent ce selecteur -- le generique, et celui des
     `select.annee` dont il porte la classe pour l'habillage et la garde des
     16 px. Le second appel arrive avec la meme valeur : on ne re-rend pas. */
  'filtrer-compte-titres'(sel) {
    const v = sel?.value ?? sel?.dataset?.year;
    if (v == null || v === posCompte) return;
    posCompte = v; render();
  },
  'jour-detail'() {
    const avant = hauteurJourLignes();
    jourDeplie = !jourDeplie;
    render();
    deroulerJour(avant);
  },
  'sort-positions'(th) {
    const key = th.dataset.key;
    const tri = triPositions();
    poserTriPositions(key, tri.key === key && tri.dir === 'desc' ? 'asc' : 'desc');
    render();
  },
  async 'trier-positions'() {
    const tri = triPositions();
    const v = await askOptions({
      titre: trad('Trier les lignes'),
      valeur: tri.key,
      options: TRI_POSITIONS_CHOIX.map(([k, l]) => ({
        v: k, l: trad(l),
        sous: k !== tri.key ? '' : tri.dir === 'desc' ? trad('décroissant') : trad('croissant'),
      })),
    });
    if (v == null) return;
    poserTriPositions(v, v === tri.key && tri.dir === 'desc' ? 'asc' : 'desc');
    render();
  },
  /* Le journal n'a pas de borne propre : il suit la periode de la page, et les
     annees sont des crans de la meme plage, servis par `sales-range`. */
  'open-sale'(btn) { openApercu('vente', btn.dataset.i); },
  'tri-ventes'(btn) { triVentes = btn.dataset.tri; render(); },
  'pas-ventes'(btn) {
    if (!PAS_VENTES.includes(btn.dataset.pas)) return;
    pasVentes = btn.dataset.pas;
    actualiserBilanVentes();
    document.querySelector(`[data-action="pas-ventes"][data-pas="${pasVentes}"]`)?.focus({ preventScroll: true });
  },
  'courbe-marches'(btn) {
    const mesure = btn.dataset.courbe === 'gain' ? 'gain' : 'valeur';
    if (mesure === preferenceCourbeMarches()) return;
    ecrirePreferenceCourbeMarches(mesure);
    Store.save(); render();
    document.querySelector(`[data-action="courbe-marches"][data-courbe="${mesure}"]`)?.focus({ preventScroll: true });
  },
  'journal-effacer'(btn) {
    const cle = btn.dataset.journal;
    if (!JOURNAUX[cle]) return;
    JOURNAUX[cle].requete = '';
    const champ = document.querySelector(`.journal-filtre-champ[data-journal="${cle}"]`);
    if (champ) { champ.value = ''; champ.focus({ preventScroll: true }); JOURNAUX.focus = cle; }
    if (cle === 'ventes') {
      JOURNAUX.ventes.titre = null;
      actualiserBilanVentes();
    }
    remplirJournal(cle);
  },
  async 'rattacher-vente'(btn) {
    const vente = Store.state.sales?.[+btn.dataset.i];
    if (!vente?.declaree) return;
    const compte = suggererCompteVente(vente);
    if (!compte || !await askConfirm(trad('Rattacher cette vente à {compte} ?').replace('{compte}', () => libelleCompteJournal(compte)),
      { ok: 'Rattacher', danger: false })) return;
    if (!Store.state.sales?.includes(vente) || suggererCompteVente(vente)?.id !== compte.id) return;
    Store.addBackup('avant rattachement d’une vente');
    renseignerVenteJournal(vente, { compteJournal: compte.id });
    Store.save(); render();
    openApercu('vente', Store.state.sales.indexOf(vente));
    toast(trad('Compte rattaché à la vente'));
  },

  async 'edit-sale'(btn) {
    const i = +btn.dataset.i;
    const v = Store.state.sales?.[i];
    if (!v) return;
    const dev = deviseVenteOrigine(v);
    /* Une operation de creance : memes champs, ses mots (`lectureReglement`). */
    const creance = estReglementCreance(v);
    const resultat = resultatJournalVente(v);
    const perimetre = venteDuJournalMarches(v, comptesVentesParId()) ? 'marches' : 'actifs';
    const avecDevise = saisie => !!String(saisie.deviseOrigine || '').trim()
      && String(saisie.deviseOrigine).trim().toUpperCase() !== deviseBase();
    const saisi = await askForm({
      titre: trad(creance ? 'Modifier l’opération' : 'Modifier la vente'),
      sous: v.declaree ? trad('déclarée, pour mémoire') : `${fmtDate(v.date)} · ${esc(v.name)}`,
      ok: trad('Enregistrer'),
      champs: [
        { cle: 'date', label: 'Date', type: 'date', valeur: v.date,
          aide: trad(creance ? 'elle décide de la période où l’opération compte'
                             : 'elle décide de la période où la vente compte, donc de la barre où elle apparaît') },
        { cle: 'name', label: 'Nom', type: 'texte', valeur: v.name, max: NOM_LIGNE_MAX },
        ...(v.declaree ? [
          { cle: 'compteJournal', label: 'Compte', type: 'liste', valeur: compteJournalDeVente(v),
            options: choixCompteVente(perimetre), aide: trad('Le rattachement ne modifie que le journal.') },
          { cle: 'gross', label: trad('Produit encaissé ({dev})'), type: 'nombre', valeur: v.gross ?? '' },
          { cle: 'realised', label: trad('Plus ou moins-value réalisée ({dev})'), type: 'nombre',
            valeur: v.realised ?? '', genre: 'signe',
            aide: trad('le prix de revient s’en déduit : produit moins plus-value') },
          { cle: 'realisedBasis', label: 'Base du résultat saisi', type: 'liste',
            valeur: v.realisedBasis || 'inconnu', options: BASES_RESULTAT_VENTE.map(base => [base, libelleBaseVente(base)]) },
          { cle: 'deviseOrigine', label: 'Devise d’origine (code ISO)', type: 'texte', max: 3,
            valeur: dev === deviseBase() ? '' : dev, exemple: 'USD',
            aide: trad('Le produit et le résultat saisis restent en euros.') },
          { cle: 'grossOriginal', label: 'Montant en devise d’origine', type: 'nombre',
            valeur: v.grossOriginal ?? '', montreSi: avecDevise },
          { cle: 'fxSell', label: 'Taux de change à la vente', type: 'nombre', genre: 'change',
            valeur: dev === deviseBase() ? '' : v.fxSell ?? '', montreSi: avecDevise,
            aide: trad('1 unité de devise = ce montant en euros') },
          { cle: 'fxDate', label: 'Date du change', type: 'date', valeur: v.fxDate || '', montreSi: avecDevise },
          { cle: 'fxSource', label: 'Source du change', type: 'texte', max: 120, valeur: v.fxSource || '', montreSi: avecDevise },
        ] : [
          { cle: 'lecture_montants', label: trad('Montants'), lecture: true,
            valeur: creance ? lectureReglement(v) : [
              num(v.qty) && montantVenteConnu(v.price) !== null ? `${num(v.qty)} × ${fmtCur(v.price, dev)}` : '',
              montantVenteConnu(v.gross) !== null ? fmtEUR(v.gross) : '',
              resultat.fiable ? `${montantResultatVente(resultat.montant)} (${libelleBaseVente(resultat.base)})`
                : trad('non calculable'),
            ].filter(Boolean).join(' · '),
            aide: creance ? trad(v.cashAccount ? AIDE_EDITION_CREANCE : AIDE_EDITION_CREANCE_HORS) : v.typeActif === 'bien'
              ? trad('ils ont soldé ses crédits et archivé le bien le jour de la vente. Pour les corriger : '
                + 'annuler cette vente, puis la ressaisir')
              : trad('ils ont crédité un compte et réduit une ligne le jour de la vente. Pour les '
              + 'corriger : annuler cette vente, puis la ressaisir, ce qui remet le cash et les titres d’aplomb') },
        ]),
        ...(creance ? [] : [
          { cle: 'feesEUR', label: 'Frais de cette exécution ({dev})', type: 'nombre', valeur: v.feesEUR ?? '',
            aide: trad('Laisse vide si tu ne connais pas les frais en euros. Un zéro saisi confirme qu’il n’y en a pas.') },
          { cle: 'orderId', label: 'Identifiant d’ordre', type: 'texte', valeur: v.orderId || '', max: 100,
            aide: trad('Renseigne le même identifiant sur les exécutions d’un même ordre.') },
        ]),
        { cle: 'note', label: 'Note', type: 'texte', valeur: v.note || '' },
      ],
      valide: valeurs => {
        if (v.declaree && avecDevise(valeurs)) {
          const devise = valeurs.deviseOrigine.trim().toUpperCase();
          if (!/^[A-Z]{3}$/.test(devise)) return trad('Indique le code à trois lettres de la devise.');
          const taux = montantVenteConnu(valeurs.fxSell);
          if (taux !== null && !(taux > 0)) return trad('Indique le taux de change de la vente.');
          if (taux !== null && (taux !== changeVenteEnregistre(v) || devise !== dev) &&
              !valeurs.fxDate && !String(valeurs.fxSource || '').trim())
            return trad('Indique la date ou la source du change.');
        }
        if (!v.declaree || (montantVenteConnu(valeurs.gross) === montantVenteConnu(v.gross)
            && montantVenteConnu(valeurs.realised) === montantVenteConnu(v.realised))) return null;
        return verifierDeclaration(valeurs);
      },
    });
    if (!saisi || !Store.state.sales?.includes(v)) return;
    Store.addBackup('avant modification d’une vente');
    v.date = saisi.date || v.date;
    v.name = String(saisi.name || '').trim() || v.name;
    v.note = saisi.note || '';
    if (v.declaree && (montantVenteConnu(saisi.gross) !== montantVenteConnu(v.gross)
        || montantVenteConnu(saisi.realised) !== montantVenteConnu(v.realised))) {
      v.gross = round2(num(saisi.gross));
      v.realised = round2(num(saisi.realised));
      v.invested = round2(v.gross - v.realised);
    }
    if (!creance) renseignerVenteJournal(v, saisi);
    Store.save(); render();
    toast(trad(creance ? 'Opération modifiée' : 'Vente modifiée'));
  },
  async 'open-position'(btn) {
    const i = +btn.dataset.i;
    const suite = await askPosition(i);
    Store.save(); render();
    if (suite && suite.supprimer != null) {
      const p = Store.state.positions[suite.supprimer];
      if (!p) return;
      Store.addBackup('avant suppression de ligne');
      Store.state.positions.splice(suite.supprimer, 1);
      Store.save(); render();
      toast(`${guill(p.name || trad('Ligne'))} ${trad('supprimée')}`);
      return;
    }
    if (suite && suite.vendre != null) {
      const v = await askSale(suite.vendre);
      if (!v) return;
      const avant = structuredClone(Store.state);
      const a = sellPosition(v);
      if (!a || a.erreur) { toast((a && a.erreur) || trad('Vente impossible')); return; }
      Store.addBackup('avant vente', avant);
      Store.save(); render();
      toast(a.realised == null ? `${trad('Vente enregistrée')} · ${trad('Résultat non calculable : prix de revient non renseigné')}`
        : `${a.realised >= 0 ? trad('Plus-value') : trad('Moins-value')} ${trad('de')} ${fmtSigned(a.realised)}`);
    }
    if (suite && suite.acheter != null) {
      const a = await askBuy(suite.acheter);
      if (!a) return;
      const avant = structuredClone(Store.state);
      const r = acheterTitres(a);
      if (r.erreur) { toast(r.erreur); return; }
      Store.addBackup('avant achat', avant);
      const p = Store.state.positions[a.index];
      Store.save(); render();
      const payeur = r.debite ? compteById(a.source.compteId) : null;
      toast(`${a.qty} × ${fmtCur(a.price, p.currency)} · ${trad('nouveau PRU')} ${fmtCur(p.buyPrice, p.currency)}`
        + (payeur ? ` · ${fmtEUR0(r.coutBase)} ${trad('débité de')} ${nomCompteV2(payeur)}` : ''));
    }
  },

  async 'resolve-row'(btn) {
    const p = Store.state.positions[+btn.dataset.i];
    if (!p) return;
    if (Quotes.isOnline() === null) await Quotes.health();
    if (Quotes.isOnline() === false) {
      toast(trad('Impossible de mettre à jour les cours pour le moment'));
      return;
    }
    if (!isinIsValid(p.isin)) { toast(`${trad('ISIN invalide pour')} ${guill(p.name)}`); return; }
    btn.disabled = true;
    try {
      const r = await Quotes.resolveIsin(p.isin.trim());
      if (r.best && r.best.symbol) {
        p.symbol = r.best.symbol;
        Store.save(); render();
        const champ = document.querySelector(`#modalBody [data-path$=".symbol"]`);
        if (champ) champ.value = r.best.symbol;
        toast(`${p.name} → ${r.best.symbol} (${r.best.exchange})`);
      } else {
        toast(r.error || trad('Aucune cotation trouvée'));
        btn.disabled = false;
      }
    } catch (e) {
      toast(trad('Échec :') + ' ' + e.message);
      btn.disabled = false;
    }
  },
  async 'refresh-quotes'(btn) {
    if (Quotes.isOnline() === null) await Quotes.health();
    if (Quotes.isOnline() === false) {
      toast(trad('Impossible de mettre à jour les cours pour le moment'));
      return;
    }
    const chip = btn && btn.classList.contains('etat-cours');
    const label = btn && !chip ? btn.textContent : null;
    if (btn) { btn.disabled = true; }
    if (chip) majEtatCours('encours');
    else if (btn) btn.innerHTML = `${icone('actualiser')} ${esc(trad('Récupération…'))}`;
    try {
      const { changes, empty } = await Quotes.refresh();
      /* Les lignes dont le cours a REELLEMENT bouge, avant le rendu qui les
         affiche, lues dans `changes`, qui porte le `from` et le `to` de chaque
         ligne. Un rafraichissement qui ne change rien n'allume donc rien --
         c'est ce qui separe "ce chiffre est frais" d'un appui sur un bouton. */
      coursFraichis = new Set(changes
        .filter(c => !c.error && Math.abs(num(c.to) - num(c.from)) > 1e-9)
        .map(c => c.symbol));
      Quotes.oublierReperes();
      render();
      if (empty) { toast(trad('Aucun symbole à suivre')); return; }
      const ok = changes.filter(c => !c.error).length;
      const ko = changes.length - ok;
      toast(`${ok} ${trad('cours mis à jour')}${ko ? ` · ${ko} ${trad('en échec')}` : ''}`);
    } catch (e) {
      if (btn) { btn.disabled = false; if (label !== null) btn.textContent = label; }
      majEtatCours();
      toast(trad('Échec :') + ' ' + e.message);
    }
  },
});

function choisirCompteJournalVentes(compte) {
  salesAccount = compte;
  JOURNAUX.ventes.titre = null;
  render();
}

function ouvrirOperationsVentes() {
  const journal = $('#pliVentes');
  if (!journal) return;
  journal.open = true;
  remplirJournal('ventes');
  const resume = journal.querySelector('summary');
  resume?.focus({ preventScroll: true });
  resume?.scrollIntoView({ block: 'center' });
}

async function annulerVenteDeBien(i, v) {
  const ou = v.cashAccount ? (compteById(v.cashAccount) && nomCompteV2(compteById(v.cashAccount))) || trad('le cash') : null;
  const e = round2(num(v.encaisse));
  const morceaux = [
    trad((v.dettesSoldees || []).length ? 'Le bien revient dans tes actifs, ses crédits et leurs charges reprennent leur place'
                                        : 'Le bien revient dans tes actifs'),
    !ou || !e ? '' : trad(e > 0 ? '{m} repartent de {ou}' : '{m} reviennent sur {ou}')
      .replace('{m}', fmtEUR(Math.abs(e))).replace('{ou}', ou),
    (v.fluxDelies || []).length ? trad('les loyers et charges restés au budget se rattachent de nouveau au bien')
      : v.retirerFlux && (v.fluxRetires || []).some(x => !x.objet?.creditId)
        ? trad('les loyers et charges retirés reprennent leur place dans le budget') : '',
  ].filter(Boolean);
  if (!await askConfirm(`${trad('Annuler cette vente ?')}\n${v.name}, ${fmtDate(v.date)}, ${fmtEUR(num(v.gross))}.\n\n`
    + `${morceaux.join(', ')}, ${trad('et la vente quitte le journal.')}\n\n`
    + trad('L’annulation défait cette vente, et elle seule. Réversible avec Ctrl+Z.'),
    { ok: 'Annuler la vente', danger: true })) return;
  const avant = structuredClone(Store.state);
  const r = annulerVente(i);
  if (!r || r.erreur) { toast((r && r.erreur) || trad('Rien n’a été modifié.')); return; }
  Store.addBackup('avant annulation de la vente d’un bien', avant);
  fermerApercuSi('vente');
  refreshAccounts();
  Store.save(); render();
  toast(trad('Vente annulée, le bien revient dans tes actifs'));
}

function lectureReglement(v) {
  const m = libelleReglement(v);
  const ecart = trad(m.ecart).toLowerCase();
  return `${trad('{m} reçus').replace('{m}', fmtEUR(num(v.gross)))}, ${
    m.absolu < 0.005 ? ecart : `${ecart} ${trad('de')} ${fmtEUR(m.absolu)}`}`;
}
const AIDE_EDITION_CREANCE = 'ils ont crédité un compte et réduit ou soldé la créance ce jour-là. Pour les corriger : annuler l’opération, puis la ressaisir';
const AIDE_EDITION_CREANCE_HORS = 'ils ont réduit ou soldé la créance ce jour-là, sans créditer de compte suivi. Pour les corriger : annuler l’opération, puis la ressaisir';

async function annulerCessionDePlacement(i, v) {
  const ou = v.cashAccount && round2(num(v.gross))
    ? (compteById(v.cashAccount) && nomCompteV2(compteById(v.cashAccount))) || trad('le cash') : null;
  const creance = estReglementCreance(v);
  const morceaux = [
    creance ? trad(v.ligne ? 'La créance revient dans tes actifs' : 'La créance retrouve le montant réglé')
    : num(v.qty) ? trad('Les {n} parts reviennent sur leur ligne').replace('{n}', fmtNombre(num(v.qty)))
               : trad('Le placement revient dans tes actifs'),
    ou ? trad('{m} repartent de {ou}').replace('{m}', fmtEUR(num(v.gross))).replace('{ou}', ou) : '',
    (v.fluxRetires || []).length || (v.fluxDelies || []).length
      ? trad('ses distributions et frais reprennent leur place dans le budget') : '',
  ].filter(Boolean);
  if (!await askConfirm(`${trad(creance ? 'Annuler cette opération ?' : 'Annuler cette vente ?')}\n${v.name}, ${fmtDate(v.date)}, ${fmtEUR(num(v.gross))}.\n\n`
    + `${morceaux.join(', ')}, ${trad(creance ? 'et l’opération quitte le journal.' : 'et la vente quitte le journal.')}\n\n`
    + trad(creance ? 'L’annulation défait cette opération, et elle seule. Réversible avec Ctrl+Z.'
                   : 'L’annulation défait cette vente, et elle seule. Réversible avec Ctrl+Z.'),
    { ok: creance ? 'Annuler l’opération' : 'Annuler la vente', danger: true })) return;
  const avant = structuredClone(Store.state);
  const r = annulerVente(i);
  if (!r || r.erreur) { toast((r && r.erreur) || trad('Rien n’a été modifié.')); return; }
  Store.addBackup('avant annulation d’une cession', avant);
  fermerApercuSi('vente');
  refreshAccounts();
  Store.save(); render();
  toast(trad(creance ? 'Opération annulée, la créance retrouve son montant'
                     : 'Cession annulée, le placement revient dans tes actifs'));
}

partieChargee('assets/app-08-actions-marches.js');
