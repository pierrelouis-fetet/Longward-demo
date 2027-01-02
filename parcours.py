"""Les parcours : des gestes de l'interface, joues dans le vrai navigateur.

La suite vit dans `tests.html`, qui ne charge pas la vue : elle prouve le modele,
pas les ecrans. Les douze routes prouvent que chaque ecran se rend. Il manquait
le geste : cliquer "Annuler" et voir l'etat revenir, ouvrir la fenetre des
depenses par son bouton et voir le montant ecrit, enregistrer un releve. Ces
parcours le jouent, apres une suite verte et complete, dans le profil temporaire
du lanceur -- jamais dans des donnees reelles.

Chaque parcours est le corps d'une fonction asynchrone, joue dans un document
charge sur sa route : il rend `true`, ou la phrase qui dit ce qui manque. Il
peut aussi etre une liste de tels corps, entre lesquels une chaine
"TOUCHE:<nom>" envoie une vraie touche au navigateur (CDP) : un `.click()` ne
prouve pas qu'un geste se fait au clavier. De meme, "DOIGT:poser", "DOIGT:glisser"
et "DOIGT:lever" posent un vrai doigt, aux points que la page indique : un
evenement fabrique en JS ne prouve ni le delai d'un appui, ni le defilement que
le navigateur decide. "FENETRE:<largeur>x<hauteur>" donne a la fenetre de vraies
dimensions, celles d'un telephone couche par exemple : remplacer `innerHeight`
dans la page ne change ni la mise en page ni les requetes de media. Les
aides (`pause`, `attendre`, `cliquerVisible`) y sont posees avant lui. Les
fenetres s'ouvrent par le bouton que la vue montre, jamais par un appel direct :
un bouton absent ou mal branche doit faire echouer le parcours. Un titre
d'onglet passe a l'echec pendant le geste est un echec, meme si le parcours a
abouti : une erreur levee dans la vue ne doit pas passer. Un parcours propre a
une sorte d'instance rend "SAUTE" ailleurs : il ne compte pas comme joue, et le
lanceur dit combien ont ete sautes.

Puis chaque route se rend a 390 px, en francais puis en anglais, et la page ne
doit pas deborder en largeur. Un ecran qui pousse la page sur un telephone se
voit au premier coup d'oeil chez l'utilisateur, et nulle part dans la suite.

Chaque chargement est un document neuf (un parametre unique dans l'adresse) et
attend le signal de SA vue : changer seulement le fragment pourrait laisser la
mesure porter sur l'ecran precedent.

Le pilotage CDP est celui de `captures.py`, pas une copie.
"""
import json
import time
import urllib.request

import captures

AIDES_JS = r"""
const pause = ms => new Promise(r => setTimeout(r, ms));
async function attendre(cond, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (cond()) return true; } catch (e) { /* pas encore */ }
    await pause(40);
  }
  return false;
}
const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
function cliquerVisible(sel) {
  const e = [...document.querySelectorAll('#view ' + sel)].find(visible);
  if (!e) return false;
  e.click();
  return true;
}
const confirmeOuverte = () => { const c = document.querySelector('#confirm'); return !!c && !c.hidden; };
"""

# Le parcours de la page Cible tient en plusieurs corps, separes par de vraies
# dimensions, un vrai doigt et de vraies touches : ce qu'ils partagent est pose
# devant chacun. L'etat d'origine attend dans `window.__cible` ; `jouer` le
# rend au dernier corps, ou des qu'un corps echoue. La langue est rendue a
# chaque corps : si le pilotage s'arrete entre deux, elle n'est pas restee
# changee.
_CIBLE_JS = r"""
const CLE_LANGUE = 'wealth-dashboard:lang';
const el = s => document.querySelector('#view ' + s);
const tous = s => [...document.querySelectorAll('#view ' + s)];
const panneau = document.querySelector('.aide-panneau');
const annonce = document.querySelector('.hors-ecran[aria-live="polite"]');
/* La graine de test : 9 000 d'actions, 750 d'or, 1 500 a investir, soit 80 %,
   6,7 % et 13,3 % d'une base de 11 250. */
const poser = (cibles, modifier) => {
  Fixture.poser(s => { s.targets = { exclues: [], ...cibles }; if (modifier) modifier(s); });
  render();
};
const etat = () => el('.card.plan .card-head .hint');
const laPlusLongue = () => tous('[data-aide]').sort((a, b) => b.dataset.aide.length - a.dataset.aide.length)[0];
/* Une aide se lit en entier dans la fenetre telle qu'elle est. */
const lisible = b => {
  b.focus();
  if (panneau.hidden || annonce.textContent !== b.dataset.aide) return 'ne s’ouvre pas ou ne s’annonce pas';
  const r = panneau.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight + 0.5) return 'sort de la fenêtre';
  if (!panneau.classList.contains('defile'))
    return panneau.scrollHeight > panneau.clientHeight + 1 ? 'est coupée sans défiler' : true;
  panneau.scrollTop = panneau.scrollHeight;
  return panneau.scrollTop + panneau.clientHeight >= panneau.scrollHeight - 1 ? true : 'ne défile pas jusqu’à sa fin';
};
const aidesLisibles = () => {
  for (const code of ['fr', 'en']) {
    setLang(code);
    render();
    const aides = tous('[data-aide]');
    if (aides.length < 3) return 'la page Cible ne porte plus ses trois aides (' + code + ')';
    for (const b of aides) {
      const v = lisible(b);
      if (v !== true) return 'une aide ' + v + ' (' + code + ', ' + innerWidth + ' x ' + innerHeight + ') : ' + b.dataset.aide.slice(0, 40);
    }
  }
  document.activeElement?.blur?.();
  return true;
};
const jouer = async (corps, dernier) => {
  const langue = localStorage.getItem(CLE_LANGUE);
  let r;
  try {
    setLang('fr');
    r = await corps();
  } finally {
    if (langue == null) localStorage.removeItem(CLE_LANGUE); else localStorage.setItem(CLE_LANGUE, langue);
    if ((r !== true || dernier) && window.__cible) {
      document.activeElement?.blur?.();
      Store.save = window.__cible.sauver;
      Store.state = window.__cible.precedent;
      delete window.__cible;
      refreshAccounts(); render();
    }
  }
  return r;
};
"""

# (nom, route, vue attendue, largeur, corps JS). L'ordre compte : le dernier
# pose un etat illisible et remet le profil propre avant de rendre la main.
PARCOURS = [
    (
        "Courbe du patrimoine sur mobile : un seul contour extérieur",
        "#/overview", "overview", 375,
        r"""
        const zone = document.createElement('div');
        zone.className = 'chart';
        document.querySelector('#view').append(zone);
        const series = [
          { key: 'cash', color: '#598ddb' }, { key: 'bourse', color: '#36a8a2' },
          { key: 'pe', color: '#c7699c' }, { key: 'creances', color: '#aa9e8d' },
        ];
        const points = [0, 0, 1800].map((creances, i) => ({
          label: ['oct.', 'nov.', 'déc.'][i], cash: 3000, bourse: 20000, pe: 27000, creances,
        }));
        const dessiner = () => Charts.stackedArea(zone, { points, series, parts: true });
        const trait = cle => zone.querySelector(`path[data-trait="${cle}"]`)?.getAttribute('d');
        try {
          dessiner();
          const total = zone.querySelector('.chart-trace > polyline').getAttribute('points').split(' ');
          const bande = zone.querySelector('polygon[data-bande="creances"]').getAttribute('points').split(' ');
          if (bande[2] !== total[2] || total[1].split(',')[1] === total[2].split(',')[1])
            return 'la créance du dernier mois doit encore augmenter la surface et son total';
          if (trait('pe') !== '' || trait('creances') !== '') return 'un trait double encore le contour du dernier mois';
          if (!trait('bourse')) return 'un séparateur intérieur lisible a disparu';
          points[1].creances = 1700;
          dessiner();
          if (trait('pe') !== '') return 'une bande mince en haut de la pile ne doit pas doubler le contour';
          points[1].creances = 9000; points[2].creances = 9500;
          dessiner();
          const depart = zone.querySelector('.chart-trace > polyline').getAttribute('points').split(' ')[0];
          if (!/^M[^ML]+L[^ML]+L[^ML]+$/.test(trait('pe') || '') || !trait('pe').startsWith(`M${depart}L`))
            return 'la bordure intérieure doit partir du total dès que la bande dure';
          return true;
        } finally {
          zone.remove();
        }
        """,
    ),
    (
        "Aperçu sur mobile : patrimoine et courbe lisibles",
        "#/overview", "overview", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, netAvant = evoNet;
        const reduit = window.matchMedia;
        try {
          await new Promise((ok, ko) => {
            const script = document.createElement('script');
            script.src = '/tests/fixture.js';
            script.onload = ok; script.onerror = ko;
            document.head.append(script);
          });
          Store.save = () => {};
          const an = Number(todayISO().slice(0, 4)), mois = Number(todayISO().slice(5, 7));
          Fixture.poser(s => {
            const photo = s.monthly[0];
            const jour = d => d.toISOString().slice(0, 10);
            s.monthly = [
              { ...photo, date: jour(new Date(Date.UTC(an - 1, mois - 1, 1))), v: { ...photo.v, c_pea: 7300 } },
              { ...photo, date: jour(new Date(Date.UTC(an, mois - 7, 1))), v: { ...photo.v, c_pea: 9100 } },
            ];
          });
          window.matchMedia = query => query === '(prefers-reduced-motion: reduce)' ? { matches: true } : reduit.call(window, query);
          evoNet = true;
          render();
          const hero = () => document.querySelector('#view > .hero');
          const montant = hero()?.querySelector('.hero-value');
          const graphe = hero()?.querySelector('.hero-spark svg');
          const zone = hero()?.querySelector('.hero-haut');
          if (!montant || !graphe || !zone) return 'le montant ou la courbe manque';
          const m = montant.getBoundingClientRect(), g = graphe.getBoundingClientRect(), z = zone.getBoundingClientRect();
          if (!(g.top > m.bottom && g.width >= z.width - 1 && g.height >= 80)) return 'la courbe ne prend pas sa place sous le montant';
          if (document.documentElement.scrollWidth > innerWidth + 1) return 'Aperçu déborde à 375 px';
          if (hero().querySelectorAll('.hero-value').length !== 1 || !montant.textContent.includes(fmtEUR0Texte(nowTotals().total)))
            return 'le patrimoine net manque ou est dupliqué';
          if (hero().querySelectorAll('.hero-dates span').length !== 2) return 'les dates de la courbe manquent';
          /* La courbe date la variation : rien ne s'ecrit sous le montant, et
             le chiffre porte lui-meme son explication. */
          const variation = hero().querySelector('.hero-delta');
          const chiffre = variation?.querySelector('b[data-aide][tabindex="0"]');
          if (!chiffre || variation.querySelector(':scope > span:not(.hors-ecran)'))
            return 'avec la courbe, la variation montre encore sa fenêtre ou ne porte plus son explication';
          /* Les dates de la courbe sont masquees aux lecteurs d'ecran : la
             periode leur reste dite, hors de l'ecran. */
          if (!/\d/.test(variation.querySelector(':scope > span.hors-ecran')?.textContent || ''))
            return 'la période de la variation n’est plus dite aux lecteurs d’écran';
          /* Sous le doigt, 44 px de haut, sans mordre sur la courbe qui repond
             elle aussi au doigt. */
          const c = chiffre.getBoundingClientRect(), halo = getComputedStyle(chiffre, '::after');
          const haut = c.top + parseFloat(halo.top), bas = c.bottom - parseFloat(halo.bottom);
          if (!(bas - haut >= 43.5) || bas > g.top) return `la zone du chiffre fait ${Math.round(bas - haut)} px de haut ou mord sur la courbe`;
          const repartition = document.querySelector('#view .repart-synthese');
          if (!repartition || !repartition.querySelector('.hero-barre') ||
              document.querySelectorAll('#view .hero-barre').length !== 1)
            return 'la barre doit accompagner sa légende une seule fois';
          const brut = hero().querySelector('[data-action="hero-base"][data-net=""]');
          if (!brut) return 'la bascule net brut manque';
          brut.click();
          if (evoNet || !hero().querySelector('.hero-label').textContent.includes(trad('Patrimoine brut'))
              || !hero().querySelector('svg polyline')) return 'la bascule ne met pas à jour la lecture';
          Store.state.monthly = [];
          render();
          if (!hero()?.querySelector('.hero-value') || hero().querySelector('#heroSpark')) return 'une courbe est dessinée sans historique';
          return true;
        } finally {
          window.matchMedia = reduit;
          Store.save = sauver;
          Store.state = precedent;
          evoNet = netAvant;
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "Marchés sur mobile : la courbe du portefeuille, son aplat et le sous-total",
        "#/positions", "positions", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, tracer = Charts.sparkline;
        const role = posRole, compte = posCompte;
        const langue = localStorage.getItem('wealth-dashboard:lang');
        const reduit = window.matchMedia;
        const el = s => document.querySelector('#view ' + s);
        /* Ce que la vue transmet a la courbe du portefeuille, lu au passage :
           le dessin ne dit pas quel nombre porte son dernier point. */
        let recu = null;
        try {
          await new Promise((ok, ko) => {
            const script = document.createElement('script');
            script.src = '/tests/fixture.js';
            script.onload = ok; script.onerror = ko;
            document.head.append(script);
          });
          Store.save = () => {};
          Charts.sparkline = (zone, valeurs, opts) => {
            if (zone && zone.id === 'ptfSpark') recu = { valeurs, opts };
            return tracer(zone, valeurs, opts);
          };
          window.matchMedia = query => query === '(prefers-reduced-motion: reduce)' ? { matches: true } : reduit.call(window, query);
          const an = Number(todayISO().slice(0, 4)), mois = Number(todayISO().slice(5, 7));
          const jour = d => d.toISOString().slice(0, 10);
          /* Deux releves dans l'annee ecoulee ; `peaAncien` regle le depart de
             la courbe, au-dessus ou au-dessous du total du jour. */
          const poser = (peaAncien, modifier) => {
            Fixture.poser(s => {
              const photo = s.monthly[0];
              s.monthly = [
                { ...photo, date: jour(new Date(Date.UTC(an - 1, mois - 1, 1))), v: { ...photo.v, c_pea: peaAncien } },
                { ...photo, date: jour(new Date(Date.UTC(an, mois - 7, 1))), v: { ...photo.v, c_pea: 9100 } },
              ];
              if (modifier) modifier(s);
            });
            recu = null; posRole = 'tous'; posCompte = 'tous';
            render();
          };
          const baisse = getComputedStyle(document.documentElement).getPropertyValue('--critical').trim();
          const dernierPoint = () => [...document.querySelectorAll('#ptfSpark svg circle')].find(c => !c.classList.length);
          const filtrerCore = () => cliquerVisible('[data-action="filtrer-role"][data-role="core"]');

          poser(7300);
          const total = el('.ptf-total'), svg = el('#ptfSpark svg'), compo = el('.ptf-compo');
          if (!total || !svg || !compo) return 'le total, la courbe ou la composition du portefeuille manque';
          if (!total.textContent.includes(fmtEUR(stockTotals().balance))) return 'le grand chiffre n’est pas la valeur du portefeuille';
          if (!recu || Math.abs(recu.valeurs[recu.valeurs.length - 1] - stockTotals().balance) > 0.005)
            return 'le dernier point de la courbe n’est pas le total affiché';
          if (recu.opts.format !== fmtEUR) return 'la bulle de la courbe n’écrit pas le montant comme le total';
          const g = svg.getBoundingClientRect(), t = total.getBoundingClientRect(), c = compo.getBoundingClientRect();
          if (!(g.top >= t.bottom && c.top >= g.bottom && g.height >= 90))
            return 'la courbe ne tient pas entre le total et la composition';
          if (document.querySelectorAll('#view .ptf-graphique .hero-dates span').length !== 2) return 'les dates de la courbe manquent';
          if (svg.querySelector('#degradeSousDepart') || svg.querySelector('clipPath'))
            return 'une courbe qui monte ne porte aucun aplat de baisse';
          if (document.documentElement.scrollWidth > innerWidth + 1) return 'Marchés déborde à 375 px';
          if (el('.total-vus')) return 'le sous-total redit le portefeuille quand la liste montre tout';

          /* Un filtre qui retire une ligne : le sous-total dit ce qui reste. */
          if (!filtrerCore() || posRole !== 'core') return 'le filtre de rôle manque ou ne filtre pas';
          if (!el('.total-vus') || !el('.total-vus').textContent.includes(fmtEUR(9000)))
            return 'le sous-total manque sous un filtre qui retire une ligne';

          /* Un filtre qui garde tout : le sous-total redirait le total. */
          poser(7300, s => { s.positions.forEach(p => { p.role = 'core'; }); });
          if (!filtrerCore() || posRole !== 'core') return 'le filtre de rôle manque ou ne filtre pas';
          if (el('.total-vus')) return 'un filtre qui garde toutes les lignes pose encore un sous-total';

          /* Un depart au-dessus du jour : le creux se remplit, le trait et
             son dernier point gardent leur encre. */
          poser(20000);
          const encreCourbe = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
          if (!el('#ptfSpark svg #degradeSousDepart')
              || el('#ptfSpark svg polyline').getAttribute('stroke') !== encreCourbe
              || dernierPoint()?.getAttribute('fill') !== encreCourbe)
            return 'sous son niveau de départ, la courbe ne remplit pas le creux, ou son trait change d’encre';
          /* Ici la courbe ne fait que descendre : rien ne depasse le depart,
             la moitie du dessus est vide et celle du dessous porte tout. */
          const formes = [...document.querySelectorAll('#ptfSpark svg polygon')];
          const traitPtf = el('#ptfSpark svg polyline').getAttribute('points');
          const yDep = traitPtf.split(' ')[0].split(',')[1];
          if (formes.length !== 2 || formes.some(p => !p.getAttribute('points').startsWith('0,' + yDep + ' ' + traitPtf + ' '))
              || formes[1].getAttribute('fill') !== 'url(#degradeSousDepart)'
              || formes[1].getBoundingClientRect().height < 1)
            return 'une courbe qui ne fait que descendre ne remplit pas son creux depuis le niveau de départ';

          /* Du cash a investir hors des comptes de marche : le total ne se
             compare plus aux releves, la carte se passe de courbe. */
          poser(7300, s => {
            s.comptes.find(x => x.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
          });
          if (el('#ptfSpark') || recu) return 'une courbe est tracée alors que le total ne se compare pas aux relevés';
          if (!el('.ptf-total') || !el('.ptf-compo') || !el('.ptf-gain')) return 'sans courbe, la carte perd un de ses blocs';

          /* LE FRANCHISSEMENT, sur une serie choisie : elle monte, passe sous
             son depart, puis remonte. La page ne porte plus de courbe a ce
             moment, donc aucun identifiant de degrade n'existe en double. Sur
             96 px de haut, [100, 120, 80, 110] pose le depart a 48 px et le
             sommet a 4 px. */
          const zone = document.createElement('div');
          zone.className = 'hero-spark';
          zone.style.width = '300px';
          document.querySelector('#view').append(zone);
          try {
            const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
            const dessiner = (valeurs, opts) => tracer(zone, valeurs,
              { labels: valeurs.map(String), height: 96, relief: true, ...opts });
            const arrets = id => [...zone.querySelectorAll('#' + id + ' stop')].map(s => ({
              ou: Number(s.getAttribute('offset') || 0), encre: s.getAttribute('stop-color'),
              force: s.hasAttribute('stop-opacity') ? Number(s.getAttribute('stop-opacity')) : 1 }));
            const proche = (a, b) => Math.abs(a - b) < 1e-6;
            const point = () => [...zone.querySelectorAll('svg circle')].find(c => !c.classList.length);
            /* Le curseur, pose par un vrai evenement de pointeur sur le point
               de rang `i` parmi quatre. */
            const lire = (i, type) => {
              const svg = zone.querySelector('svg'), r = svg.getBoundingClientRect();
              svg.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', pointerId: 1, bubbles: true,
                clientX: r.left + r.width * i / 3, clientY: r.top + r.height / 2 }));
              return zone.querySelector('.spark-curseur').getAttribute('fill');
            };

            /* Les deux moities de l'aplat : la meme forme, refermee sur le
               niveau du depart, rognee au-dessus puis au-dessous de lui. */
            const nombre = (e, a) => Number(e.getAttribute(a));
            const rognage = id => zone.querySelector('#' + id + ' rect');
            const moities = () => [...zone.querySelectorAll('svg polygon')];
            /* La forme est le trait lui-meme, referme sur le niveau du depart. */
            const ancre = () => moities().every(p => p.getAttribute('points')
              === '0,48 ' + zone.querySelector('svg polyline').getAttribute('points') + ' 300,48');

            dessiner([100, 120, 80, 110], { sousDepart: true });
            const dessus = arrets('degradePatrimoine'), dessous = arrets('degradeSousDepart');
            if (zone.querySelector('svg polyline').getAttribute('stroke') !== accent
                || point()?.getAttribute('fill') !== accent)
              return 'sous son départ, le trait ou son dernier point change d’encre';
            if (moities().length !== 2 || !ancre()
                || moities()[0].getAttribute('clip-path') !== 'url(#coupeDessus)'
                || moities()[1].getAttribute('clip-path') !== 'url(#coupeDessous)'
                || moities()[0].getAttribute('fill') !== 'url(#degradePatrimoine)'
                || moities()[1].getAttribute('fill') !== 'url(#degradeSousDepart)')
              return 'l’aplat ne s’ancre pas au niveau du départ, en deux moitiés';
            if (!rognage('coupeDessus') || !rognage('coupeDessous')
                || !proche(nombre(rognage('coupeDessus'), 'y'), 0) || !proche(nombre(rognage('coupeDessus'), 'height'), 48)
                || !proche(nombre(rognage('coupeDessous'), 'y'), 48) || !proche(nombre(rognage('coupeDessous'), 'height'), 48))
              return 'les deux moitiés de l’aplat ne se coupent pas au niveau du départ';
            /* Le sommet est a 4 px, le creux a 92 px : chaque degrade court de
               son extremite au niveau du depart, dense au loin, leger contre lui. */
            const gh = zone.querySelector('#degradePatrimoine'), gb = zone.querySelector('#degradeSousDepart');
            if (!proche(nombre(gh, 'y1'), 4) || !proche(nombre(gh, 'y2'), 48)
                || !proche(nombre(gb, 'y1'), 48) || !proche(nombre(gb, 'y2'), 92))
              return 'les dégradés de l’aplat ne vont pas de la courbe au niveau du départ';
            if (dessus.length !== 2 || dessous.length !== 2
                || dessus.some(a => a.encre !== accent) || dessous.some(a => a.encre !== baisse)
                || !proche(dessus[0].force, .3) || !proche(dessus[1].force, .07)
                || !proche(dessous[0].force, .07) || !proche(dessous[1].force, .3))
              return 'l’aplat ne prend pas l’encre de la courbe au-dessus du départ et celle des baisses dessous';
            /* Le repere du depart : une ligne de points, au niveau du premier
               point, d'un bord a l'autre, posee apres les aplats et sous le trait. */
            const repere = () => zone.querySelector('svg .spark-depart');
            const avantLeTrait = () => !!(repere().compareDocumentPosition(zone.querySelector('svg polyline')) & Node.DOCUMENT_POSITION_FOLLOWING)
              && moities().every(p => p.compareDocumentPosition(repere()) & Node.DOCUMENT_POSITION_FOLLOWING);
            if (!repere() || !proche(nombre(repere(), 'y1'), 48) || !proche(nombre(repere(), 'y2'), 48)
                || !proche(nombre(repere(), 'x1'), 0) || !proche(nombre(repere(), 'x2'), 300) || !avantLeTrait())
              return 'le niveau de départ n’a pas son repère, d’un bord à l’autre, sous le trait';
            if (!repere().getAttribute('stroke-dasharray') || Number(repere().getAttribute('stroke-opacity')) > .3)
              return 'le repère du départ n’est pas un pointillé discret';
            if (lire(2, 'pointerdown') !== accent) return 'le curseur change d’encre sur un point sous le départ';
            if (lire(3, 'pointermove') !== accent) return 'le curseur change d’encre sur un point au-dessus du départ';

            /* Moins d'un pixel sous le depart : rien ne change. */
            const commeAvant = () => !zone.querySelector('clipPath') && !arrets('degradeSousDepart').length
              && arrets('degradePatrimoine').length === 2 && moities().length === 1
              && moities()[0].getAttribute('points').startsWith('0,96 ')
              && zone.querySelector('svg polyline').getAttribute('stroke') === accent;
            dessiner([100, 130, 99.9, 160], { sousDepart: true });
            if (!commeAvant()) return 'un creux de moins d’un pixel change déjà l’aplat';
            if (!repere() || !avantLeTrait()) return 'une courbe qui ne descend pas perd le repère de son départ';

            /* Sans relief, l'option ne fait rien : un trait d'une encre et
               l'aplat leger jusqu'au bas du cadre. */
            tracer(zone, [100, 120, 80, 110], { labels: ['a', 'b', 'c', 'd'], height: 96, sousDepart: true });
            const plat = moities();
            if (zone.querySelector('clipPath') || zone.querySelector('linearGradient') || plat.length !== 1
                || !plat[0].getAttribute('points').startsWith('0,96 ') || plat[0].getAttribute('fill-opacity') !== '.12'
                || zone.querySelector('svg polyline').getAttribute('stroke') !== plat[0].getAttribute('fill'))
              return 'sans relief, une courbe sous son départ ne garde pas son aplat léger';
            if (repere()) return 'sans relief, la courbe porte un repère de départ';

            /* Sans l'option, la meme serie garde son relief jusqu'au bas du cadre. */
            dessiner([100, 120, 80, 110], {});
            if (!commeAvant() || point()?.getAttribute('fill') !== accent)
              return 'la courbe remplit le creux sans qu’on le lui demande';
            if (repere()) return 'la courbe porte un repère de départ sans qu’on le lui demande';

            /* UNE GRANDEUR SIGNEE (`zero`) : le niveau est zero, pas le premier
               point. Sur 96 px, [100, 200, 150] pose zero a 92 px, le bas du
               cadre ; [-100, -200, -50] le pose a 4 px, le haut ; une serie
               qui traverse le pose entre les deux. L'aplat s'y ancre toujours,
               et l'encre suit le signe du dernier point. */
            const encre = nom => getComputedStyle(document.documentElement).getPropertyValue(nom).trim();
            const hausse = encre('--good'), neutre = encre('--muted');
            const trait = () => zone.querySelector('svg polyline');
            const auNiveau = niveau => moities().length === 2
              && moities().every(p => p.getAttribute('points') === `0,${niveau} ${trait().getAttribute('points')} 300,${niveau}`)
              && proche(nombre(rognage('coupeDessus'), 'height'), niveau) && proche(nombre(rognage('coupeDessous'), 'y'), niveau)
              && proche(nombre(rognage('coupeDessous'), 'height'), 96 - niveau)
              && repere() && proche(nombre(repere(), 'y1'), niveau) && proche(nombre(repere(), 'y2'), niveau) && avantLeTrait();
            const ordonnees = () => trait().getAttribute('points').split(' ').map(p => Number(p.split(',')[1]));
            dessiner([100, 200, 150], { zero: true });
            if (!auNiveau(92) || !proche(ordonnees()[0], 48) || !proche(ordonnees()[1], 4))
              return 'un gain toujours positif ne s’ancre pas sur zéro, au bas du cadre';
            if (trait().getAttribute('stroke') !== hausse || point()?.getAttribute('fill') !== hausse)
              return 'un gain positif ne se trace pas dans l’encre des hausses';
            if (arrets('degradePatrimoine').some(a => a.encre !== hausse)) return 'l’aplat d’un gain n’a pas l’encre des hausses';
            dessiner([-100, -200, -50], { zero: true });
            if (!auNiveau(4) || !proche(ordonnees()[1], 92)) return 'une perte ne s’ancre pas sur zéro, en haut du cadre';
            if (trait().getAttribute('stroke') !== baisse) return 'une perte ne se trace pas dans l’encre des baisses';
            if (arrets('degradeSousDepart').some(a => a.encre !== baisse)) return 'l’aplat d’une perte n’a pas l’encre des baisses';
            dessiner([-100, 100], { zero: true });
            if (!auNiveau(48) || trait().getAttribute('stroke') !== hausse) return 'une perte redevenue un gain ne coupe pas son aplat à zéro, dans l’encre des hausses';
            dessiner([100, -100], { zero: true });
            if (!auNiveau(48) || trait().getAttribute('stroke') !== baisse) return 'un gain devenu une perte ne prend pas l’encre des baisses';
            if (arrets('degradePatrimoine').some(a => a.encre !== hausse)) return 'sous une courbe qui finit en perte, le gain passé perd l’encre des hausses';
            dessiner([0, 0, 0], { zero: true });
            if (!auNiveau(48) || ordonnees().some(v => !proche(v, 48)) || trait().getAttribute('stroke') !== neutre)
              return 'un gain nul ne se pose pas sur son repère, sans aplat et dans l’encre neutre';
            /* Le premier point ne sert plus de niveau : une serie positive
               qui baisse ne peint rien sous son depart. */
            dessiner([200, 100, 150], { zero: true, sousDepart: true });
            if (!auNiveau(92)) return 'sous `zero`, l’aplat se recale encore sur le premier point';
          } finally {
            zone.remove();
          }

          /* Sept chiffres avant la virgule, dans les deux langues. */
          for (const code of ['fr', 'en']) {
            setLang(code);
            poser(7300, s => { s.positions.find(p => p.id === 'p_etf').qty = 13715; });
            const montant = el('.ptf-total');
            if (stockTotals().balance < 1e6 || !montant) return 'le portefeuille à sept chiffres ne se pose pas';
            const corps = parseFloat(getComputedStyle(montant).fontSize);
            if (montant.getBoundingClientRect().height > corps * 1.6 || montant.scrollWidth > montant.clientWidth + 1
                || document.documentElement.scrollWidth > innerWidth + 1)
              return 'un montant à sept chiffres ne tient pas sur une ligne à 375 px (' + code + ')';
          }
          return true;
        } finally {
          if (langue == null) localStorage.removeItem('wealth-dashboard:lang');
          else localStorage.setItem('wealth-dashboard:lang', langue);
          window.matchMedia = reduit;
          Charts.sparkline = tracer;
          Store.save = sauver;
          Store.state = precedent;
          posRole = role; posCompte = compte;
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "Marchés sur mobile : un seul chiffre sous la valeur, son détail, la courbe légendée, aucune période",
        "#/positions", "positions", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, tracer = Charts.sparkline;
        const fetchAvant = window.fetch, masqueAvant = montantsMasques;
        const role = posRole, compte = posCompte;
        const langue = localStorage.getItem('wealth-dashboard:lang');
        const el = s => document.querySelector('#view ' + s);
        const tous = s => [...document.querySelectorAll('#view ' + s)];
        let recu = null;
        /* Plus rien ne demande un historique de cours : un appel a cette route
           est compte, et le parcours echoue s'il en voit un. */
        const historique = [];
        try {
          await new Promise((ok, ko) => {
            const script = document.createElement('script');
            script.src = '/tests/fixture.js';
            script.onload = ok; script.onerror = ko;
            document.head.append(script);
          });
          Store.save = () => {};
          montantsMasques = false;
          Charts.sparkline = (zone, valeurs, opts) => {
            if (zone && zone.id === 'ptfSpark') recu = { valeurs, opts };
            return tracer(zone, valeurs, opts);
          };
          window.fetch = (url, options) => {
            if (String(url).includes('/api/history')) historique.push(String(url));
            return fetchAvant.call(window, url, options);
          };
          const an = Number(todayISO().slice(0, 4)), mois = Number(todayISO().slice(5, 7));
          const jour = d => d.toISOString().slice(0, 10);
          const s = t => Math.floor(t / 1000);
          const vente = (id, plus = {}) => ({ id, date: todayISO(), name: 'Titre ' + id, isin: '', symbol: '',
            assetClass: 'actions', role: 'core', account: 'c_cto', cashAccount: 'c_cto', qty: 10, price: 110,
            currency: 'EUR', fxSell: 1, buyPrice: 100, fxBuy: 1, gross: 1100, invested: 1000, realised: 100,
            note: '', typeActif: 'titre', ...plus });
          /* Deux releves, dont un de plus de deux ans : la carte n'a pas de
             fenetre, elle les trace tous. */
          const poser = (plus = () => {}) => {
            Fixture.poser(e => {
              const photo = e.monthly[0];
              e.monthly = [
                { ...photo, date: jour(new Date(Date.UTC(an - 2, mois - 1, 1))), v: { ...photo.v, c_pea: 7300 } },
                { ...photo, date: jour(new Date(Date.UTC(an, mois - 7, 1))), v: { ...photo.v, c_pea: 9100 } },
              ];
              for (const p of e.positions) { p.quoteTime = s(Date.now()) - 1; p.prevClose = p.price * 0.99; }
              plus(e);
            });
            recu = null;
            posRole = 'tous'; posCompte = 'tous';
            render();
          };
          const gainEcrit = () => el('.card.ptf > .ptf-gain');
          const lignes = () => tous('.card.ptf > .ptf-gain > .ptf-pv-sec');
          const tracee = () => !!el('#ptfSpark svg polyline');
          const deborde = () => document.documentElement.scrollWidth > innerWidth + 1
            || tous('.card.ptf > .ptf-gain > p, .ptf-legende').some(x => x.getBoundingClientRect().right > innerWidth + 1);

          /* 1. Des positions et des ventes : un chiffre sous le total, deux
             lignes qui le composent, puis la courbe et sa legende. */
          poser(e => { e.sales = [vente('a'), vente('b', { realised: -40, invested: 1140 })]; });
          const gain = gainHorsVersements(), total = stockTotals().balance;
          if (gain.latent == null || gain.realise == null || gain.pctLatent == null)
            return 'la fixture ne donne pas les deux termes du gain';
          if (tous('[data-action="periode-marches"], .ptf-periodes, .ptf-periode, .ptf-courbe-muette').length)
            return 'la carte offre encore une période, ou écrit encore un chiffre de période';
          const ordre = ['.ptf-total', '.ptf-gain', '.ptf-graphique', '.ptf-compo', '.ptf-jour'].map(x => el('.card.ptf > ' + x));
          if (ordre.some(x => !x)) return 'la carte perd un de ses blocs';
          const hauts = ordre.map(x => x.getBoundingClientRect().top);
          if (hauts.some((y, i) => i && y < hauts[i - 1])) return 'la carte ne suit pas l’ordre total, gain, courbe, composition, jour';
          const chiffres = tous('.card.ptf > .ptf-gain .ptf-pv-val');
          if (chiffres.length !== 1 || !chiffres[0].textContent.includes(fmtSigned(gain.montant))
              || !chiffres[0].classList.contains(cls(gain.montant)))
            return 'le gain hors versements n’est pas écrit une fois, à sa couleur, sous le total';
          if (chiffres[0].textContent.includes('%')) return 'avec des ventes, le gain entier porte un pourcentage';
          if (chiffres[0].getBoundingClientRect().top > el('.card.ptf > .ptf-gain .ptf-pv-lab').getBoundingClientRect().top)
            return 'sur téléphone, le chiffre ne précède pas son intitulé';
          if (!el('.card.ptf > .ptf-gain .ptf-pv-lab').textContent.includes(trad('Gain hors versements')) || !el('.card.ptf > .ptf-gain .aide'))
            return 'le chiffre n’a pas son intitulé ou son aide';
          if (lignes().length !== 2) return 'le détail ne tient pas en deux lignes : ' + lignes().length;
          if (!lignes()[0].textContent.startsWith(trad('Plus-value latente : {m}').split('{')[0])
              || !lignes()[0].textContent.includes(fmtSigned(gain.latent))
              || !lignes()[0].textContent.includes(fmtSignedPct(gain.pctLatent)))
            return 'la première ligne ne nomme pas la plus-value latente, son montant et son pourcentage';
          if (!lignes()[1].textContent.startsWith(trad('Résultat des ventes : {m}').split('{')[0])
              || !lignes()[1].textContent.includes(fmtSigned(gain.realise)) || lignes()[1].textContent.includes('%'))
            return 'la seconde ligne ne nomme pas le résultat des ventes, sans pourcentage';
          const rangs = lignes().map(x => x.getBoundingClientRect());
          if (rangs[1].top < rangs[0].bottom - 1 || rangs.some(r => r.left > rangs[0].left + 1))
            return 'les deux lignes du détail ne prennent pas chacune leur rangée';
          if (!tracee() || !recu || recu.valeurs.length !== 3) return 'la courbe ne trace pas les deux relevés puis le jour';
          if (Math.abs(recu.valeurs[recu.valeurs.length - 1] - total) > 0.005) return 'la courbe ne finit pas sur le total';
          if (Math.abs(recu.valeurs[0] - valeurMarchesDuReleve(Store.state.monthly[0])) > 0.005)
            return 'la courbe ne part pas du premier relevé, vieux de deux ans';
          if (!el('#ptfSpark svg .spark-depart')) return 'le niveau de départ n’a pas son repère';
          if (tous('.ptf-graphique .hero-dates span').length !== 2) return 'les dates de la courbe manquent';
          const legende = el('.ptf-graphique .ptf-legende');
          if (!legende || !legende.textContent.includes(trad('Valeur du portefeuille, versements compris')))
            return 'la courbe ne dit pas ce qu’elle trace';
          if (!legende.querySelector('.hors-ecran') || !legende.querySelector('.hors-ecran').textContent.includes(courbeMarchesRendue.depuis))
            return 'le lecteur d’écran ne reçoit pas le mois du départ';
          if (el('.ptf-graphique .ptf-pv-val') || el('.ptf-graphique button')) return 'la courbe porte encore un chiffre ou un bouton';
          const j = dayPerformance();
          if (!j.lignes.length || j.toutHorsSeance) return 'la fixture ne donne pas de chiffre du jour';
          if (!el('.ptf-jour .ptf-pv-val') || !el('.ptf-jour .ptf-pv-val').textContent.includes(fmtSigned(j.eur)))
            return 'la section du jour n’écrit plus son chiffre';
          if (deborde()) return 'Marchés déborde à 375 px';

          /* 2. Des montants longs et les deux reserves : chaque ligne tient dans
             l'ecran, en francais puis en anglais. */
          poser(e => {
            e.positions[0].qty = 1200000;
            e.positions[1].buyPrice = 0;
            e.sales = [vente('a', { qty: 100000, gross: 11000000, invested: 10000000, realised: 1000000 }),
                       vente('b', { buyPrice: 0 })];
          });
          const gros = gainHorsVersements();
          if (!gros.sansBase || !gros.ventesEcartees || Math.abs(gros.montant) < 1e6) return 'la fixture longue ne donne pas deux réserves et sept chiffres';
          if (lignes().length !== 3 || !lignes()[2].textContent.includes(trad('hors {n} sans prix d’achat').replace('{n}', gros.sansBase))
              || !lignes()[2].textContent.includes(trad('hors {n} vente(s) sans résultat calculable').replace('{n}', gros.ventesEcartees)))
            return 'les deux réserves ne suivent pas le détail, sur leur ligne';
          if (deborde()) return 'des montants longs débordent à 375 px';
          setLang('en'); render();
          if (lignes().length !== 3 || !lignes()[0].textContent.startsWith('Unrealised gain:') || !lignes()[1].textContent.startsWith('Result of sales:'))
            return 'le détail n’est pas traduit';
          if (!el('.ptf-graphique .ptf-legende').textContent.includes('Portfolio value, deposits included')) return 'la légende n’est pas traduite';
          if (deborde()) return 'en anglais, des montants longs débordent à 375 px';
          if (langue == null) localStorage.removeItem('wealth-dashboard:lang');
          else localStorage.setItem('wealth-dashboard:lang', langue);
          setLang(langue || 'fr');

          /* 3. Montants masques : ni le chiffre, ni son detail, ni l'aide ne
             laissent lire un montant ; le pourcentage, lui, reste. */
          poser(e => { e.sales = [vente('a')]; });
          montantsMasques = true; render();
          const chiffresLus = t => /\d{3,}/.test(String(t).replace(/\s/g, ''));
          if (chiffresLus(gainEcrit().textContent)) return 'montants masqués, le gain ou son détail laisse lire un montant';
          if (!lignes()[0].textContent.includes('%')) return 'montants masqués, le pourcentage des positions a disparu';
          if (chiffresLus(gainEcrit().querySelector('.aide').getAttribute('data-aide')))
            return 'montants masqués, l’aide du gain laisse lire un montant';
          montantsMasques = false;

          /* 4. Sans vente : le gain est la plus-value latente, son pourcentage
             monte en tete, et une ligne le dit. */
          poser();
          const seules = gainHorsVersements();
          if (seules.realise !== null) return 'la fixture sans vente en compte une';
          if (!el('.card.ptf > .ptf-gain .ptf-pv-val').textContent.includes(fmtSigned(seules.montant))
              || !el('.card.ptf > .ptf-gain .ptf-pv-val').textContent.includes(fmtSignedPct(seules.pctLatent)))
            return 'sans vente, le chiffre n’est pas la plus-value latente avec son pourcentage';
          if (lignes().length !== 1 || lignes()[0].textContent.trim() !== trad('Plus-value latente de tes positions détenues'))
            return 'sans vente, une ligne ne dit pas que le gain est la plus-value latente';

          /* 5. Sans aucun prix d'achat : le gain se dit indisponible, sans
             repli sur l'ecart de valeur, et la courbe reste. */
          poser(e => { for (const p of e.positions) p.buyPrice = 0; });
          if (gainHorsVersements().montant !== null) return 'la fixture sans prix d’achat donne encore un gain';
          const muet = el('.card.ptf > .ptf-gain .ptf-pv-val');
          if (!muet || !muet.classList.contains('muted') || muet.textContent.trim() !== trad('Indisponible'))
            return 'sans gain calculable, la carte ne le dit pas indisponible';
          if (/\d/.test(gainEcrit().textContent)) return 'sans gain calculable, un autre chiffre prend sa place';
          if (!tracee()) return 'sans gain calculable, la courbe disparaît';

          /* 6. Sans releves comparables : pas de courbe, ni de legende, et le
             gain reste. */
          poser(e => {
            e.sales = [vente('a')];
            e.comptes.find(x => x.id === 'c_livret').cash.push({ montant: 500, affectation: 'investir' });
          });
          if (el('#ptfSpark') || el('.ptf-graphique') || el('.ptf-legende') || recu) return 'une courbe est tracée alors que le total ne se compare pas aux relevés';
          if (!el('.card.ptf > .ptf-gain .ptf-pv-val') || !el('.card.ptf > .ptf-gain .ptf-pv-val').textContent.includes(fmtSigned(gainHorsVersements().montant)))
            return 'sans courbe, le gain hors versements disparaît';
          if (historique.length) return 'un historique de cours a été demandé : ' + historique[0];

          /* 7. Un portefeuille qui ne vaut plus rien : la composition n'a aucune
             part, la carte ne se rend pas, et la perte garde une carte a elle. */
          Fixture.poser(e => {
            for (const p of e.positions) p.price = 0;
            e.comptes.find(x => x.id === 'c_pea').cash = [];
          });
          render();
          const perte = gainHorsVersements();
          if (el('.card.ptf')) return 'un portefeuille sans valeur rend encore sa carte';
          if (perte.montant == null || perte.montant >= 0) return 'la fixture sans valeur ne donne pas de perte';
          if (!el('.ptf-gain-seul .ptf-pv-val') || !el('.ptf-gain-seul .ptf-pv-val').textContent.includes(fmtSigned(perte.montant)))
            return 'un portefeuille sans valeur ne dit plus sa perte';

          /* 8. La derniere position vendue : la carte du portefeuille ne se rend
             plus, et le gain, entierement realise, garde une carte a lui, sans
             pourcentage. */
          Fixture.poser();
          const avantVentes = gainHorsVersements();
          for (const p of [...Store.state.positions]) {
            const destination = destinationAuto(p.account);
            const v = sellPosition({ index: Store.state.positions.indexOf(p), qty: p.qty, price: p.price, fxSell: 1,
              cashAccount: destination, cashPart: partieSuggeree(destination, { credit: true }), date: todayISO() });
            if (v.erreur) return 'la vente de ' + p.name + ' ne passe pas : ' + v.erreur;
          }
          render();
          const realise = gainHorsVersements();
          if (el('.card.ptf')) return 'sans position, la carte du portefeuille se rend encore';
          if (realise.latent !== null || realise.montant == null) return 'toutes lignes vendues, le gain n’est pas entièrement réalisé';
          if (Math.abs(realise.montant - avantVentes.montant) > 0.011) return 'vendre au cours du jour a changé le gain hors versements';
          const seul = el('.ptf-gain-seul .ptf-pv-val');
          if (!seul || !seul.textContent.includes(fmtSigned(realise.montant))) return 'la dernière position vendue, le gain disparaît de Marchés';
          if (seul.textContent.includes('%')) return 'des ventes seules portent un pourcentage';
          if (!el('.ptf-gain-seul .ptf-pv-sec') || el('.ptf-gain-seul .ptf-pv-sec').textContent.trim() !== trad('Résultat de tes ventes enregistrées'))
            return 'le gain seul ne dit pas qu’il est le résultat des ventes';
          if (!el('.ptf-gain-seul .aide')) return 'le gain seul n’a pas son aide';
          return true;
        } finally {
          if (langue == null) localStorage.removeItem('wealth-dashboard:lang');
          else localStorage.setItem('wealth-dashboard:lang', langue);
          setLang(langue || 'fr');
          window.fetch = fetchAvant;
          Charts.sparkline = tracer;
          montantsMasques = masqueAvant;
          Store.save = sauver;
          Store.state = precedent;
          posRole = role; posCompte = compte;
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "Marchés sur mobile : un relevé garde le gain du jour, et la courbe se choisit dès qu'elle se trace",
        "#/history", "overview", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, tracer = Charts.sparkline;
        const langue = localStorage.getItem('wealth-dashboard:lang');
        const el = s => document.querySelector('#view ' + s);
        const tous = s => [...document.querySelectorAll('#view ' + s)];
        let recu = null;
        try {
          await new Promise((ok, ko) => {
            const script = document.createElement('script');
            script.src = '/tests/fixture.js';
            script.onload = ok; script.onerror = ko;
            document.head.append(script);
          });
          Store.save = () => {};
          Charts.sparkline = (zone, valeurs, opts) => {
            if (zone && zone.id === 'ptfSpark') recu = { valeurs, opts };
            return tracer(zone, valeurs, opts);
          };
          /* Deux releves anciens, sans photo du gain : l'etat de quelqu'un qui
             n'a encore jamais releve son gain. Le plus ancien date du milieu
             de l'annee passee, loin d'une fin d'annee quel que soit le jour
             ou le parcours se joue. */
          const an = Number(todayISO().slice(0, 4)), mois = Number(todayISO().slice(5, 7));
          const jour = d => d.toISOString().slice(0, 10);
          const ancien = jour(new Date(Date.UTC(an - 1, 5, 1)));
          Fixture.poser(e => {
            const modele = e.monthly[0];
            e.monthly = [
              { ...modele, date: ancien, v: { ...modele.v, c_pea: 7300 } },
              { ...modele, date: jour(new Date(Date.UTC(an, mois - 3, 1))), v: { ...modele.v, c_pea: 9100 } },
            ];
          });
          render();
          const gain = gainHorsVersements();
          if (gain.centimes == null || gain.sansBase || gain.ventesEcartees) return 'la fixture ne donne pas un gain sans réserve';

          const cle = currentMonthKey();
          const ligne = () => Store.state.monthly.find(x => x.date === cle);
          const ouvrirReleve = async (photographier = true) => {
            if (!cliquerVisible('[data-action="ajouter-releve"]')) return 'aucun bouton visible n’ouvre le relevé';
            if (!await attendre(() => document.querySelector('#relOk') || confirmeOuverte())) return 'ni le relevé ni son étape ne s’ouvrent';
            if (!document.querySelector('#relOk')) {
              document.querySelector('#confirmYes').click();
              if (!await attendre(() => document.querySelector('#relOk'))) return 'la fenêtre du relevé ne s’ouvre pas';
            }
            if (!photographier) return '';
            if (!document.querySelector('#relPhoto')) return 'le bouton Préremplir manque';
            document.querySelector('#relPhoto').click();
            await pause(80);
            return '';
          };
          const fermerReleve = async () => {
            const fete = document.querySelector('#fete');
            if (fete && !fete.hidden && document.querySelector('#feteOk')) document.querySelector('#feteOk').click();
            if (document.querySelector('#relFermer') && !document.querySelector('#modal').hidden) document.querySelector('#relFermer').click();
            return attendre(() => document.querySelector('#modal').hidden);
          };

          /* 0. La photo prise, puis la fenetre fermee sans enregistrer : rien
             ne s'ecrit, ni montant ni gain. */
          let refus = await ouvrirReleve();
          if (refus) return refus;
          document.querySelector('#relFermer').click();
          if (!await attendre(() => confirmeOuverte())) return 'fermer un relevé prérempli ne pose pas sa question';
          document.querySelector('#confirmNo').click();
          if (!await attendre(() => document.querySelector('#modal').hidden)) return 'le relevé ne se ferme pas sans enregistrer';
          if (Store.state.monthly.some(x => x.gainMarches) || (ligne() && !rowIsEmpty(ligne())))
            return 'fermer sans enregistrer a gardé la photo';

          /* 1. Le releve du mois, pris par le bouton : la ligne garde le gain
             que Marches affiche ce jour-la. */
          refus = await ouvrirReleve();
          if (refus) return refus;
          /* Un cours bouge entre la photo et l'enregistrement : le gain garde
             est celui de l'instant de la photo, comme les montants. */
          const cours = Store.state.positions[0].price;
          Store.state.positions[0].price = cours + 5;
          const apresClic = gainHorsVersements().centimes;
          if (apresClic === gain.centimes) return 'le cours changé ne déplace pas le gain de la fixture';
          document.querySelector('#relOk').click();
          if (!await attendre(() => ligne() && !rowIsEmpty(ligne()))) return 'le relevé du mois reste vide';
          const photo = ligne().gainMarches;
          if (!photo) return 'le relevé pris par le bouton ne garde pas le gain du jour';
          if (photo.centimes === apresClic) return 'le gain gardé est celui de l’enregistrement, pas celui de la photo';
          if (photo.le !== todayISO() || photo.centimes !== gain.centimes || photo.devise !== deviseBase())
            return 'la photo du gain ne porte pas le jour, le montant et la devise de la photo';
          if (!await fermerReleve()) return 'le relevé enregistré ne se ferme pas';

          /* Une correction ordinaire, sans reprendre de photo : la note change,
             la photo du gain reste, champ pour champ, alors que le gain du
             jour n'est plus le meme. */
          const gardee = JSON.stringify(photo);
          refus = await ouvrirReleve(false);
          if (refus) return refus;
          const note = document.querySelector('#relNote');
          note.value = 'Note fictive';
          note.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#relOk').click();
          if (!await attendre(() => ligne().comment === 'Note fictive')) return 'la correction du relevé ne s’enregistre pas';
          if (JSON.stringify(ligne().gainMarches) !== gardee) return 'une correction sans photo a touché la photo du gain';
          if (!await fermerReleve()) return 'le relevé corrigé ne se ferme pas';
          Store.state.positions[0].price = cours;

          /* 2. Le jour meme, Marches ne change pas : une photo du jour n'est
             pas un second point, la courbe de valeur reste seule et sans choix. */
          location.hash = '#/positions';
          if (!await attendre(() => el('.card.ptf'))) return 'Marchés ne se rend pas';
          if (!await attendre(() => el('#ptfSpark svg polyline'))) return 'la courbe de valeur ne se trace pas';
          if (tous('[data-action="courbe-marches"]').length) return 'le jour même du premier relevé, la carte propose déjà un choix';
          if (!el('.ptf-legende').textContent.includes(trad('Valeur du portefeuille, versements compris')))
            return 'sans courbe du gain, la légende n’est plus celle de la valeur';
          if (el('.ptf-evol') || el('.ptf-pause')) return 'sans courbe du gain, la carte porte déjà ses lignes ou une phrase de pause';

          /* 3. Une photo d'un jour anterieur : les deux mots paraissent, la
             valeur reste devant, et rien d'autre ne bouge. */
          const le = ancien.slice(0, 8) + '15';
          Store.state.monthly.find(x => x.date === ancien).gainMarches = { le, centimes: 60000, devise: deviseBase(),
            convention: CONVENTION_GAIN_MARCHES, sansBase: 0, ventesEcartees: 0 };
          recu = null;
          render();
          const mots = () => tous('.ptf-graphique [data-action="courbe-marches"]');
          if (mots().length !== 2) return 'avec une photo d’un autre jour, les deux mots ne paraissent pas';
          if (mots().map(b => b.dataset.courbe + ':' + b.getAttribute('aria-pressed')).join(' ') !== 'valeur:true gain:false')
            return 'la valeur n’est pas la mesure montrée par défaut';
          if (!recu || recu.opts.zero) return 'par défaut, la courbe tracée n’est pas celle de la valeur';
          const deborde = () => document.documentElement.scrollWidth > innerWidth + 1
            || tous('.ptf-graphique .segmented, .ptf-graphique p, .ptf-evol dt, .ptf-evol dd, .card.ptf > .ptf-gain > p')
                 .some(x => x.getBoundingClientRect().right > innerWidth + 1);
          if (deborde()) return 'les deux mots font déborder Marchés à 375 px';
          if (mots().some(b => b.getBoundingClientRect().height < 28)) return 'les deux mots sont trop bas pour un doigt';

          /* 4. Le gain choisi : sa courbe autour de zero, sa legende, deux
             lignes qui refont le chiffre ecrit au-dessus, et le choix garde. */
          recu = null;
          mots()[1].click();
          if (!await attendre(() => mots().length === 2 && mots()[1].getAttribute('aria-pressed') === 'true'))
            return 'toucher « Gain » ne le choisit pas';
          if (Store.state.meta.courbeMarches !== 'gain') return 'le choix du gain ne s’enregistre pas';
          if (document.activeElement !== mots()[1]) return 'après le choix, le focus ne revient pas sur le mot touché';
          if (!el('.ptf-legende').textContent.includes(trad('Gain hors versements, relevé par relevé')))
            return 'la légende ne dit pas que la courbe trace le gain';
          if (!recu || !recu.opts.zero || recu.valeurs.length !== 2) return 'la courbe du gain ne relie pas la photo au jour, autour de zéro';
          if (Math.abs(recu.valeurs[0] - 600) > 0.005 || Math.abs(recu.valeurs[1] - gain.centimes / 100) > 0.005)
            return 'la courbe du gain ne part pas de la photo ou ne finit pas sur le chiffre de la carte';
          if (!el('#ptfSpark svg polyline') || !el('#ptfSpark svg .spark-depart')) return 'la courbe du gain n’a pas son trait ou son repère à zéro';
          const dates = tous('.ptf-graphique .hero-dates span').map(x => x.textContent);
          if (dates.length !== 2 || dates[0] !== fmtJourMoisAn(le)) return 'la courbe du gain ne nomme pas le jour de sa première photo';
          const titres = tous('.ptf-evol dt').map(x => x.textContent.trim()), montants = tous('.ptf-evol dd');
          if (titres.length !== 2) return 'les variations ne tiennent pas en deux lignes : ' + titres.length;
          if (titres[0] !== trad('Depuis le {d}').replace('{d}', fmtJourMoisAn(le)) || titres[1] !== trad('Gain au {d}').replace('{d}', fmtJourMoisAn(le)))
            return 'les deux lignes ne nomment pas le jour de la photo';
          if (!montants[0].textContent.includes(fmtSigned((gain.centimes - 60000) / 100)) || !montants[1].textContent.includes(fmtSigned(600)))
            return 'les deux lignes ne refont pas le gain du jour';
          if (!montants[0].classList.contains(cls(gain.centimes - 60000)) || !montants[1].classList.contains('stock'))
            return 'la variation n’a pas sa couleur, ou le stock en porte une';
          if (tous('.ptf-evol dd').some(x => x.textContent.includes('%'))) return 'une variation du gain porte un pourcentage';
          if (!el('.card.ptf > .ptf-gain .ptf-pv-val').textContent.includes(fmtSigned(gain.montant))) return 'le chiffre du haut a changé avec la courbe';
          const phraseReleves = trad('Chaque relevé pris avec les montants du jour garde ce chiffre, et la courbe relie ces relevés. Une vente saisie plus tard, un prix d’achat corrigé ou une ligne ajoutée le font bouger le jour de la saisie, pas à leur date. Les relevés antérieurs ne sont pas reconstruits.');
          if (!el('.card.ptf > .ptf-gain .aide').getAttribute('data-aide').includes(phraseReleves.split('. ').pop()))
            return 'l’aide du gain ne dit pas que le passé n’est pas reconstruit';
          if (deborde()) return 'la courbe du gain déborde à 375 px';

          /* 5. Des montants longs, puis l'anglais : chaque ligne tient. */
          Store.state.positions[0].qty = 1200000;
          render();
          if (tous('.ptf-evol dt').length !== 2) return 'des montants longs font perdre les variations';
          if (deborde()) return 'des variations longues débordent à 375 px';
          setLang('en'); render();
          if (!el('.ptf-legende').textContent.includes('Gain excluding deposits, statement by statement')) return 'la légende du gain n’est pas traduite';
          if (!el('.ptf-evol-titre').textContent.includes('Change in the recorded gain') || !tous('.ptf-evol dt')[0].textContent.startsWith('Since '))
            return 'les variations ne sont pas traduites';
          if (mots().map(b => b.textContent.trim()).join('|') !== 'Value|Gain') return 'les deux mots ne sont pas traduits';
          if (deborde()) return 'en anglais, la courbe du gain déborde à 375 px';
          if (langue == null) localStorage.removeItem('wealth-dashboard:lang');
          else localStorage.setItem('wealth-dashboard:lang', langue);
          setLang(langue || 'fr');

          /* 6. Le chiffre du jour prend une reserve : la courbe du gain se met
             en pause, la valeur revient avec une phrase, et la preference
             reste pour le jour ou elle se tracera de nouveau. */
          Store.state.positions[0].qty = 100;
          Store.state.positions[1].buyPrice = 0;
          render();
          if (mots().length) return 'avec une réserve, la carte propose encore un choix';
          if (!el('.ptf-pause') || !el('.ptf-pause').textContent.includes(trad('La courbe du gain est en pause : le chiffre du jour laisse de côté une ligne ou une vente.')))
            return 'avec une réserve, la carte ne dit pas que la courbe du gain est en pause';
          if (!el('.ptf-legende').textContent.includes(trad('Valeur du portefeuille, versements compris'))) return 'en pause, la courbe de valeur ne reprend pas sa place';
          if (Store.state.meta.courbeMarches !== 'gain') return 'la pause efface la préférence';
          if (deborde()) return 'la phrase de pause déborde à 375 px';
          Store.state.positions[1].buyPrice = 70;
          render();
          if (mots().length !== 2 || mots()[1].getAttribute('aria-pressed') !== 'true') return 'la réserve levée, la courbe du gain ne revient pas';

          /* 7. Revenir a la valeur retire le reglage. */
          mots()[0].click();
          if (!await attendre(() => mots().length === 2 && mots()[0].getAttribute('aria-pressed') === 'true'))
            return 'toucher « Valeur » ne la choisit pas';
          if ('courbeMarches' in Store.state.meta) return 'revenir à la valeur laisse le réglage écrit';
          if (el('.ptf-evol')) return 'revenu à la valeur, les variations du gain restent à l’écran';
          return true;
        } finally {
          if (langue == null) localStorage.removeItem('wealth-dashboard:lang');
          else localStorage.setItem('wealth-dashboard:lang', langue);
          setLang(langue || 'fr');
          Charts.sparkline = tracer;
          Store.save = sauver;
          Store.state = precedent;
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "Cible sur mobile : l'état du plan, la sortie d'une classe et son retour, les aides",
        "#/rebalance", "positions", 375,
        # Le demarrage rend la page une derniere fois quand ses cours arrivent,
        # parfois plusieurs secondes apres le signal de rendu : ce rendu
        # emporterait le focus et refermerait une aide ouverte. Le parcours
        # attend donc la fin du demarrage, dans un corps a lui : vingt secondes
        # au plus, sous le delai d'un appel au navigateur, pour que l'echec
        # revienne avec sa phrase.
        [_CIBLE_JS + r"""
        return jouer(async () => await attendre(() => document.documentElement.dataset.demarrage === 'fini', 20000)
          || 'le démarrage de la page ne se termine pas');
        """,
         _CIBLE_JS + r"""
        return jouer(async () => {
          window.__cible = { precedent: Store.state, sauver: Store.save };
          /* Le focus se lit au moment ou il est donne : un rendu de fond peut
             le reprendre ensuite, et ce n'est pas ce que le geste promet. */
          const focusRecu = [];
          document.addEventListener('focusin', e => focusRecu.push(e.target.dataset?.action || e.target.tagName));
          await new Promise((ok, ko) => {
            const script = document.createElement('script');
            script.src = '/tests/fixture.js';
            script.onload = ok; script.onerror = ko;
            document.head.append(script);
          });
          Store.save = () => {};

          /* 1. Chaque classe dans sa marge : la carte tient dans son titre, et
             aucune ligne n'ecrit un etat normal. */
          poser({ classes: { actions: 80, metaux: 7 }, cashToInvest: 13 });
          if (!etat() || !etat().classList.contains('plan-ok') || etat().textContent.trim() !== trad('✓ Rien à arbitrer'))
            return 'dans la marge, l’état ne se lit pas à droite du titre';
          if (el('.card.plan > .empty') || el('.card.plan > p') || el('.card.plan .plan-cols'))
            return 'dans la marge, la carte du plan écrit encore sous son titre';
          if (tous('.reeq-classes .reeq-ligne').length !== 3) return 'les trois lignes de la graine ne se rendent pas';
          if (tous('.reeq-classes .reeq-ecart').length
              || el('.reeq-classes').textContent.includes(trad('dans la marge')))
            return 'une ligne dans sa marge écrit encore son état';
          if (el('.perimetre-tete') || el('.reeq-pied') || el('[data-action="retirer-classe-cible"]'))
            return 'le paragraphe de périmètre, le tableau du pied ou la croix d’une ligne sont revenus';
          if (el('#versementCible') || el('.versement-liste'))
            return 'une seconde liste de montants par classe est revenue sous le plan';

          /* 2. Un ecart se dit toujours, sur sa ligne et dans le plan. */
          poser({ classes: { actions: 60, metaux: 27 }, cashToInvest: 13 });
          if (tous('.reeq-classes .reeq-ecart.a-faire').length < 2 || !el('.card.plan .plan-cols') || etat())
            return 'un écart hors marge ne s’écrit plus, ou le titre compte encore les lignes du plan';
          /* Une jambe tient en deux mots, la classe et son montant, et les
             montants forment une colonne a droite. */
          const jambes = tous('.card.plan .plan-cols li');
          if (!jambes.length || jambes.some(li => li.children.length !== 2 || !li.querySelector('.montant-plan')
              || li.textContent.includes('%')))
            return 'une jambe du plan écrit autre chose que sa classe et son montant';
          const droites = jambes.map(li => Math.round(li.querySelector('.montant-plan').getBoundingClientRect().right));
          if (new Set(droites).size !== 1) return 'les montants du plan ne forment pas une colonne';

          /* 3. Une marge franchie dont les mouvements s'arrondissent a zero :
             ni coche, ni plan. */
          poser({ classes: { actions: 60, metaux: 40 }, cashToInvest: 0 }, s => {
            s.positions.find(p => p.id === 'p_etf').qty = 0.01;
            s.positions.find(p => p.id === 'p_or').qty = 0;
            s.comptes.find(c => c.id === 'c_pea').cash[0].montant = 0.1;
          });
          if (!planDeclenche(rebalanceRows()) || mouvementsDuPlan(rebalanceRows()).length)
            return 'l’état des écarts de moins d’un euro ne se pose pas';
          if (!etat() || etat().classList.contains('plan-ok') || etat().textContent.trim() !== trad('Écarts inférieurs à 1 {dev}')
              || el('.card.plan .plan-cols'))
            return 'des écarts de moins d’un euro se lisent comme une marge tenue';

          /* 4. Sortir une classe par le bouton de la liste. La classe decoupee
             par role figure une fois dans le choix et sort entiere. */
          const decoupe = { core: 50, satellite: 30 };
          poser({ classes: { actions: { ...decoupe }, metaux: 7 }, cashToInvest: 13 });
          const tg = () => Store.state.targets;
          const choix = v => document.querySelector('#modalBody .choix-ligne[data-v="' + v + '"]');
          const ouvrir = async () => cliquerVisible('[data-action="sortir-classe-cible"]')
            && await attendre(() => document.querySelector('#modalBody .choix-ligne'));
          if (!await ouvrir()) return 'aucun bouton visible n’ouvre le choix de la classe à sortir';
          const proposes = [...document.querySelectorAll('#modalBody .choix-ligne')].map(b => b.dataset.v);
          if (proposes.join(',') !== 'actions,metaux,cashToInvest')
            return 'le choix ne propose pas chaque classe une fois, puis la trésorerie (' + proposes.join(',') + ')';
          /* Annuler ne change rien, et rend le focus au bouton du geste. */
          focusRecu.length = 0;
          document.querySelector('#chxCancel').click();
          await pause(120);
          if ((tg().exclues || []).length || JSON.stringify(tg().classes.actions) !== JSON.stringify(decoupe))
            return 'annuler le choix modifie les cibles';
          if (focusRecu.at(-1) !== 'sortir-classe-cible')
            return 'après l’annulation, le focus ne revient pas sur le bouton du geste';
          /* Le fond annule comme le bouton : meme reponse, meme retour du
             focus. Echap passe par la meme porte, et se joue plus bas par une
             vraie touche. */
          if (!await ouvrir()) return 'le choix ne se rouvre pas après une annulation';
          focusRecu.length = 0;
          document.querySelector('#modal').click();
          await pause(120);
          if ((tg().exclues || []).length) return 'fermer le choix par le fond modifie les cibles';
          if (focusRecu.at(-1) !== 'sortir-classe-cible')
            return 'fermé par le fond, le choix ne rend pas le focus au bouton du geste';
          const sortir = async v => {
            if (!await ouvrir() || !choix(v)) return false;
            focusRecu.length = 0;
            choix(v).click();
            return attendre(() => (tg().exclues || []).includes(v));
          };
          if (!await sortir('actions')) return 'la classe choisie ne sort pas';
          await pause(120);
          if (tous('.reeq-classes .reeq-ligne').length !== 2) return 'la classe sortie garde ses lignes';
          if (!el('[data-action="reintegrer-classe"][data-cle="actions"]')) return 'la classe sortie n’est pas proposée au retour';
          if (focusRecu.at(-1) !== 'sortir-classe-cible')
            return 'après la sortie, le focus ne revient pas sur le bouton du geste';
          /* Le retour rend les deux cibles de role telles quelles. */
          el('[data-action="reintegrer-classe"][data-cle="actions"]').click();
          if (!await attendre(() => !(tg().exclues || []).length)) return 'la classe ne revient pas';
          if (JSON.stringify(tg().classes.actions) !== JSON.stringify(decoupe))
            return 'la classe revient sans ses deux cibles de rôle';

          /* 5. La derniere sortie vide la base : la page ne devient pas une
             impasse, et n'invite pas a creer un compte qui existe. */
          for (const v of ['actions', 'metaux', 'cashToInvest'])
            if (!await sortir(v)) return 'la sortie de ' + v + ' ne se fait pas';
          await pause(120);
          if (rebalanceRows().base > 0.005) return 'la base ne se vide pas';
          if (tous('[data-action="reintegrer-classe"]').length !== 3) return 'base vidée, les sorties ne sont plus réintégrables';
          if (el('[data-action="ajouter-compte"]') || !el('.empty')?.textContent.includes(trad('Tout ce que tu as placé est sorti du rééquilibrage : remets une classe pour retrouver tes cibles.')))
            return 'base vidée par les sorties, la page invite à créer un compte';
          if (focusRecu.at(-1) !== 'reintegrer-classe')
            return 'après la dernière sortie, le focus se perd';
          el('[data-action="reintegrer-classe"][data-cle="actions"]').click();
          if (!await attendre(() => tous('.reeq-classes .reeq-ligne').length === 2)) return 'la page ne revient pas de la base vide';

          /* 6. Les aides portent ce que la page n'ecrit plus : elles se
             lisent en entier, et se disent aux lecteurs d'ecran. D'abord
             debout, a 375 x 900. */
          if (!panneau || panneau.getAttribute('role') !== 'tooltip' || !annonce) return 'le panneau d’aide ou sa zone vivante manquent';
          poser({ classes: { actions: 60, metaux: 27 }, cashToInvest: 13 }, s => { s.targets.exclues = ['monetaire']; });
          return aidesLisibles();
        });
        """,
         # Couche : les dimensions d'un telephone tourne, pour de bon.
         "FENETRE:667x375",
         _CIBLE_JS + r"""
        return jouer(async () => {
          if (!await attendre(() => innerWidth === 667 && innerHeight === 375, 2000))
            return 'la fenêtre ne prend pas ses dimensions couchées';
          return aidesLisibles();
        });
        """,
         # Le repli : une fenetre plus basse que la plus longue des aides.
         "FENETRE:375x160",
         _CIBLE_JS + r"""
        return jouer(async () => {
          if (!await attendre(() => innerHeight === 160, 2000)) return 'la fenêtre ne prend pas sa hauteur réduite';
          render();
          const long = laPlusLongue();
          if (lisible(long) !== true || !panneau.classList.contains('defile'))
            return 'une aide plus haute que la fenêtre ne passe pas en repli';
          panneau.scrollTop = 0;
          /* Le doigt se pose en bas de l'aide et remonte : c'est le geste qui
             la fait defiler. */
          const r = panneau.getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          window.__doigts = { bas: { x, y: Math.round(r.bottom - 14) }, haut: { x, y: Math.round(r.top + 14) } };
          return true;
        });
        """,
         "DOIGT:poser:bas",
         "DOIGT:glisser:haut",
         _CIBLE_JS + r"""
        return jouer(async () => {
          if (!await attendre(() => panneau.scrollTop > 0, 1500)) return 'une aide en repli ne défile pas sous le doigt';
          if (panneau.hidden) return 'poser le doigt sur une aide en repli la referme';
          return true;
        });
        """,
         "DOIGT:lever",
         _CIBLE_JS + r"""
        return jouer(async () => {
          /* Plus long que la fermeture differee : une aide qui se fermerait
             apres le geste se verrait ici. */
          await pause(450);
          if (panneau.hidden) return 'lever le doigt referme l’aide';
          if (!document.activeElement?.dataset?.aide) return 'le geste a pris le focus au « ? »';
          panneau.scrollTop = 0;
          /* Ce que la page entend d'Echap : rien tant qu'une aide est ouverte. */
          window.__cible.echaps = 0;
          window.__cible.espion = e => { if (e.key === 'Escape') window.__cible.echaps++; };
          document.addEventListener('keydown', window.__cible.espion);
          return true;
        });
        """,
         "TOUCHE:ArrowDown",
         _CIBLE_JS + r"""
        return jouer(async () => (panneau.scrollTop > 0 && !panneau.hidden)
          || 'une aide en repli ne suit pas les flèches');
        """,
         "TOUCHE:Escape",
         _CIBLE_JS + r"""
        return jouer(async () => {
          if (!panneau.hidden || annonce.textContent) return 'Échap ne referme pas l’aide';
          if (window.__cible.echaps) return 'Échap, pris par l’aide, atteint aussi la page';
          return true;
        });
        """,
         "TOUCHE:Escape",
         _CIBLE_JS + r"""
        return jouer(async () => {
          if (window.__cible.echaps !== 1) return 'aide fermée, Échap ne revient pas à la page';
          /* A la souris : quitter le "?" pour rejoindre une aide qui defile ne
             la ferme pas ; la quitter, si. */
          document.activeElement?.blur?.();
          const long = laPlusLongue();
          long.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          if (panneau.hidden || !panneau.classList.contains('defile')) return 'au survol, l’aide en repli ne s’ouvre pas';
          long.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
          panneau.dispatchEvent(new MouseEvent('mouseenter'));
          await pause(450);
          if (panneau.hidden) return 'l’aide se ferme quand la souris la rejoint';
          panneau.dispatchEvent(new MouseEvent('mouseleave'));
          await pause(450);
          if (!panneau.hidden) return 'l’aide reste ouverte une fois la souris partie';
          /* Le choix de la classe a sortir, rouvert pour etre annule par une
             vraie touche. */
          if (!cliquerVisible('[data-action="sortir-classe-cible"]')
              || !await attendre(() => document.querySelector('#modalBody .choix-ligne')))
            return 'aucun bouton visible n’ouvre le choix de la classe à sortir';
          window.__cible.exclues = JSON.stringify(Store.state.targets.exclues || []);
          window.__cible.focus = [];
          window.__cible.ecoute = e => window.__cible.focus.push(e.target.dataset?.action || e.target.tagName);
          document.addEventListener('focusin', window.__cible.ecoute);
          return true;
        });
        """,
         "TOUCHE:Escape",
         _CIBLE_JS + r"""
        return jouer(async () => {
          document.removeEventListener('keydown', window.__cible.espion);
          document.removeEventListener('focusin', window.__cible.ecoute);
          /* Echap repond "Annuler" : rien ne sort, et le focus revient au
             bouton du geste. */
          if (!await attendre(() => window.__cible.focus.at(-1) === 'sortir-classe-cible', 1500))
            return 'fermé par Échap, le choix ne rend pas le focus au bouton du geste';
          if (JSON.stringify(Store.state.targets.exclues || []) !== window.__cible.exclues)
            return 'fermer le choix par Échap modifie les cibles';
          return true;
        }, true);
        """],
    ),
    (
        "Journal des ventes sur mobile : période, compte, frais et rattachement",
        "#/positions", "positions", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, sauvegarder = Store.addBackup;
        const range = salesRange, compte = salesAccount, deroule = journalDeroule;
        const controle = JOURNAUX.ventes;
        /* Les montants et le bilan se lisent en francais : la langue est
           fixee le temps du parcours, puis rendue (le runner d'integration
           annonce l'anglais). */
        const langue = localStorage.getItem('wealth-dashboard:lang');
        setLang('fr');
        const cto = 'cto_parcours_ventes', pea = 'pea_parcours_ventes';
        const memo = { id: 'm', date: '2026-01-20', name: 'Titre à rattacher', account: '', cashAccount: '',
          declaree: true, gross: 102.15, realised: 2.15, invested: 100, note: 'Vente sur CTO Fictif Nord' };
        const vente = { id: 'v', date: '2026-03-10', name: 'Titre fictif USD', account: cto, qty: 2,
          currency: 'USD', price: 60, buyPrice: 55, grossOriginal: 120, fxSell: .9, fxDate: '2026-03-10',
          gross: 108, invested: 95.66, realised: 12.34, fees: 1, feesCurrency: 'USD' };
        const ancien = { ...vente, id: 'p', date: '2026-02-02', name: 'Titre fictif PEA', account: pea,
          currency: 'EUR', fees: undefined, feesEUR: 0 };
        const cession = { ...vente, id: 'b', name: 'Bien fictif vendu', account: 'bien_fictif',
          typeActif: 'bien', cession: 'vente', gross: 300, invested: 100, realised: 200 };
        const el = s => document.querySelector(s);
        const choix = (action, valeur) => {
          const champ = el(`select[data-action-change="${action}"]`);
          if (!champ || ![...champ.options].some(o => o.value === valeur)) return false;
          champ.value = valeur;
          champ.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        };
        const bilan = () => el('#bilanJournalVentes').textContent;
        const lignes = () => [...document.querySelectorAll('#pliVentes [data-action="open-sale"]')];
        try {
          Store.save = () => {};
          Store.addBackup = () => {};
          Store.state = { ...precedent, meta: { ...precedent.meta, marches: null, autoRefresh: false },
            etabs: [], comptes: [{ id: cto, type: 'cto', libelle: 'CTO Fictif Nord', cash: [], lignes: [] },
              { id: 'cash_fictif', type: 'courant', libelle: 'Cash fictif', cash: [], lignes: [] },
              { id: 'wallet_fictif', type: 'crypto', libelle: 'Wallet fictif', cash: [], lignes: [] }],
            accounts: [{ id: pea, label: 'Ancien PEA Fictif Sud', type: 'pea' }],
            sales: [memo, vente, ancien, cession], positions: [], now: {},
            purchases: [{ id: 'a', date: '2024-01-02', name: 'Achat fictif', qty: 1, price: 1, currency: 'EUR' }] };
          refreshAccounts();
          salesRange = '2026'; salesAccount = null; journalDeroule = true;
          JOURNAUX.ventes = { requete: '', titre: null, cache: null };
          render();
          const an = el('[data-action-change="sales-range"]').getBoundingClientRect();
          const ac = el('[data-action-change="sales-account"]').getBoundingClientRect();
          if (!(an.right < ac.left && an.top === ac.top && ac.height >= 44)) return 'les deux filtres ne tiennent pas côte à côte';
          if (document.documentElement.scrollWidth > innerWidth + 1) return 'la page déborde sur mobile';
          const comptesFiltre = [...el('[data-action-change="sales-account"]').options].map(o => o.value);
          if (!comptesFiltre.includes(pea) || ['cash_fictif', 'wallet_fictif', 'bien_fictif'].some(id => comptesFiltre.includes(id)))
            return 'le menu conserve des comptes hors marchés ou omet le PEA historique';
          if (lignes().some(b => b.textContent.includes(cession.name))) return 'une cession immobilière reste dans le journal de Marchés';
          if (el('.ventes-evolution select') || !bilan().includes('bases de frais mixtes'))
            return 'le graphique doit réunir les bases sans sélecteur';
          const mois = [...document.querySelectorAll('.ventes-mois tbody tr')];
          if (!mois[0]?.cells[1].textContent.includes('2,15') || !mois[2]?.cells[2].textContent.includes('25,93'))
            return 'janvier et le cumul doivent inclure toutes les bases de frais';
          if (!lignes().some(b => b.textContent.includes(ancien.name))) return 'le PEA historique manque dans Tous les comptes';
          const ligneCompte = id => [...document.querySelectorAll('[data-action="ventes-compte"]')].find(b => b.dataset.i === id);
          if (!ligneCompte(cto)?.textContent.includes('11,44') || !ligneCompte(pea)?.textContent.includes('12,34')
              || !ligneCompte('')?.textContent.includes('2,15') || ligneCompte(cto).getBoundingClientRect().height < 44)
            return 'le résultat de chaque compte manque à la lecture mobile';
          const saisie = el('.journal-filtre-champ[data-journal="ventes"]');
          saisie.value = 'Titre fictif'; saisie.dispatchEvent(new Event('input'));
          ligneCompte(cto).click();
          if (el('[data-action-change="sales-account"]').value !== cto
              || el('[data-action-change="sales-range"]').value !== '2026'
              || el('.journal-filtre-champ[data-journal="ventes"]').value !== 'Titre fictif'
              || !el('#pliVentes').open || lignes().length !== 1)
            return 'la ligne du compte perd le filtre ou ses opérations';
          el('[data-action="ventes-retour-comptes"]').click();
          if (el('[data-action-change="sales-account"]').value !== '*' || !ligneCompte(pea)) return 'le retour à tous les comptes ne fonctionne pas';
          const rechercheRendue = el('.journal-filtre-champ[data-journal="ventes"]');
          rechercheRendue.value = ''; rechercheRendue.dispatchEvent(new Event('input'));
          if (!choix('sales-account', cto) || lignes().length !== 1 || lignes()[0].textContent.includes(ancien.name))
            return 'le filtre CTO laisse une vente d’un autre compte';
          if (!bilan().includes('11,44') || !el('#graphiqueJournalVentes polyline')
              || el('#graphiqueJournalVentes').querySelectorAll('g.vb').length !== 12) return 'le bilan ou les 12 mois du graphique ne suivent pas les filtres';
          const recherche = el('.journal-filtre-champ[data-journal="ventes"]');
          recherche.value = 'introuvable'; recherche.dispatchEvent(new Event('input'));
          if (!bilan().includes('introuvable') || lignes().length || bilan().includes('11,44')) return 'la recherche ne filtre pas toute la section';
          recherche.value = ''; recherche.dispatchEvent(new Event('input'));
          el('[data-action="ventes-titre"]').click();
          if (!el('#pliVentes').open || lignes().length !== 1) return 'le titre n’ouvre pas ses opérations';
          lignes()[0].click();
          const detail = el('#modalBody').textContent;
          if (!detail.includes('USD') || !detail.includes('0,900000') || !detail.includes('11,44') || !detail.includes('CTO Fictif Nord'))
            return 'le détail a perdu la devise, le change, le résultat au centime ou le compte';
          el('#modalClose').click();
          if (!choix('sales-range', '2024') || !bilan().includes('Aucune vente') || lignes().length)
            return 'une année vide ne s’affiche pas correctement';
          choix('sales-range', '2026');
          choix('sales-account', '');
          lignes()[0].click();
          if (!el('[data-action="rattacher-vente"]') || memo.compteJournal) return 'la suggestion ne reste pas à valider';
          el('[data-action="rattacher-vente"]').click();
          if (!confirmeOuverte()) return 'la suggestion est appliquée sans confirmation';
          el('#confirmYes').click();
          if (!await attendre(() => memo.compteJournal === cto && !el('[data-action="rattacher-vente"]')
              && el('#modalBody').textContent.includes('CTO Fictif Nord'))) return 'le compte suggéré n’est pas écrit ou le détail n’est pas actualisé';
          el('#modalBody [data-action="edit-sale"]').click();
          if (!await attendre(() => el('#f_compteJournal')?.value === cto)) return 'le compte historique n’est pas modifiable';
          el('#f_compteJournal').value = '';
          el('#frmOk').click();
          if (!await attendre(() => memo.compteJournal === '')) return 'le rattachement ne peut pas être retiré';
          if (memo.account || memo.cashAccount || Store.state.positions.length || Store.state.comptes[0].cash.length)
            return 'un rattachement a modifié une source de vente, une position ou le cash';
          location.hash = '#/accounts';
          if (!await attendre(() => el('#pliCessionsActifs'))) return 'l’historique des cessions manque dans Actifs';
          el('#pliCessionsActifs summary').click();
          if (!await attendre(() => el('#pliCessionsActifs [data-action="open-sale"]')?.textContent.includes(cession.name)))
            return 'la cession n’est plus consultable';
          el('#pliCessionsActifs [data-action="open-sale"]').click();
          if (!el('#modalTitle').textContent.includes(cession.name) || !el('#modalBody [data-action="del-sale"]'))
            return 'le détail de la cession a perdu le geste d’annulation';
          return true;
        } finally {
          if (confirmeOuverte()) el('#confirmNo').click();
          if (!el('#modal').hidden) el('#modalClose').click();
          Store.state = precedent;
          Store.save = sauver; Store.addBackup = sauvegarder;
          salesRange = range; salesAccount = compte; journalDeroule = deroule;
          JOURNAUX.ventes = controle;
          if (langue === null) localStorage.removeItem('wealth-dashboard:lang'); else setLang(langue);
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "Graphique des ventes sur mobile : dix ans d'historique restent lisibles",
        "#/positions", "positions", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, sauvegarder = Store.addBackup;
        const range = salesRange, compte = salesAccount, pasAvant = pasVentes;
        const controle = JOURNAUX.ventes;
        const langue = localStorage.getItem('wealth-dashboard:lang');
        setLang('fr');
        const cto = 'cto_parcours_pas';
        /* De mars 2016 a janvier 2026 : 119 mois, 41 trimestres, 11 annees dont
           deux partielles. Une vente par mois, montants fictifs. Fevrier 2020
           porte un gain que mars reprend : le cumul culmine au milieu d'un
           trimestre et redescend avant sa cloture. */
        const ventes = [];
        for (let i = 0; i < 119; i++) {
          const rang = 2016 * 12 + 2 + i, mois = `${Math.floor(rang / 12)}-${String(rang % 12 + 1).padStart(2, '0')}`;
          const realised = mois === '2020-02' ? 9000 : mois === '2020-03' ? -9000 : ((i * 37) % 211 - 90) * 2;
          ventes.push({ id: 'v' + i, date: mois + '-10', name: 'Titre fictif ' + (i % 5), account: cto, qty: 1,
            currency: 'EUR', price: 20000 + realised, buyPrice: 20000, gross: 20000 + realised, invested: 20000,
            realised, feesEUR: 0 });
        }
        const el = s => document.querySelector(s);
        const tous = s => [...document.querySelectorAll(s)];
        const choisirAnnee = valeur => {
          const champ = el('select[data-action-change="sales-range"]');
          if (!champ || ![...champ.options].some(o => o.value === valeur)) return false;
          champ.value = valeur;
          champ.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        };
        const G = '#graphiqueJournalVentes';
        const barres = () => tous(G + ' g.vb');
        const reperes = () => tous(G + ' text.vb-repere');
        const lignes = () => tous('.ventes-mois tbody tr');
        const bouton = pas => el(`[data-action="pas-ventes"][data-pas="${pas}"]`);
        const allume = () => tous('[data-action="pas-ventes"].on').map(b => b.dataset.pas).join();
        const courbe = () => el(G + ' polyline').getAttribute('points').trim().split(' ').map(p => p.split(',').map(Number));
        const cumulFinal = () => lignes().at(-1).cells[2].textContent.trim();
        /* Ce qui doit tenir a chaque pas : le nombre de barres et de lignes, un
           point de courbe par mois, dans le trace et a sa place civile, un axe
           dont les etiquettes restent dans le dessin sans se toucher, le titre
           et le tableau au nom du pas, et le cumul final du bilan. */
        const lire = (pas, nb, mois, mot, premiere, derniere, total) => {
          if (barres().length !== nb) return `${barres().length} barres au lieu de ${nb}`;
          if (lignes().length !== nb) return `${lignes().length} lignes de tableau au lieu de ${nb}`;
          const pts = courbe();
          if (pts.length !== mois) return `la courbe porte ${pts.length} points au lieu de ${mois}`;
          const traits = tous(G + ' svg > line');
          const ys = traits.map(l => Number(l.getAttribute('y1')));
          if (pts.some(([, y]) => y < Math.min(...ys) - 0.5 || y > Math.max(...ys) + 0.5)) return 'la courbe sort du tracé';
          const x1 = Number(traits[0].getAttribute('x1')), bande = (Number(traits[0].getAttribute('x2')) - x1) / nb;
          if (Math.abs(pts[0][0] - (x1 + bande * premiere)) > 0.5
              || Math.abs(pts.at(-1)[0] - (x1 + bande * (nb - 1 + derniere))) > 0.5)
            return 'le premier ou le dernier mois de la courbe n’est pas à sa place';
          const svg = el(G + ' svg').getBoundingClientRect();
          const boites = reperes().map(t => t.getBoundingClientRect());
          if (boites.length < 2) return 'l’axe porte moins de deux étiquettes';
          if (boites.some(b => b.left < svg.left - 0.5 || b.right > svg.right + 0.5)) return 'une étiquette de l’axe sort du dessin';
          if (boites.some((b, i) => i && b.left < boites[i - 1].right + 2)) return 'deux étiquettes de l’axe se touchent';
          if (reperes().some(t => /\d{4}-\d{2}/.test(t.textContent))) return 'une date de l’axe est au format ISO';
          if (!el('.ventes-evolution h3').textContent.includes(mot.titre)
              || !el('.ventes-mois summary').textContent.includes(mot.tableau)
              || el('.ventes-mois thead th').textContent !== mot.colonne) return 'le titre ou le tableau ne nomme pas le pas';
          if (total !== undefined && cumulFinal() !== total) return `le cumul final vaut ${cumulFinal()} au lieu de ${total}`;
          if (document.documentElement.scrollWidth > innerWidth + 1) return 'la page déborde sur mobile';
          return '';
        };
        const MOTS = {
          mois: { titre: 'mensuel', tableau: 'par mois', colonne: 'Mois' },
          trimestre: { titre: 'trimestriel', tableau: 'par trimestre', colonne: 'Trimestre' },
          annee: { titre: 'annuel', tableau: 'par année', colonne: 'Année' },
        };
        try {
          Store.save = () => {};
          Store.addBackup = () => {};
          Store.state = { ...precedent, meta: { ...precedent.meta, marches: null, autoRefresh: false },
            etabs: [], comptes: [{ id: cto, type: 'cto', libelle: 'CTO Fictif Nord', cash: [], lignes: [] }],
            accounts: [], sales: ventes, positions: [], now: {}, purchases: [] };
          refreshAccounts();
          salesRange = 'all'; salesAccount = null; pasVentes = null;
          JOURNAUX.ventes = { requete: '', titre: null, cache: null };
          render();
          if (!el(G + ' svg')) return 'le graphique des ventes manque';
          if (allume() !== 'trimestre') return `dix ans doivent s’ouvrir au trimestre, pas sur « ${allume()} »`;
          const total = el('.ventes-resultat dd b').textContent.trim();
          let faute = lire('trimestre', 41, 119, MOTS.trimestre, 2.5 / 3, 0.5 / 3, total);
          if (faute) return faute + ' (trimestre)';
          if (tous(G + ' .vb-barre').some(r => r.getBoundingClientRect().width < 3)) return 'une barre du trimestre fait moins de 3 px';
          if (reperes().some(t => !/^\d{4}$/.test(t.textContent))) return 'au trimestre, l’axe ne doit nommer que des années';
          bouton('annee').click();
          if (allume() !== 'annee' || document.activeElement !== bouton('annee')) return 'le pas Année ne s’allume pas ou perd le focus';
          faute = lire('annee', 11, 119, MOTS.annee, 2.5 / 12, 0.5 / 12, total);
          if (faute) return faute + ' (année)';
          bouton('mois').click();
          if (allume() !== 'mois' || document.activeElement !== bouton('mois')) return 'le pas Mois ne s’allume pas ou perd le focus';
          faute = lire('mois', 119, 119, MOTS.mois, 0.5, 0.5, total);
          if (faute) return faute + ' (mois)';
          if (reperes().at(-1).textContent !== fmtMoisAn('2026-01')) return 'au mois, la dernière date doit porter son année';
          if (!choisirAnnee('2025')) return 'l’année 2025 manque au menu';
          if (el('[data-action="pas-ventes"]')) return 'sous une année choisie, le pas ne se choisit pas';
          faute = lire('mois', 12, 12, MOTS.mois, 0.5, 0.5);
          if (faute) return faute + ' (année 2025)';
          if (reperes().some(t => /\d{4}/.test(t.textContent))) return 'sous une année choisie, l’axe ne répète pas l’année';
          Store.state = { ...Store.state, sales: ventes.slice(-8) };
          salesRange = 'all'; pasVentes = null;
          render();
          if (allume() !== 'mois' || barres().length !== 8) return 'un historique court sous « Toutes les années » garde le sélecteur, au mois';
          return true;
        } finally {
          Store.state = precedent;
          Store.save = sauver; Store.addBackup = sauvegarder;
          salesRange = range; salesAccount = compte; pasVentes = pasAvant;
          JOURNAUX.ventes = controle;
          if (langue === null) localStorage.removeItem('wealth-dashboard:lang'); else setLang(langue);
          refreshAccounts(); render();
        }
        """,
    ),
    (
        "« Annuler » défait le dernier geste, et l'enregistrement suit",
        "#/data", "data", 1280,
        r"""
        const avant = Store.state.meta.objective;
        Store._lastPush = 0;
        Store.state.meta.objective = (Number(avant) || 0) + 12345;
        Store.save(); render();
        const annule = Store.state.meta.savedAt;
        await pause(120);
        const b = [...document.querySelectorAll('#view [data-action="undo"]')].find(visible);
        if (!b) return 'le bouton Annuler n’est pas visible';
        if (b.disabled) return 'le bouton Annuler dort alors qu’un geste vient d’être fait';
        b.click();
        if (!await attendre(() => Store.state.meta.objective === avant)) return 'l’objectif n’est pas revenu';
        const stocke = JSON.parse(localStorage.getItem(cleStockage()) || 'null');
        if (!stocke || stocke.meta.objective !== avant) return 'le stockage garde l’état annulé';
        if (!(Store.state.meta.savedAt > annule)) return 'l’état restauré n’est pas daté après l’état annulé';
        return true;
        """,
    ),
    (
        "Les dépenses du mois s'écrivent depuis leur fenêtre",
        "#/budget", "budget", 390,
        r"""
        if (!cliquerVisible('[data-action="saisir-mois-courant"]')) return 'aucun bouton visible n’ouvre la saisie du mois';
        if (!await attendre(() => document.querySelector('#modalBody [data-cat]'))) return 'la fenêtre des dépenses ne s’ouvre pas';
        const champ = document.querySelector('#modalBody [data-cat]');
        const cat = champ.dataset.cat;
        champ.value = '123,45';
        champ.dispatchEvent(new Event('input', { bubbles: true }));
        champ.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('#depOk').click();
        const cle = todayISO().slice(0, 7) + '-01';
        const ecrit = () => { const r = Store.state.budget.expenses.find(x => x.month === cle); return r && num(r.v[cat]) === 123.45; };
        if (!await attendre(ecrit)) return `le montant n’est pas écrit dans ${cat}`;
        const stocke = JSON.parse(localStorage.getItem(cleStockage()) || 'null');
        const r = stocke && stocke.budget.expenses.find(x => x.month === cle);
        if (!r || num(r.v[cat]) !== 123.45) return 'le montant n’est pas enregistré';
        const fermer = document.querySelector('#depFermer');
        if (fermer) fermer.click();
        return true;
        """,
    ),
    (
        "Une capture d'écran devient des dépenses à vérifier",
        "#/budget", "budget", 390,
        r"""
        /* Un serveur qui sait lire, simule dans la page : la sante annonce la
           lecture, la route rend deux operations. Rien ne s'ecrit : la fenetre
           s'arrete a l'etape des colonnes et se referme. */
        const sante0 = Quotes.healthData, fetch0 = window.fetch;
        try {
          Quotes.healthData = () => Promise.resolve({ ok: true, lecture: true });
          let envoye = null;
          window.fetch = async (url, o) => {
            if (!String(url).endsWith('/api/lire-captures')) return fetch0(url, o);
            envoye = JSON.parse(o.body);
            return new Response(JSON.stringify({ operations: [
              { date: '2026-10-02', libelle: 'CB CAFE', montant: -3.2, capture: 1, incertain: false,
                categorie: expenseCategories()[0] || '' },
              { date: '2026-10-03', libelle: 'CB PAIN', montant: -1.1, capture: 1, incertain: true, categorie: '' },
            ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
          };
          if (!cliquerVisible('[data-action="importer-tableau"][data-cible="depenses"]')) return 'aucun bouton visible n’ouvre l’import des dépenses';
          if (!await attendre(() => (document.querySelector('#impFichier')?.accept || '').includes('image/png')))
            return 'le champ n’accepte pas les captures quand la lecture est offerte';
          const champ = document.querySelector('#impFichier');
          if (!champ.multiple) return 'le champ ne prend pas plusieurs captures';
          const toile = document.createElement('canvas');
          toile.width = 40; toile.height = 80;
          toile.getContext('2d').fillRect(0, 0, 40, 80);
          const blob = await new Promise(r => toile.toBlob(r, 'image/png'));
          const dt = new DataTransfer();
          dt.items.add(new File([blob], 'capture.png', { type: 'image/png' }));
          champ.files = dt.files;
          champ.dispatchEvent(new Event('change', { bubbles: true }));
          if (!await attendre(() => document.querySelector('#modalBody select[data-groupe]')))
            return 'la lecture ne mène pas aux catégories';
          if (document.querySelector('#impColDate')) return 'la fenêtre redemande les colonnes d’une capture';
          if (!envoye || envoye.images.length !== 1 || envoye.images[0].type !== 'image/jpeg'
              || !(envoye.images[0].data.length > 0) || envoye.images[0].data.length > LECTURE_LIMITES.octets)
            return 'la capture ne part pas en JPEG sous son plafond';
          if (envoye.aujourdhui !== todayISO()) return 'le jour envoyé n’est pas celui de l’appareil';
          if (JSON.stringify(envoye.categories) !== JSON.stringify(expenseCategories())) return 'les catégories ne partent pas avec la capture';
          if (expenseCategories().length
              && document.querySelector('#modalBody select[data-groupe]').value !== expenseCategories()[0])
            return 'la catégorie proposée n’est pas choisie d’office';
          const corps = document.querySelector('#modalBody').textContent;
          if (!corps.includes(trad('Lu par l’IA'))) return 'la fenêtre ne dit pas qui a lu';
          if (/claude/i.test(document.querySelector('#modal').textContent)) return 'la fenêtre nomme le modèle';
          if (!corps.includes('CB PAIN')) return 'la ligne lue avec un doute n’est pas montrée';
          document.querySelector('#modalClose').click();
          return true;
        } finally {
          Quotes.healthData = sante0;
          window.fetch = fetch0;
        }
        """,
    ),
    (
        "Importer reste disponible après avoir choisi un mois passé déjà rempli",
        "#/budget", "budget", 390,
        r"""
        const sauve = Store.state, annee0 = budgetYear, sante0 = Quotes.healthData;
        const fetch0 = window.fetch, cles = [cleStockage(), cleSauvegardes()];
        const bruts = cles.map(c => localStorage.getItem(c));
        const aujourdHui = todayISO(), courant = aujourdHui.slice(0, 7) + '-01';
        const d = new Date(Date.UTC(+todayISO().slice(0, 4), +todayISO().slice(5, 7) - 2, 1));
        const mois = d.toISOString().slice(0, 7) + '-01';
        const cat = expenseCategories()[0];
        if (!cat) return 'aucune catégorie de dépenses pour le parcours';
        try {
          const s = structuredClone(sauve);
          s.budget.expenses = [{ month: mois, note: '', v: { [cat]: 37 } }];
          Store.state = s; budgetYear = mois.slice(0, 4); render();
          Quotes.healthData = () => Promise.resolve({ ok: true, lecture: true });
          window.fetch = async (url, o) => String(url).endsWith('/api/lire-captures')
            ? new Response(JSON.stringify({ operations: [
                { date: aujourdHui, libelle: 'CB ESSAI', montant: -12,
                  capture: 1, incertain: false, categorie: cat },
              ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
            : fetch0(url, o);
          if (!cliquerVisible('.liste-mobile [data-action="edit-expense-month"]')) return 'la ligne du mois passé ne s’ouvre pas';
          if (!await attendre(() => document.querySelector('#depImporter'))) return 'le bouton d’import manque dans le mois passé';
          document.querySelector('#depNote').value = 'Note provisoire';
          document.querySelector('#depImporter').click();
          if (!await attendre(() => (document.querySelector('#impFichier')?.accept || '').includes('image/png')))
            return 'l’import ouvert depuis le mois passé ne prend pas les captures';
          if (Store.state.budget.expenses[0].note !== 'Note provisoire') return 'la saisie en cours a été perdue';
          const champ = document.querySelector('#impFichier');
          const toile = document.createElement('canvas');
          toile.width = 40; toile.height = 80;
          toile.getContext('2d').fillRect(0, 0, 40, 80);
          const blob = await new Promise(r => toile.toBlob(r, 'image/png'));
          const fichiers = new DataTransfer();
          fichiers.items.add(new File([blob], 'capture.png', { type: 'image/png' }));
          champ.files = fichiers.files;
          champ.dispatchEvent(new Event('change', { bubbles: true }));
          if (!await attendre(() => document.querySelector('#modalBody .imp-mois')?.textContent.includes(fmtMonth(mois))))
            return 'les opérations lues ne sont pas proposées sur le mois ouvert';
          const choisir = cible => {
            const champ = document.querySelector('#impDestination');
            champ.value = cible.slice(0, 7);
            champ.dispatchEvent(new Event('change', { bubbles: true }));
          };
          if (document.querySelector('#impDestination').value !== mois.slice(0, 7))
            return 'le sélecteur ne propose pas le mois de la fiche';
          choisir(courant);
          const resume = () => document.querySelector('#modalBody .imp-mois')?.textContent || '';
          if (!resume().includes(fmtMonth(courant)) || resume().includes(fmtMonth(mois)))
            return 'l’aperçu ne suit pas le mois choisi';
          choisir(mois);
          const importer = document.querySelector('#impOk');
          if (importer.disabled || !resume().includes(trad('déjà saisi')) || document.querySelector('select[data-mois]'))
            return 'le mois rempli grise encore l’import ou demande un choix supplémentaire';
          if (Store.state.budget.expenses[0].v[cat] !== 37) return 'la lecture a modifié les montants avant validation';
          const avantSauvegardes = localStorage.getItem(cles[1]);
          importer.click();
          if (!document.querySelector('#confirmTitle').textContent.includes(fmtMonth(mois))
              || !document.querySelector('#confirmMsg').textContent.includes(trad('Cet import remplace tous les montants de dépenses du mois.')))
            return 'la validation ne demande pas de confirmer le remplacement du mois choisi';
          if (!document.querySelector('#modal').inert) return 'la destination reste modifiable pendant la confirmation';
          document.querySelector('#confirmNo').click();
          if (!await attendre(() => !importer.disabled && !document.querySelector('#modal').inert))
            return 'annuler bloque la reprise de l’import';
          if (Store.state.budget.expenses[0].v[cat] !== 37 || localStorage.getItem(cles[1]) !== avantSauvegardes
              || document.querySelector('#impDestination')?.value !== mois.slice(0, 7))
            return 'annuler modifie l’aperçu, les dépenses ou les sauvegardes';
          importer.click();
          document.querySelector('#confirmYes').click();
          const depenses = () => Store.state.budget.expenses;
          if (!await attendre(() => depenses().find(r => r.month === mois)?.v[cat] === 12))
            return 'la capture n’est pas écrite sur le mois choisi';
          if (depenses().find(r => r.month === mois)?.note !== 'Note provisoire'
              || expenseRowTotalBrut(depenses().find(r => r.month === courant)))
            return 'l’import modifie la note ou le mois lu à la place du mois choisi';
          return true;
        } finally {
          Quotes.healthData = sante0; window.fetch = fetch0;
          Store.state = sauve; budgetYear = annee0;
          cles.forEach((c, i) => { if (bruts[i] === null) localStorage.removeItem(c); else localStorage.setItem(c, bruts[i]); });
          render();
        }
        """,
    ),
    (
        "Un CSV mono-mois peut mettre à jour un autre mois déjà rempli",
        "#/budget", "budget", 375,
        r"""
        const sauve = Store.state, cles = [cleStockage(), cleSauvegardes()];
        const bruts = cles.map(c => localStorage.getItem(c));
        try {
          Store.state = structuredClone(sauve);
          Store.state.budget.categories = ['Courses', 'Voyages'];
          Store.state.budget.expenses = [{ month: '2024-01-01', note: '', v: { Courses: 30, Voyages: -30 } }];
          const lire = async lignes => {
            importerTableau('depenses', new File([lignes], 'suivi.csv', { type: 'text/csv' }));
            if (!await attendre(() => document.querySelector('#impSuite')?.onclick)) return false;
            document.querySelector('#impSuite').click();
            return document.querySelector('#impOk')?.onclick;
          };
          if (!await lire('Mois;Courses\n2024-02;13,20\n2024-03;4,10')) return 'le CSV multi-mois ne se lit pas';
          if (document.querySelector('#impDestination') || document.querySelectorAll('.imp-mois').length !== 2)
            return 'le CSV multi-mois ne garde pas les dates de ses lignes';
          document.querySelector('#modalClose').click();
          if (!await lire('Mois;Courses\n2024-02;13,20')) return 'le CSV mono-mois ne se lit pas';
          const champ = document.querySelector('#impDestination');
          if (champ?.value !== '2024-02') return 'le mois d’origine du CSV n’est pas proposé';
          champ.value = '2024-01';
          champ.dispatchEvent(new Event('change', { bubbles: true }));
          const importer = document.querySelector('#impOk');
          if (importer.disabled || document.querySelector('#impRemplacer'))
            return 'le CSV demande toujours une autorisation cachée pour un mois rempli';
          importer.click();
          if (!document.querySelector('#confirmTitle').textContent.includes(fmtMonth('2024-01-01'))
              || !document.querySelector('#confirmMsg').textContent.includes(trad('Seules les catégories du fichier sont mises à jour.')))
            return 'le mois rempli, de total nul, ne demande pas de confirmer la mise à jour par catégorie';
          document.querySelector('#confirmYes').click();
          const montant = m => Store.state.budget.expenses.find(r => r.month === m)?.v.Courses;
          if (!await attendre(() => montant('2024-01-01') === 13.2) || montant('2024-02-01'))
            return 'le CSV est écrit sur le mauvais mois';
          if (Store.state.budget.expenses.find(r => r.month === '2024-01-01')?.v.Voyages !== -30)
            return 'le CSV efface une catégorie absente du fichier';
          return true;
        } finally {
          Store.state = sauve;
          cles.forEach((c, i) => { if (bruts[i] === null) localStorage.removeItem(c); else localStorage.setItem(c, bruts[i]); });
          render();
        }
        """,
    ),
    (
        "Tout effacer vide les dépenses du mois confirmé",
        "#/budget", "budget", 375,
        r"""
        const sauve = Store.state, annee0 = budgetYear, cle = cleStockage(), brut = localStorage.getItem(cle);
        try {
          Store.state = structuredClone(sauve);
          const b = Store.state.budget;
          b.categories = ['Courses', 'Voyages'];
          const ligne = { month: '2024-11-01', note: 'Note gardée', v: { Courses: 27, Voyages: 16 },
            avantRegroupement: { v: { Courses: 27, Voyages: 16 }, total: 43 } };
          const autre = { month: '2024-12-01', note: '', v: { Courses: 81 } };
          b.expenses = [ligne, autre];
          const voisin = JSON.stringify(autre), charges = JSON.stringify(b.fixedCharges);
          budgetYear = '2024'; render();
          if (!cliquerVisible('.liste-mobile [data-action="edit-expense-month"][data-i="0"]'))
            return 'le mois à effacer ne s’ouvre pas';
          const bouton = document.querySelector('#depToutEffacer');
          if (!bouton || bouton.disabled) return 'le bouton Tout effacer manque';
          document.querySelector('#depNote').value = 'Note en cours';
          bouton.click();
          if (!document.querySelector('#confirmTitle').textContent.includes(fmtMonth(ligne.month)))
            return 'la confirmation ne nomme pas le mois';
          document.querySelector('#confirmNo').click();
          await attendre(() => document.activeElement === bouton);
          if (expenseRowTotalBrut(ligne) !== 43) return 'annuler a effacé les dépenses';
          bouton.click();
          document.querySelector('#confirmYes').click();
          if (!await attendre(() => bouton.disabled)) return 'le formulaire ne se vide pas';
          const stocke = JSON.parse(localStorage.getItem(cle)).budget;
          const vide = stocke.expenses.find(r => r.month === ligne.month);
          if (Object.keys(vide.v).length || vide.avantRegroupement || expenseRowTotalBrut(ligne))
            return 'des dépenses restent dans le mois vidé';
          if (vide.note !== 'Note gardée' || document.querySelector('#depNote').value !== 'Note en cours')
            return 'la note enregistrée ou sa modification en cours a changé';
          if (JSON.stringify(stocke.expenses.find(r => r.month === autre.month)) !== voisin
              || JSON.stringify(stocke.fixedCharges) !== charges) return 'une donnée hors du mois a changé';
          return true;
        } finally {
          Store.state = sauve; budgetYear = annee0;
          if (brut === null) localStorage.removeItem(cle); else localStorage.setItem(cle, brut);
          render();
        }
        """,
    ),
    (
        "La carte Par catégorie bascule entre l'année et la moyenne par mois",
        "#/budget", "budget", 390,
        r"""
        /* Un etat et une date poses ici, pour que le geste prouve une bascule
           reelle sur toute instance et en tout mois : juin et juillet clos aux
           parts egales, aout en cours, qui ne pese que dans le total. L'etat,
           la date, l'annee et la lecture d'avant reviennent, sans rien
           enregistrer. */
        const sauve = Store.state, annee0 = budgetYear, lecture0 = depCatsParMois, jour0 = window.todayISO;
        try {
          window.todayISO = () => '2026-08-05';
          const s = structuredClone(sauve);
          s.budget.categories = ['Courses', 'Voyages'];
          s.budget.expenses = [
            { month: '2026-06-01', v: { Courses: 100, Voyages: 300 }, note: '' },
            { month: '2026-07-01', v: { Courses: 300, Voyages: 100 }, note: '' },
            { month: '2026-08-01', v: { Courses: 1000 }, note: '' },
          ];
          Store.state = s; budgetYear = '2026'; depCatsParMois = false; render();
          const lu = () => document.querySelector('#bCats')?.textContent || '';
          if (!await attendre(() => lu().includes(fmtEUR0Texte(1400)) && lu().includes(fmtPct(1400 / 1800 * 100, 1))))
            return 'la lecture Année ne montre pas le total et sa part';
          if (!cliquerVisible('[data-action="dep-cats-lecture"][data-lecture="mois"]')) return 'aucun bouton Par mois visible';
          if (!await attendre(() => lu().includes(fmtEUR0Texte(200)) && lu().includes(fmtPct(50, 1)) && !lu().includes(fmtEUR0Texte(1400))))
            return 'le graphique ne passe pas à la moyenne des mois clos et à sa part';
          const b = document.querySelector('#view [data-action="dep-cats-lecture"][data-lecture="mois"]');
          if (b.getAttribute('aria-pressed') !== 'true') return 'le bouton Par mois ne se dit pas pressé';
          if (!cliquerVisible('[data-action="dep-cats-lecture"][data-lecture="annee"]')) return 'le retour à l’année manque';
          if (!await attendre(() => lu().includes(fmtEUR0Texte(1400)))) return 'le total de l’année ne revient pas';
          return true;
        } finally {
          window.todayISO = jour0;
          Store.state = sauve; budgetYear = annee0; depCatsParMois = lecture0; render();
        }
        """,
    ),
    (
        "Les barres mensuelles des dépenses se lisent au doigt",
        "#/budget", "budget", 390,
        [
            r"""
            /* Un etat et une date poses ici : huit mois de 2026, mars le plus
               haut, aout en cours. Le dernier morceau remet tout en place. */
            window.__retour = { s: Store.state, an: budgetYear, jour: window.todayISO };
            window.todayISO = () => '2026-08-05';
            const s = structuredClone(Store.state);
            s.budget.categories = ['Courses'];
            s.budget.monthlyTarget = 1000;
            s.budget.expenses = [600, 800, 1400, 700, 900, 650, 750, 300]
              .map((v, k) => ({ month: `2026-0${k + 1}-01`, v: { Courses: v }, note: '' }));
            Store.state = s; budgetYear = '2026'; render();
            if (!await attendre(() => document.querySelectorAll('#bChart .vb').length === 8))
              return 'les huit barres mensuelles ne se dessinent pas';
            document.querySelector('#bChart').scrollIntoView({ block: 'center' });
            await pause(250);
            /* Le point de chaque colonne, bas dans la colonne : la ou se pose un
               doigt qui veut lire sans cacher la tete du graphique. */
            window.__colonne = (i, dy = 30) => {
              const r = document.querySelectorAll('#bChart .vb-colonne')[i].getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.bottom - dy };
            };
            window.__bulle = () => document.querySelector('#bChart .chart-tip');
            window.__lu = () => { const b = window.__bulle(); return b && !b.hidden ? b.querySelector('.tt-head').textContent : ''; };
            window.__actif = () => [...document.querySelectorAll('#bChart .vb')].findIndex(n => n.classList.contains('actif'));
            /* Le doigt se pose HAUT, sur la barre de mars, la plus grande : la
               ou une bulle posee en tete du graphique passerait dessous. */
            const haut = document.querySelectorAll('#bChart .vb-colonne')[2].getBoundingClientRect();
            window.__doigt = { x: haut.left + haut.width / 2, y: haut.top + 20 };
            return true;
            """,
            "DOIGT:poser",
            r"""
            await pause(350);
            if (window.__lu() !== fmtMonth('2026-03-01')) return `appui maintenu sur mars : la bulle dit « ${window.__lu()} »`;
            if (window.__actif() !== 2) return 'la colonne lue n’est pas marquée';
            const b = window.__bulle().getBoundingClientRect(), d = window.__doigt;
            if (d.x >= b.left - 8 && d.x <= b.right + 8 && d.y >= b.top && d.y <= b.bottom + 8)
              return 'la bulle passe sous le doigt';
            window.__doigt = { x: window.__colonne(3).x, y: d.y };
            return true;
            """,
            "DOIGT:glisser",
            r"""
            await pause(120);
            if (window.__lu() !== fmtMonth('2026-04-01')) return `le glissement ne suit pas le doigt : « ${window.__lu()} »`;
            if (window.__actif() !== 3) return 'la colonne marquée ne suit pas le doigt';
            /* Avril est au milieu du graphique : aucun cote du doigt n'y tient la
               bulle, qui doit alors passer au-dessus de lui. */
            const b = window.__bulle().getBoundingClientRect(), d = window.__doigt;
            if (d.x >= b.left - 8 && d.x <= b.right + 8 && d.y >= b.top && d.y <= b.bottom + 8)
              return 'après le glissement, la bulle passe sous le doigt';
            return true;
            """,
            "DOIGT:lever",
            r"""
            await pause(80);
            if (window.__lu()) return 'lever le doigt ne ferme pas la bulle';
            if (window.__actif() !== -1) return 'une colonne reste marquée après la levée';
            window.__doigt = window.__colonne(0);
            return true;
            """,
            "DOIGT:poser",
            "DOIGT:lever",
            r"""
            await pause(120);
            if (window.__lu() !== fmtMonth('2026-01-01')) return `un tap court ne montre pas janvier : « ${window.__lu()} »`;
            await pause(800);
            window.__doigt = window.__colonne(1);
            return true;
            """,
            "DOIGT:poser",
            "DOIGT:lever",
            r"""
            /* Le premier tap a pose sa fermeture il y a environ 1 s : elle est
               annulee par le second, dont la bulle doit tenir. */
            await pause(700);
            if (window.__lu() !== fmtMonth('2026-02-01')) return `le second tap est fermé par le minuteur du premier : « ${window.__lu()} »`;
            await pause(1100);
            if (window.__lu()) return 'la bulle d’un tap ne se referme pas';
            const p = window.__colonne(2);
            window.__doigts = { a: p, b: { x: p.x, y: p.y - 90 } };
            return true;
            """,
            "DOIGT:poser:a",
            "DOIGT:glisser:b",
            r"""
            await pause(300);
            if (window.__lu()) return 'un glissement vertical dès la pose ouvre la bulle';
            return true;
            """,
            "DOIGT:lever",
            r"""
            document.querySelector('#bChart').scrollIntoView({ block: 'center' });
            await pause(250);
            const p = window.__colonne(2);
            window.__doigts = { a: p, b: { x: p.x, y: p.y - 90 } };
            window.__defile = scrollY;
            return true;
            """,
            "DOIGT:poser:a",
            r"""
            await pause(350);
            if (!window.__lu()) return 'appui maintenu : la bulle ne s’ouvre pas';
            return true;
            """,
            "DOIGT:glisser:b",
            r"""
            await pause(300);
            if (scrollY === window.__defile) return 'le glissement vertical après l’ouverture ne fait pas défiler la page';
            if (window.__lu()) return 'un défilement après l’ouverture laisse la bulle ouverte';
            if (window.__actif() !== -1) return 'un défilement après l’ouverture laisse une colonne marquée';
            return true;
            """,
            "DOIGT:lever",
            r"""
            /* Le graphique remonte juste sous les barres collantes : une bulle
               posee au-dessus du doigt passerait derriere elles. */
            const fixes = [...document.querySelectorAll('body *')].filter(e => {
              const s = getComputedStyle(e), r = e.getBoundingClientRect();
              return (s.position === 'fixed' || s.position === 'sticky') && r.top <= 1 && r.height > 0 && r.height < 200;
            });
            const bas = Math.max(0, ...fixes.map(e => e.getBoundingClientRect().bottom));
            const chart = document.querySelector('#bChart').getBoundingClientRect();
            window.scrollBy(0, chart.top - bas - 2);
            await pause(250);
            const col = document.querySelectorAll('#bChart .vb-colonne')[3].getBoundingClientRect();
            window.__doigt = { x: col.left + col.width / 2, y: col.top + 20 };
            window.__fixes = fixes;
            return true;
            """,
            "DOIGT:poser",
            r"""
            await pause(350);
            if (window.__lu() !== fmtMonth('2026-04-01')) return `sous l’en-tête, l’appui sur avril n’ouvre pas sa bulle : « ${window.__lu()} »`;
            const b = window.__bulle().getBoundingClientRect(), d = window.__doigt;
            if (d.x >= b.left - 8 && d.x <= b.right + 8 && d.y >= b.top && d.y <= b.bottom + 8)
              return 'sous l’en-tête, la bulle passe sous le doigt';
            const cachee = window.__fixes.some(e => { const r = e.getBoundingClientRect(); return r.bottom > b.top + 1 && r.top < b.bottom; });
            if (cachee) return 'sous l’en-tête, la bulle passe derrière une barre collante';
            return true;
            """,
            "DOIGT:lever",
            r"""
            const r = window.__retour;
            window.todayISO = r.jour;
            Store.state = r.s; budgetYear = r.an; render();
            return true;
            """,
        ],
    ),
    (
        "Les catégories se rangent au téléphone, depuis le haut de l'onglet",
        "#/budget", "budget", 375,
        [r"""
        /* La porte du haut, sa feuille, et chaque geste par le bouton que la
           feuille montre : descendre, renommer par une vraie frappe puis
           toucher "Retirer" du doigt, ajouter (et renoncer par le fond),
           reprendre, Termine. L'etat et la chaine brute reviennent a l'identique
           a la fin, meme apres un echec. */
        if (!aDesDepensesSaisies() || sansDistinction()) return 'SAUTE';
        const cle = cleStockage(), brut = localStorage.getItem(cle), sauve = structuredClone(Store.state);
        window.__catsFin = async () => {
          if (categoriesOuvertes()) fermerFeuille();
          Store.state = sauve; render();
          await pause(120);
          if (brut == null) localStorage.removeItem(cle); else localStorage.setItem(cle, brut);
          return localStorage.getItem(cle) === brut;
        };
        const lanc = document.querySelector('#lancement'); if (lanc) lanc.style.display = 'none';
        const corps = document.querySelector('#modalBody');
        const ligne = c => [...corps.querySelectorAll('.cat-ligne')].find(l => l.dataset.cat === c);
        const auDoigt = el => { const q = el.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return e === el || el.contains(e); };
        const echec = async m => { await window.__catsFin(); return m; };
        const porte = document.querySelector('#view .hero-actes [data-action="gerer-categories"]');
        if (!porte) return echec('aucune porte des catégories en haut de l’onglet');
        porte.scrollIntoView({ block: 'center' }); await pause(60);
        if (!auDoigt(porte)) return echec('la couverture de la carte prend le toucher de la porte');
        porte.click();
        if (!await attendre(() => categoriesOuvertes())) return echec('la feuille ne s’ouvre pas');
        await pause(300);
        if (document.activeElement !== document.querySelector('#modalTitle')) return echec('le focus n’entre pas dans la feuille');
        const cadre = corps.getBoundingClientRect();
        for (const b of corps.querySelectorAll('.cat-commandes .btn')) {
          const q = b.getBoundingClientRect();
          if (q.left < cadre.left - 1 || q.right > cadre.right + 1) return echec(`une commande sort de la feuille : ${b.dataset.action}`);
        }
        const premiere = expenseCategories()[0];
        const bas = ligne(premiere).querySelector('[data-action="descendre-category"]');
        if (!auDoigt(bas)) return echec('la flèche de la première catégorie ne reçoit pas le toucher');
        bas.click();
        if (!await attendre(() => expenseCategories()[1] === premiere)) return echec('descendre ne déplace pas la première catégorie');
        const stocke = JSON.parse(localStorage.getItem(cle) || 'null');
        if (!stocke || stocke.budget.categories[1] !== premiere) return echec('le nouvel ordre n’est pas enregistré');
        if ([...corps.querySelectorAll('.cat-ligne')][1]?.dataset.cat !== premiere) return echec('la feuille ne montre pas le nouvel ordre');
        const f = document.activeElement;
        if (f?.dataset.cat !== premiere || f?.dataset.action !== 'descendre-category') return echec('le focus ne reste pas sur la catégorie déplacée');
        /* Le champ prend le focus, le curseur en fin de nom ; la frappe suit. Le
           doigt visera ensuite "Retirer" de la meme rangee. */
        const champ = ligne(premiere).querySelector('input');
        /* L'application selectionne le contenu d'un champ juste apres le focus :
           le curseur se pose en fin de nom une fois cette selection faite. */
        champ.focus(); await pause(120);
        champ.setSelectionRange(champ.value.length, champ.value.length);
        const retirer = ligne(premiere).querySelector('[data-action="retirer-category"]');
        const q = retirer.getBoundingClientRect();
        window.__doigt = { x: q.left + q.width / 2, y: q.top + q.height / 2 };
        window.__catsPremiere = premiere;
        return true;
        """,
        "TOUCHE:x",
        "DOIGT:poser",
        "DOIGT:lever",
        r"""
        const corps = document.querySelector('#modalBody');
        const ligne = c => [...corps.querySelectorAll('.cat-ligne')].find(l => l.dataset.cat === c);
        const nouveau = window.__catsPremiere + 'x';
        let verdict = true;
        try {
          if (!await attendre(() => expenseCategories().includes(nouveau))) return 'la frappe dans le nom ne renomme pas la catégorie';
          if (!await attendre(() => categorieRetiree(nouveau))) return 'l’appui sur « Retirer » après le renommage est perdu';
          if (!categoriesOuvertes()) return 'la feuille se ferme au renommage';
          if (!ligne(nouveau)?.classList.contains('cat-retiree')) return 'la rangée renommée ne se dit pas retirée';
          ligne(nouveau).querySelector('[data-action="reprendre-category"]').click();
          if (!await attendre(() => !categorieRetiree(nouveau))) return 'reprendre ne la rend pas à la saisie';
          /* Renoncer a l'ajout par le fond rend la feuille, focus sur l'ajout. */
          document.querySelector('#modalFoot [data-action="add-category"]').click();
          if (!await attendre(() => document.querySelector('#txtOk'))) return 'la fenêtre du nom ne s’ouvre pas';
          document.querySelector('#modal').dispatchEvent(new MouseEvent('click', { bubbles: true }));
          if (!await attendre(() => categoriesOuvertes())) return 'renoncer par le fond ne rend pas la feuille';
          if (document.activeElement?.dataset.action !== 'add-category') return 'après le renoncement, le focus n’est pas sur l’ajout';
          document.querySelector('#modalFoot [data-action="add-category"]').click();
          if (!await attendre(() => document.querySelector('#txtOk'))) return 'la fenêtre du nom ne se rouvre pas';
          const saisie = document.querySelector('#modalBody input');
          saisie.value = 'Parcours';
          saisie.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#txtOk').click();
          if (!await attendre(() => categoriesOuvertes() && !!ligne('Parcours'))) return 'la feuille ne revient pas avec la catégorie ajoutée';
          if (document.activeElement?.dataset.cat !== 'Parcours') return 'le focus ne va pas au nom de la catégorie ajoutée';
          const lignes = [...corps.querySelectorAll('.cat-ligne')];
          const derniere = lignes[lignes.length - 1];
          derniere.scrollIntoView({ block: 'nearest' }); await pause(80);
          if (derniere.getBoundingClientRect().bottom > document.querySelector('#modalFoot').getBoundingClientRect().top + 1)
            return 'la dernière catégorie reste sous le pied de la feuille';
          document.querySelector('#modalFoot [data-action="fermer-categories"]').click();
          if (!await attendre(() => !categoriesOuvertes())) return '« Terminé » ne ferme pas la feuille';
          const porteHaut = () => document.querySelector('#view .hero-actes [data-action="gerer-categories"]');
          if (document.activeElement !== porteHaut()) return 'la fermeture ne rend pas le focus à la porte';
          /* Fermer par le fond passe par la sortie de la feuille : son etat
             s'efface et le focus revient a la porte. */
          porteHaut().blur(); porteHaut().click();
          if (!await attendre(() => categoriesOuvertes())) return 'la porte ne rouvre pas la feuille';
          document.querySelector('#modal').dispatchEvent(new MouseEvent('click', { bubbles: true }));
          if (!await attendre(() => !categoriesOuvertes())) return 'le fond ne ferme pas la feuille';
          if (feuilleCourante !== null || document.querySelector('#modalClose').onclick !== null)
            return 'fermée par le fond, la feuille laisse son état';
          if (document.activeElement !== porteHaut()) verdict = 'fermée par le fond, la feuille ne rend pas le focus à la porte';
        } finally {
          if (!await window.__catsFin()) verdict = 'la chaîne brute n’est pas revenue à l’identique';
        }
        return verdict;
        """],
    ),
    (
        "Le relevé du mois reprend les montants actuels et s'enregistre",
        "#/history", "overview", 390,
        r"""
        /* Un patrimoine vierge (la graine videe d'une instance a comptes) n'a
           rien a relever : le geste se joue la ou des comptes existent. */
        if (!Store.state.comptes.some(c => c.statut !== 'archive' && !typeCompte(c.type).interne)) return 'SAUTE';
        const cle = currentMonthKey();
        const i = Store.state.monthly.findIndex(x => x.date === cle);
        if (i >= 0) {
          Store.state.monthly[i] = { ...Store.state.monthly[i], v: {}, dettes: 0 };
          Store.save(); render();
          if (!rowIsEmpty(Store.state.monthly[i])) return 'la ligne du mois ne se vide pas avant le geste';
          await pause(120);
        }
        if (!cliquerVisible('[data-action="ajouter-releve"]')) return 'aucun bouton visible n’ouvre le relevé';
        if (!await attendre(() => document.querySelector('#relOk') || confirmeOuverte())) return 'ni le relevé ni son étape ne s’ouvrent';
        if (!document.querySelector('#relOk')) {
          document.querySelector('#confirmYes').click();
          if (!await attendre(() => document.querySelector('#relOk'))) return 'la fenêtre du relevé ne s’ouvre pas';
        }
        const photo = document.querySelector('#relPhoto');
        if (!photo) return 'le bouton Préremplir manque';
        photo.click();
        await pause(80);
        document.querySelector('#relOk').click();
        const plein = () => { const r = Store.state.monthly.find(x => x.date === cle); return r && !rowIsEmpty(r); };
        if (!await attendre(plein)) return 'le relevé du mois reste vide';
        const stocke = JSON.parse(localStorage.getItem(cleStockage()) || 'null');
        const r = stocke && stocke.monthly.find(x => x.date === cle);
        if (!r || rowIsEmpty(r)) return 'le relevé n’est pas enregistré';
        const fermer = document.querySelector('#relFermer');
        if (fermer) fermer.click();
        return true;
        """,
    ),
    (
        "La variation de l'année s'ouvre compte par compte, sur le même montant",
        "#/history", "overview", 390,
        r"""
        /* Le geste demande deux releves et un compte. Une instance vierge n'en a
           pas ; ailleurs, deux releves connus remplacent ceux du profil. */
        const c = Store.state.comptes.filter(x => x.statut !== 'archive' && !typeCompte(x.type).interne);
        if (c.length < 2) return 'SAUTE';
        const an = Number(todayISO().slice(0, 4)) - 1;
        Store.state.monthly = [
          { date: `${an - 1}-12-01`, comment: '', dettes: 0, v: { [c[0].id]: 1000, [c[1].id]: 500 } },
          { date: `${an}-12-01`, comment: '', dettes: 0, v: { [c[0].id]: 1300, [c[1].id]: 0 } },
        ];
        historyYear = String(an);
        Store.save(); render();
        await pause(120);
        const bouton = [...document.querySelectorAll('#view .tete-variation')].find(visible);
        if (!bouton) return 'la variation de l’année ne s’affiche pas';
        const montant = bouton.querySelector('b').textContent;
        if (montant !== fmtSigned(-200)) return 'la tête n’annonce pas l’écart entre les deux relevés';
        const b = bouton.getBoundingClientRect();
        const haut = document.elementFromPoint(b.left + b.width / 2, b.top - 2);
        if (!bouton.contains(haut)) return 'le doigt posé juste au-dessus du chiffre ne l’atteint pas';
        if (!cliquerVisible('.tete-variation')) return 'le chiffre ne se touche pas';
        const corps = document.querySelector('#modalBody');
        if (!await attendre(() => !document.querySelector('#modal').hidden && corps.querySelector('dl.kv'))) return 'la fenêtre ne s’ouvre pas';
        if (corps.querySelector('.modal-total b').textContent !== montant) return 'la fenêtre n’annonce pas le montant qu’on a touché';
        const ecarts = [...corps.querySelectorAll('dl.kv dd')].map(x => x.textContent);
        if (ecarts.join(' ') !== `${fmtSigned(-500)} ${fmtSigned(300)}`) return 'les écarts par compte ne sont pas ceux des deux relevés';
        if (!corps.querySelector('dl.kv dt').textContent.includes(ACC[c[1].id].label)) return 'le compte qui a le plus bougé n’ouvre pas la liste';
        if (corps.scrollWidth > corps.clientWidth) return 'la fenêtre déborde en largeur';
        return true;
        """,
    ),
    (
        "Les rappels du mois forment une carte, et chaque rangée garde ses gestes",
        "#/overview", "overview", 390,
        [r"""
        /* Sans aucun compte, ni releve ni depenses a rappeler : le geste se
           joue sur un patrimoine deja saisi. */
        if (!Store.state.comptes.some(c => c.statut !== 'archive' && !typeCompte(c.type).interne)) return 'SAUTE';
        const cle = currentMonthKey();
        Store.state.meta.rappelsMasques = {};
        Store.state.meta.jourRappel = 1;
        const i = Store.state.monthly.findIndex(x => x.date === cle);
        if (i >= 0) Store.state.monthly[i] = { ...Store.state.monthly[i], v: {}, dettes: 0 };
        const clos = moisPrecedentKey();
        const j = Store.state.budget.expenses.findIndex(x => x.month === clos);
        if (j >= 0) Store.state.budget.expenses[j] = { ...Store.state.budget.expenses[j], v: {} };
        Store.save(); render();
        await pause(150);
        if (!currentMonthPending().missing || !depensesEnAttente().missing) return 'les deux rappels ne s’allument pas';
        const carte = document.querySelector('#view .rappels');
        if (!carte) return 'aucune carte ne porte les rappels';
        const duo = carte.closest('.apercu-duo');
        if (duo && !carte.previousElementSibling?.matches('.repart-synthese'))
          return 'la répartition doit précéder les rappels';
        const rangees = [...carte.querySelectorAll(':scope > .rappel')];
        if (rangees.length !== 2) return `${rangees.length} rangée(s) au lieu de deux`;
        for (const r of rangees) {
          if (!r.querySelector('.card-couvre') || !r.querySelector('[data-action="reporter-rappel"]')
              || !r.querySelector('[data-action="taire-rappel"]')) return 'une rangée a perdu un geste';
          if ([...r.querySelectorAll('button')].some(b => b.tabIndex < 0)) return 'un geste ne se joint pas au clavier';
        }
        carte.scrollIntoView({ block: 'center' });
        await pause(80);
        const b = rangees[1].getBoundingClientRect();
        if (document.elementFromPoint(b.left + 24, b.top + 2) !== rangees[1].querySelector('.card-couvre')) return 'juste sous le filet, le toucher n’atteint pas la couverture de la seconde rangée';
        if (document.elementFromPoint(b.left + 24, b.top - 2) !== rangees[0].querySelector('.card-couvre')) return 'juste au-dessus, il n’atteint pas celle de la première';
        const plusTard = rangees[0].querySelector('[data-action="reporter-rappel"]');
        plusTard.focus();
        if (document.activeElement !== plusTard) return '« Plus tard » ne prend pas le focus';
        return true;
        """,
        "TOUCHE:Enter",
        r"""
        if (!await attendre(() => document.querySelectorAll('#view .rappels > .rappel').length === 1)) return 'Entrée sur « Plus tard » ne retire pas sa rangée';
        document.querySelector('#view .rappels [data-action="taire-rappel"]').click();
        if (!await attendre(() => !document.querySelector('#view .rappels'))) return 'après la dernière croix, une carte vide reste';
        return true;
        """],
    ),
    (
        "Le flou d'iOS en haut de l'écran ne touche ni la barre ni les sous-onglets, et rien ne défile derrière l'heure",
        "#/overview", "overview", 390,
        r"""
        /* Une encoche de 59 px et les 20 px du flou : `env()` ne se simule pas, la
           variable se force. Le flou ne se voit plus a 87 px du haut. */
        const racine = document.documentElement, haut = sel => document.querySelector(sel).getBoundingClientRect();
        const sansFlou = document.createElement('style');
        sansFlou.textContent = '*, *::before { transition: none !important; } #view { min-height: 2000px; }';
        const nu = haut('.entete-actions .btn-rond').top, onglets = haut('.sous-onglets').top;
        const bandeau = document.querySelector('.bandeau-demo'), bandeauCache = bandeau?.hidden;
        if (Math.abs(nu - 8) > 2) return `dans un navigateur, les boutons commencent à ${nu} px`;
        try {
          document.head.append(sansFlou);
          racine.style.setProperty('--zone-heure', '79px');
          await pause(80);
          for (const b of document.querySelectorAll('.entete-actions .btn-rond')) {
            const t = b.getBoundingClientRect().top;
            if (t < 87) return `un bouton commence à ${t} px, sous le flou`;
          }
          if (haut('.brand-vue').top < 87) return 'le titre de la page reste sous le flou';
          const ecart = haut('.sous-onglets').top - onglets;
          if (Math.abs(ecart - 79) > 1) return `les sous-onglets descendent de ${ecart} px au lieu de 79`;
          /* Le bandeau de la demonstration se pose juste sous la barre, la ou il existe. */
          if (bandeau) {
            bandeau.hidden = false;
            const b = bandeau.getBoundingClientRect();
            if (!bandeau.contains(document.elementFromPoint(innerWidth / 2, b.top + 2))) return 'barre en place, le bandeau de démonstration est recouvert';
            bandeau.hidden = true;
          }
          const dessous = document.elementFromPoint(innerWidth / 2, haut('.sidebar').bottom + 2);
          if (!dessous || !dessous.closest('.main')) return 'barre en place, le fond de l’heure recouvre le haut de la page';
          scrollTo(0, 400);
          if (!await attendre(() => document.body.classList.contains('haut-cache'))) return 'la barre ne se retire pas au défilement';
          await pause(80);
          if (haut('.sidebar').bottom > 0.5) return `la barre retirée dépasse encore de ${haut('.sidebar').bottom} px`;
          const colles = haut('.sous-onglets .segmented button').top;
          if (colles < 79 || colles > 99) return `barre partie, les sous-onglets se collent à ${colles} px, pas juste sous le flou`;
          /* Le doigt touche aussi un fond transparent : la couleur se compare a celle de la barre. */
          const fond = getComputedStyle(document.body, '::before').backgroundColor;
          if (fond !== getComputedStyle(document.querySelector('.sidebar')).backgroundColor || !/^rgb\(/.test(fond))
            return `le fond sous l’heure n’a pas la couleur opaque de la barre : ${fond}`;
          const traverse = () => [4, 40, 75].find(y => [1, innerWidth / 2, innerWidth - 2]
            .some(x => document.elementFromPoint(x, y) !== document.body));
          if (traverse()) return `Aperçu : à ${traverse()} px du haut, le contenu défile derrière l’heure`;
          /* Le reglage de l'accueil n'a pas de sous-onglets, et sa barre se retire aussi.
             Une instance encore vide n'a rien a regler : le controle s'arrete avant. */
          const regler = document.querySelector('[data-action="apercu-editer"]');
          if (!regler) return pasAFaire('comptes') || 'le bouton du réglage de l’accueil manque';
          regler.click();
          if (!await attendre(() => document.querySelector('#view .apercu-edition') && !document.querySelector('.sous-onglets')))
            return 'le réglage de l’accueil ne s’ouvre pas';
          scrollTo(0, 0); await pause(80); scrollTo(0, 400);
          if (!await attendre(() => document.body.classList.contains('haut-cache'))) return 'réglage de l’accueil : la barre ne se retire pas';
          await pause(80);
          if (traverse()) return `réglage de l’accueil : à ${traverse()} px du haut, le contenu défile derrière l’heure`;
          return true;
        } finally {
          racine.style.removeProperty('--zone-heure'); sansFlou.remove();
          if (bandeau) bandeau.hidden = bandeauCache;
          document.querySelector('[data-action="apercu-terminer"]')?.click(); scrollTo(0, 0);
        }
        """,
    ),
    (
        "Une VL sans date se pose depuis la fiche, curseur sur la date",
        "#/accounts", "accounts", 375,
        r"""
        /* Un fonds a une ligne, sans date de VL, pose le temps du geste : l'etat
           revient tel quel a la fin, stockage compris. */
        const avant = JSON.stringify(Store.state.comptes);
        const id = 'c_parcours_fonds';
        try {
          Store.state.comptes.push({ id, etabId: (ETABS()[0] || {}).id || null, type: 'fondsNonCote', statut: 'ouvert',
            ouvertLe: '2024-01-01', numero: '', notes: '', libelle: 'Fonds parcours', court: 'Fonds parcours', alloc: '',
            cash: [], lignes: [{ id: 'l_parcours', classe: 'nonCote', libelle: 'Fonds parcours', valeur: 1000, parts: 10,
                                quantite: 1, dateAcquisition: '2024-01-01', estimeLe: '' }] });
          refreshAccounts();
          location.hash = '#/compte/' + id;
          if (!await attendre(() => document.querySelector('#view .maj-valeur'))) return 'la fiche ne propose pas de dater la valeur';
          const b = document.querySelector('#view .maj-valeur');
          if (b.textContent.trim() !== trad('Dater la valeur')) return `le bouton dit « ${b.textContent.trim()} »`;
          if (!document.querySelector('#view .date-valeur')?.textContent.includes(trad('valeur non datée')))
            return 'la date manquante ne se dit pas « valeur non datée »';
          const r = b.getBoundingClientRect();
          if (r.right > innerWidth + 0.5) return 'le bouton déborde à 375 px';
          if (document.documentElement.scrollWidth > innerWidth + 0.5) return 'la fiche déborde à 375 px';
          const halo = parseFloat(getComputedStyle(b, '::after').height);
          if (!(halo >= 44)) return `la zone tactile fait ${halo} px, pas 44`;
          b.click();
          if (!await attendre(() => document.querySelector('#modalBody #f_estimeLe'))) return 'la fenêtre du placement ne s’ouvre pas sur sa date';
          const champ = document.querySelector('#modalBody #f_estimeLe');
          if (!POINTEUR_TACTILE && document.activeElement !== champ) return 'le curseur n’est pas sur la date';
          /* La fenetre s'ouvre par une transition : la mesure attend qu'elle
             soit posee. */
          const sousLesYeux = () => { const x = champ.getBoundingClientRect(); return x.top >= 0 && x.bottom <= innerHeight; };
          if (!await attendre(sousLesYeux, 2000)) {
            const x = champ.getBoundingClientRect();
            return `la date n’est pas sous les yeux (${Math.round(x.top)} à ${Math.round(x.bottom)}, fenêtre de ${innerHeight})`;
          }
          document.querySelector('#frmCancel').click();
          /* La fenetre se cache, son contenu reste jusqu'a la suivante. */
          if (!await attendre(() => document.querySelector('#modal').hidden)) return 'la fenêtre ne se referme pas';
          return true;
        } finally {
          Store.state.comptes = JSON.parse(avant); refreshAccounts(); Store.save();
          location.hash = '#/accounts';
        }
        """,
    ),
    (
        "Une caution se crée sans prix d'achat ni date de valeur",
        "#/accounts", "accounts", 390,
        r"""
        /* Le geste part de la liste des actifs d'un patrimoine deja saisi ; une
           instance a la graine videe n'en a pas, il s'y saute. */
        if (!Store.state.comptes.some(c => c.statut !== 'archive' && !typeCompte(c.type).interne)) return 'SAUTE';
        const avant = JSON.stringify(Store.state.comptes);
        const brut = nowByGroup().creances || 0;
        try {
          if (!cliquerVisible('[data-action="ajouter-compte"]:not([data-type])')) return 'aucun bouton visible n’ajoute un actif';
          if (!await attendre(() => document.querySelector('#modalBody #f_type'))) return 'le choix du type ne s’ouvre pas';
          const type = document.querySelector('#modalBody #f_type');
          if (![...type.options].some(o => o.value === 'depotGarantie')) return 'le dépôt de garantie manque à la liste des types';
          type.value = 'depotGarantie';
          type.dispatchEvent(new Event('change', { bubbles: true }));
          document.querySelector('#frmOk').click();
          if (!await attendre(() => document.querySelector('#modalBody #f_valeur'))) return 'la fenêtre de la créance ne s’ouvre pas';
          if (document.querySelector('#modalBody #f_prixDeRevient')) return 'une créance demande un prix d’achat';
          if (document.querySelector('#modalBody #f_estimeLe')) return 'une créance demande une date de valeur';
          const poser = (cle, v) => { const e = document.querySelector('#modalBody #f_' + cle); e.value = v;
            e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
          poser('libelle', 'Caution parcours');
          poser('valeur', '900');
          document.querySelector('#frmOk').click();
          const cree = () => Store.state.comptes.find(c => c.type === 'depotGarantie' && c.libelle === 'Caution parcours');
          if (!await attendre(cree)) return 'la caution n’est pas créée';
          const l = cree().lignes[0];
          if (l.classe !== 'creance' || num(l.valeur) !== 900) return 'la ligne ne porte pas la créance de 900';
          if (l.prixDeRevient != null) return 'un prix de revient s’est glissé dans la créance';
          if (Math.abs((nowByGroup().creances || 0) - brut - 900) > 0.005) return 'la poche des créances ne la compte pas';
          return true;
        } finally {
          Store.state.comptes = JSON.parse(avant); refreshAccounts(); Store.save();
          location.hash = '#/accounts';
        }
        """,
    ),
    (
        "Sans graine fictive, la démonstration ne s'ouvre pas et ne touche à rien",
        "#/data", "data", 1280,
        r"""
        if (exempleDisponible()) return 'SAUTE';
        const photo = () => {
          const o = [];
          for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o.push([k, localStorage.getItem(k)]); }
          return JSON.stringify(o.sort());
        };
        const avant = photo(), etat = JSON.stringify(Store.state);
        /* Un garde absent ouvrirait la confirmation, et l'appel attendrait une
           reponse qui ne vient pas : la course le dit au lieu de bloquer. */
        for (const nom of ['charger-demo', 'recharger-demo']) {
          const fini = await Promise.race([ACTIONS[nom]().then(() => true), pause(1500).then(() => false)]);
          if (!fini || confirmeOuverte()) return `${nom} demande une réponse : son garde n’a pas joué`;
        }
        if (photo() !== avant) return 'le stockage local a changé';
        if (JSON.stringify(Store.state) !== etat) return 'l’état en mémoire a changé';
        if (modeDemo()) return 'le mode exemple s’est ouvert';
        if (cleStockage() !== 'wealth-dashboard:v1') return 'la clé de stockage a basculé';
        if (document.querySelector('#view .demo-bascule')) return 'Données montre la bascule de la démonstration';
        return true;
        """,
    ),
    (
        "Charges fixes : l’icône se choisit, se retire, et suit le nom tant qu’elle est automatique",
        "#/budget-cadre", "budget", 375,
        [r"""
        Store.save = () => {};
        const etat = structuredClone(Store.state);
        /* Un espace vierge demande sa devise avant toute saisie : elle est posee. */
        etat.meta.deviseChoisie = true;
        etat.budget.contributors = [];
        etat.budget.fixedCharges = [
          { label: 'Loyer', provider: '', amount: 1000, period: 'mois', shares: {} },
          { label: 'Contrat', provider: '', amount: 50, period: 'mois', shares: {}, icone: 'constructor' },
          { label: 'Contrat', provider: 'Netflix', amount: 10, period: 'mois', shares: {}, icone: '__proto__' },
        ];
        Store.state = etat;
        montantsMasques = false;
        render();
        await pause(200);
        const [, b, c] = Store.state.budget.fixedCharges;
        if (genreCharge(b).trace !== 'recu' || genreCharge(c).trace !== 'ecran') return 'une icône inconnue ne revient pas à la déduction';
        const ouvrir = i => cliquerVisible(`#chargesListe [data-action="edit-charge"][data-i="${i}"]`);
        const el = s => document.querySelector(s), dit = () => el('#f_icone_resume').textContent;
        const auto = nom => `${trad('Automatique')} · ${trad(nom)}`;
        if (!ouvrir(0) || !await attendre(() => el('#f_icone_resume'))) return 'la fenêtre n’offre pas l’icône';
        if (dit() !== auto('Logement') || el('#f_icone').open) return `fermé, le choix dit « ${dit()} »`;
        el('#frmCancel').click();
        if (!await attendre(() => el('#modal').hidden) || confirmeOuverte()) return 'une fenêtre intacte pose une question';
        ouvrir(0);
        const poste = el('#f_label'), dessin = el('#f_icone_apercu').innerHTML;
        poste.value = 'Assurance'; poste.dispatchEvent(new Event('input', { bubbles: true }));
        if (dit() !== auto('Assurance') || el('#f_icone_apercu').innerHTML === dessin) return 'l’aperçu ne suit pas la frappe';
        poste.value = 'Loyer'; poste.dispatchEvent(new Event('input', { bubbles: true }));
        el('#f_icone > summary').focus();
        return document.activeElement === el('#f_icone > summary') || 'le résumé ne prend pas le focus';
        """,
        "TOUCHE:Enter",
        r"""
        const el = s => document.querySelector(s), dit = () => el('#f_icone_resume').textContent;
        const auto = nom => `${trad('Automatique')} · ${trad(nom)}`;
        const ouvrir = i => cliquerVisible(`#chargesListe [data-action="edit-charge"][data-i="${i}"]`);
        const radio = v => el(`#f_icone input[value="${v}"]`);
        const charge = i => Store.state.budget.fixedCharges[i];
        const valider = async id => { el(id).click(); await pause(120); };
        if (!await attendre(() => el('#f_icone').open) || el('#modal').hidden) return 'Entrée sur le résumé n’ouvre pas la grille';
        await pause(400);
        const cases = [...document.querySelectorAll('#f_icone .icone-choix')];
        if (cases.length !== ICONES_CHARGE.length + 1) return `${cases.length} cases`;
        const corps = el('#modalBody').getBoundingClientRect();
        for (const x of [...cases, el('#f_icone > summary')]) {
          const r = x.getBoundingClientRect();
          if (r.width < 44 || r.height < 44) return `une cible fait ${Math.round(r.width)} × ${Math.round(r.height)} px`;
          if (r.left < corps.left - 0.5 || r.right > corps.right + 0.5) return 'une case sort de la fenêtre';
        }
        if (cases.some(x => !x.querySelector('input').getAttribute('aria-label'))) return 'une case n’a pas de nom';
        const recu = radio('recu');
        recu.focus(); recu.click();
        if (dit() !== trad('Autre') || radio('recu') !== recu || document.activeElement !== recu) return 'choisir refait la grille';
        /* L'icone seule suffit a salir la fenetre, et l'abandon ne l'ecrit pas. */
        el('#frmCancel').click();
        if (!await attendre(confirmeOuverte)) return 'fermer après un choix ne demande rien';
        el('#confirmNo').click();
        if (!await attendre(() => el('#modal').hidden) || 'icone' in charge(0)) return 'un choix abandonné s’est écrit';
        ouvrir(0);
        radio('recu').click();
        await valider('#frmOk');
        if (charge(0).icone !== 'recu' || genreCharge(charge(0)).trace !== 'recu') return 'le reçu ne s’impose pas à un loyer';
        ouvrir(0);
        radio('musique').click();
        el('#f_label').value = 'Assurance du studio';
        el('#f_label').dispatchEvent(new Event('input', { bubbles: true }));
        if (dit() !== trad('Musique')) return 'un choix à la main suit encore le nom';
        await valider('#frmOk');
        if (charge(0).icone !== 'musique' || charge(0).label !== 'Assurance du studio') return 'le choix ne s’enregistre pas';
        const teinte = genreCharge(charge(0)).couleur;
        if (el('#chargesListe .mlist .ic-charge').style.getPropertyValue('--c') !== teinte) return 'la liste garde l’ancienne couleur';
        if (el('.charges-barre > i').style.background !== teinte) return 'la barre garde l’ancienne couleur';
        const panneau = document.createElement('div');
        panneau.innerHTML = APERCUS.chargesFixes().html;
        if (panneau.querySelector('.flow-bar > div').style.background !== teinte) return 'le détail garde l’ancienne couleur';
        ouvrir(0);
        if (dit() !== trad('Musique') || !radio('musique').checked) return 'la fenêtre ne relit pas le choix';
        radio('').click();
        await valider('#frmOk');
        if ('icone' in charge(0) || genreCharge(charge(0)).trace !== 'bouclier') return 'revenir en automatique laisse une trace';
        /* A la creation : le choix s'ecrit, et la fenetre suivante repart de zero. */
        document.querySelector('#view [data-action="add-charge"]').click();
        if (!await attendre(() => !el('#modal').hidden && el('#frmEncore'))) return 'la création ne s’ouvre pas';
        el('#f_label').value = 'Contrat neuf'; el('#f_amount').value = '5';
        radio('nuage').click();
        el('#frmEncore').click();
        if (!await attendre(() => Store.state.budget.fixedCharges.length === 4 && el('#f_label').value === '')) return 'la charge ne s’ajoute pas';
        if (charge(3).icone !== 'nuage') return 'la création perd l’icône';
        if (!radio('').checked || dit() !== auto('Autre')) return 'la fenêtre suivante garde l’icône d’avant';
        el('#frmCancel').click();
        return await attendre(() => el('#modal').hidden) || 'la fenêtre ne se referme pas';
        """],
    ),
    (
        "Charges fixes : la pastille suit le libellé, l’unité reste, le masque tient",
        "#/budget-cadre", "budget", 375,
        r"""
        const precedent = Store.state, sauver = Store.save, masqueAvant = montantsMasques;
        const theme = document.documentElement.dataset.theme;
        const genre = (label, provider) => genreCharge({ label, provider });
        const attendus = [
          ['Assurance voiture', '', 'bouclier'], ['Voiture', 'Organisme de crédit', 'voiture'],
          ['Loyer (eau comprise)', '', 'maison'], ['Électricité et gaz', '', 'eclair'],
          ['Contrat 12', 'Netflix', 'ecran'], ['Home insurance', '', 'bouclier'],
          ['Training', '', 'recu'], ['Cotillons', '', 'recu'], ['', '', 'recu'],
        ];
        for (const [l, p, t] of attendus)
          if (genre(l, p).trace !== t) return `« ${l} » chez « ${p} » se dessine ${genre(l, p).trace}, pas ${t}`;
        if (GENRES_CHARGE.some(([t]) => !TRACES_CHARGE[t])) return 'un genre n’a pas de dessin';
        try {
          Store.save = () => {};
          const etat = structuredClone(precedent);
          etat.budget.contributors = [];
          etat.budget.fixedCharges = [
            { label: 'Loyer', amount: 1000, period: 'mois' },
            { label: 'Assurance habitation, corporelle et prévoyance', provider: 'Organisme au nom assez long',
              amount: 1200, period: 'an', echeanceLe: '2026-01-15' },
            { label: 'Assurance vélo', amount: 100, period: 'mois' },
            { label: 'Placement en pause', amount: 0, period: 'mois' },
            { label: 'Mensualité', provider: 'Unlibelléquinecomporteaucunespace', amount: 12345.67, period: 'mois' },
            { label: 'Assurancehabitationresponsabilitécivileetprévoyance', amount: 0, period: 'mois' },
          ];
          Store.state = etat;
          montantsMasques = false;
          render();
          await pause(900);
          const lignes = [...document.querySelectorAll('#chargesListe .mlist')];
          if (lignes.length !== 6 || lignes.some(l => !l.querySelector('.ic-charge svg path')))
            return 'chaque charge garde sa ligne et sa pastille';
          for (const l of lignes) {
            const unite = [...l.querySelectorAll('.ml-chiffres b .en-retrait')].pop();
            if (!unite || !unite.textContent.includes(trad('/ mois')) || !visible(unite)) return 'le montant a perdu son unité';
            const r = l.getBoundingClientRect(), c = l.querySelector('.ml-chev').getBoundingClientRect();
            const n = l.querySelector('.ml-nom').getBoundingClientRect(), m = l.querySelector('.ml-chiffres').getBoundingClientRect();
            if (c.right > r.right + 1 || n.right > m.left + 1 || m.right > c.left + 1) return 'une ligne se chevauche à 375 px';
            const nom = l.querySelector('.ml-nom');
            if (nom.scrollWidth > nom.clientWidth + 1) return `« ${nom.textContent} » déborde de sa colonne`;
          }
          if (document.documentElement.scrollWidth > innerWidth + 1) return 'la page déborde';
          /* Trois couleurs : le loyer, les deux assurances ensemble, la mensualite.
             Une charge a zero n'a pas de segment. */
          const seg = [...document.querySelectorAll('.charges-barre > i')].map(e => parseFloat(e.style.flexGrow));
          const total = 1000 + 100 + 100 + 12345.67;
          const parts = [12345.67, 1000, 200].map(v => v / total);
          if (seg.length !== 3 || seg.some((v, i) => !Number.isFinite(v) || Math.abs(v - parts[i]) > 0.0001)) return `la barre ne suit pas les parts (${seg})`;
          const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const peindre = (...cs) => {
            cv.clearRect(0, 0, 1, 1);
            for (const c of cs) { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); }
            return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3);
          };
          const lum = p => {
            const [r, g, b] = p.map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
          const pastille = document.querySelector('#chargesListe .ic-charge');
          for (const t of ['light', 'dark']) {
            document.documentElement.dataset.theme = t;
            const racine = getComputedStyle(document.documentElement);
            for (const fond of ['--surface-1', '--surface-2'])
              for (const n of new Set([...GENRES_CHARGE.map(g => g[1]), 12])) {
                pastille.style.setProperty('--c', `var(--series-${n})`);
                const s = getComputedStyle(pastille), f = racine.getPropertyValue(fond);
                const k = contraste(peindre(s.color), peindre(f, s.backgroundColor));
                if (k < 3) return `series-${n} sur ${fond}, thème ${t} : ${k.toFixed(2)}:1`;
              }
          }
          document.documentElement.dataset.theme = theme;
          montantsMasques = true;
          render();
          await pause(200);
          const vue = document.querySelector('#view');
          if (!vue.querySelector('#chargesListe .oeil-masque')) return 'le masque ne s’affiche plus dans la liste';
          if (/12[^0-9]?345|1[^0-9]?000[,.]00/.test(vue.innerHTML)) return 'un montant masqué reste écrit dans la page';
          return true;
        } finally {
          document.documentElement.dataset.theme = theme;
          montantsMasques = masqueAvant;
          Store.state = precedent; Store.save = sauver;
          render();
        }
        """,
    ),
    (
        "Un état local illisible se montre, et sa copie se supprime",
        "#/data", "data", 1280,
        r"""
        try {
          localStorage.removeItem(cleIllisible());
          localStorage.setItem(cleStockage(), '{pas du json');
          Store.load(); refreshAccounts(); render();
          if (!await attendre(() => document.querySelector('.etat-donnees.etat-erreur'))) return 'la carte ne se montre pas';
          if (localStorage.getItem(cleIllisible()) !== '{pas du json') return 'la copie n’est pas posée';
          if (!cliquerVisible('[data-action="supprimer-illisible"]')) return 'le bouton Supprimer n’est pas visible';
          if (!await attendre(confirmeOuverte)) return 'la suppression ne demande pas confirmation';
          document.querySelector('#confirmYes').click();
          if (!await attendre(() => !document.querySelector('.etat-donnees.etat-erreur'))) return 'la carte reste après la suppression';
          if (localStorage.getItem(cleIllisible()) !== null) return 'la copie reste après la suppression';
          return true;
        } finally {
          /* Le profil du lanceur repart propre : la graine ecrite, sans drapeau. */
          localStorage.removeItem(cleIllisible());
          Store.leverSuspension(); Store.illisible = null; Store.save();
        }
        """,
    ),
]


def _nouvel_onglet(cdp):
    req = urllib.request.Request(cdp + "/json/new?about:blank", method="PUT")
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)


def _fermer_onglet(cdp, ident):
    try:
        urllib.request.urlopen(cdp + "/json/close/" + ident, timeout=5).close()
    except Exception:
        pass


_chargements = 0


def _touche(onglet, nom):
    """Une vraie touche, enfoncee puis relachee, dans l'element qui a le focus.
    Le caractere porte par l'enfoncement (`text`) est ce qui active un bouton :
    sans lui, Chrome voit la touche mais ne la tape pas. Un nom d'un seul
    caractere tape ce caractere : une saisie faite ainsi est une vraie frappe,
    et le champ emettra `change` en perdant le focus, ce qu'une valeur posee
    en JS ne fait pas."""
    codes = {"Enter": (13, "\r"), "Space": (32, " "), "Tab": (9, ""), "Escape": (27, ""),
             "ArrowUp": (38, ""), "ArrowDown": (40, "")}
    vk, texte = codes.get(nom, (ord(nom.upper()), nom) if len(nom) == 1 else (0, ""))
    touche = " " if nom == "Space" else nom
    onglet.envoie("Input.dispatchKeyEvent", type="keyDown", key=touche, code=nom,
                  windowsVirtualKeyCode=vk, text=texte, unmodifiedText=texte)
    onglet.envoie("Input.dispatchKeyEvent", type="keyUp", key=touche, code=nom,
                  windowsVirtualKeyCode=vk)
    time.sleep(0.1)


def _fenetre(onglet, ordre):
    """De vraies dimensions de fenetre, `<largeur>x<hauteur>` en pixels CSS, avec
    les memes reglages que le chargement. Le chargement suivant remet les
    siennes."""
    largeur, _, hauteur = ordre.partition("x")
    onglet.envoie("Emulation.setDeviceMetricsOverride", width=int(largeur), height=int(hauteur),
                  deviceScaleFactor=1, mobile=int(largeur) < 768)
    time.sleep(0.3)


def _doigt(onglet, ordre):
    """Un vrai doigt, par CDP : `poser[:p]`, `glisser[:p]`, `lever`.

    Le point se lit dans la page, en pixels CSS : `window.__doigts[p]` quand
    l'ordre nomme un point, `window.__doigt` sinon. C'est le morceau JS
    precedent qui le pose, d'apres le dessin qu'il a sous les yeux. Deux ordres
    qui se suivent sans morceau JS entre eux partent sans attente : un
    glissement pose avant l'armement d'une infobulle se joue ainsi."""
    action, _, point = ordre.partition(":")
    if action == "lever":
        onglet.envoie("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[])
        return
    onglet.envoie("Emulation.setTouchEmulationEnabled", enabled=True, maxTouchPoints=1)
    lu = (f"JSON.stringify((window.__doigts || {{}})[{json.dumps(point)}])" if point
          else "JSON.stringify(window.__doigt)")
    p = json.loads(onglet.js(lu) or "null")
    if not p:
        raise ValueError(f"aucun point pour le doigt ({ordre})")
    onglet.envoie("Input.dispatchTouchEvent", type="touchStart" if action == "poser" else "touchMove",
                  touchPoints=[{"x": p["x"], "y": p["y"]}])


def _charger(onglet, base, route, vue, largeur):
    """Charge un document neuf sur la route, a la largeur donnee, et attend le
    signal de rendu de SA vue, ou un echec. Rend le titre lu."""
    global _chargements
    _chargements += 1
    onglet.envoie("Emulation.setDeviceMetricsOverride", width=largeur, height=900,
                  deviceScaleFactor=1, mobile=largeur < 768)
    onglet.envoie("Page.navigate", url=f"{base}/index.html?controle=1&parcours={_chargements}{route}")
    attendu = "✓ rendu " + vue
    titre = ""
    for _ in range(150):                                  # trente secondes au plus
        time.sleep(0.2)
        try:
            titre = onglet.js(
                f"location.search.includes('parcours={_chargements}') ? document.title : ''") or ""
        except Exception:
            continue
        if titre == attendu or titre.startswith("✕"):
            break
    # Le premier rendu precede la fin d'init() : les cours, la synchronisation.
    time.sleep(1.2)
    return onglet.js("document.title") or titre


# Les parcours sautes au dernier `jouer()` : propres a une autre instance.
SAUTES = []


def jouer(base, cdp, routes):
    """Joue les parcours puis le controle de largeur sur `routes`, une liste de
    (route, vue attendue). Rend (fautes, nombre de parcours joues) ; les noms
    des parcours sautes restent dans `SAUTES`."""
    fautes, joues = [], 0
    SAUTES.clear()
    o = _nouvel_onglet(cdp)
    onglet = captures.Onglet(o["webSocketDebuggerUrl"])
    try:
        onglet.envoie("Page.enable")
        # Au premier plan : un onglet cache ralentit ses minuteurs, et les
        # attentes des parcours en dependent.
        onglet.envoie("Page.bringToFront")
        for nom, route, vue, largeur, corps in PARCOURS:
            joues += 1
            titre = _charger(onglet, base, route, vue, largeur)
            if titre != "✓ rendu " + vue:
                fautes.append(f"{nom} : la route {route} ne rend pas {vue} ({titre!r})")
                continue
            r = True
            doigt = False
            try:
                for morceau in ([corps] if isinstance(corps, str) else corps):
                    if morceau.startswith("TOUCHE:"):
                        _touche(onglet, morceau[len("TOUCHE:"):])
                        continue
                    if morceau.startswith("FENETRE:"):
                        _fenetre(onglet, morceau[len("FENETRE:"):])
                        continue
                    try:
                        if morceau.startswith("DOIGT:"):
                            doigt = True
                            _doigt(onglet, morceau[len("DOIGT:"):])
                            continue
                        r = onglet.js("(async () => {" + AIDES_JS + morceau + "})()")
                    except Exception as e:
                        r = f"exception : {e}"
                    if r is not True:
                        break
            finally:
                # Un doigt reste pose si le parcours s'arrete en route, et
                # l'emulation tactile changerait les parcours suivants : les
                # deux se levent ici, quoi qu'il soit arrive.
                if doigt:
                    try:
                        onglet.envoie("Input.dispatchTouchEvent", type="touchEnd", touchPoints=[])
                    except Exception:
                        pass
                    onglet.envoie("Emulation.setTouchEmulationEnabled", enabled=False)
            apres = onglet.js("document.title") or ""
            if r == "SAUTE":
                joues -= 1
                SAUTES.append(nom)
            elif r is not True:
                fautes.append(f"{nom} : {r}")
            elif apres.startswith("✕"):
                fautes.append(f"{nom} : une erreur est levée pendant le geste ({apres!r})")

        for langue in ("fr", "en"):
            onglet.js(f"localStorage.setItem('wealth-dashboard:lang', {json.dumps(langue)}); true")
            for route, vue in routes:
                joues += 1
                titre = _charger(onglet, base, route, vue, 390)
                if titre != "✓ rendu " + vue:
                    fautes.append(f"{route} à 390 px ({langue}) : ne rend pas {vue} ({titre!r})")
                    continue
                m = onglet.js("({ page: document.documentElement.scrollWidth, ecran: innerWidth })")
                if m["page"] > m["ecran"] + 1:
                    fautes.append(f"{route} à 390 px ({langue}) : la page déborde, "
                                  f"{m['page']} px pour {m['ecran']}")
        onglet.js("localStorage.removeItem('wealth-dashboard:lang'); true")
    finally:
        onglet.ferme()
        _fermer_onglet(cdp, o["id"])
    return fautes, joues
