/*! Longward — personal wealth dashboard
 *  Copyright (C) 2026 Longward
 *  Licensed under the GNU Affero General Public License, version 3 or later.
 *  Source: https://github.com/pierrelouis-fetet/Longward-demo
 *  Distributed WITHOUT ANY WARRANTY. See the LICENSE file for the full terms.
 */

const CloudSync = (() => {

  const WRITE_DELAY = 2500;

  const SYNCED_KEY = 'wealth-dashboard:synced-at';
  let userId = null;
  const syncedKey = () => userId ? `${SYNCED_KEY}:user:${userId}` : SYNCED_KEY;
  const lastSyncedAt = () => { try { return localStorage.getItem(syncedKey()); } catch (e) { return null; } };
  const markSynced = at => { try { localStorage.setItem(syncedKey(), at || ''); } catch (e) {} };

  /* L'EMPREINTE DU DERNIER CORPS QUE LE CLOUD PORTE, d'apres cet appareil.

     La date ne suffit pas a reconnaitre un etat. Une ecriture derivee -- un
     cours rafraichi, un ISIN resolu -- change le corps sans changer `savedAt`,
     et le serveur arbitre sur cette seule date : deux corps differents
     partagent donc une date. L'empreinte suit le corps. Elle se pose quand le
     serveur a accepte un envoi (celle du corps envoye, pas de l'etat courant),
     quand on prend la version en ligne, et au demarrage quand les deux cotes
     sont identiques. Elle survit au rechargement et se cloisonne par compte,
     comme la date : la deconnexion l'efface avec elle. */
  const SYNCED_BODY_KEY = 'wealth-dashboard:synced-body';
  const syncedBodyKey = () => userId ? `${SYNCED_BODY_KEY}:user:${userId}` : SYNCED_BODY_KEY;
  const lastSyncedBody = () => { try { return localStorage.getItem(syncedBodyKey()); } catch (e) { return null; } };
  const markSyncedBody = corps => { try { localStorage.setItem(syncedBodyKey(), empreinte(corps)); } catch (e) {} };
  function hache53(texte, graine) {
    let h1 = 0xdeadbeef ^ graine, h2 = 0x41c6ce57 ^ graine;
    for (let i = 0; i < texte.length; i++) {
      const c = texte.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  const empreinte = texte => `${texte.length.toString(36)}.${hache53(texte, 0)}.${hache53(texte, 1)}`;
  const corpsLocal = () => JSON.stringify(Store.state);

  /* LA REVISION QUE LE SERVEUR A DONNEE A LA VERSION QU'ON A LUE OU ECRITE.

     La date ne prouve pas la filiation : une ecriture derivee la garde, deux
     appareils peuvent la partager, et un corps qui revient a une valeur passee
     la retrouverait. Le serveur tire donc un jeton neuf a chaque ecriture
     acceptee ; il le rend apres un envoi, et dans l'en-tete de chaque lecture.
     La base d'un envoi est ce jeton, et rien d'autre. `synced-at` garde son role
     dans l'arbitrage du demarrage, qui raisonne sur les dates. */
  const SYNCED_REV_KEY = 'wealth-dashboard:synced-rev';
  const syncedRevKey = () => userId ? `${SYNCED_REV_KEY}:user:${userId}` : SYNCED_REV_KEY;
  /* La revision que cette page garde en memoire, devant celle du stockage :
     quand il est plein ou refuse, sans quoi chaque envoi repartirait sans base ;
     et quand une saisie passe devant un espace vide (`retenirRev`), parce que
     le stockage est partage : un autre onglet peut y poser la revision de ce
     qu'il vient d'ecrire, et cet envoi-ci l'ecraserait sans refus. */
  let revEnMemoire = null;
  const retenirRev = rev => { markSyncedRev(rev); revEnMemoire = { cle: syncedRevKey(), rev }; };
  const lastSyncedRev = () => {
    if (revEnMemoire && revEnMemoire.cle === syncedRevKey()) return revEnMemoire.rev;
    try { return localStorage.getItem(syncedRevKey()) || ''; } catch (e) { return ''; }
  };
  const markSyncedRev = rev => {
    try { localStorage.setItem(syncedRevKey(), rev || ''); revEnMemoire = null; }
    catch (e) { revEnMemoire = { cle: syncedRevKey(), rev: rev || '' }; }
  };
  const PROTO = 2;
  const parametresEcriture = (force, extra = '') => {
    const base = lastSyncedRev();
    return `?proto=${PROTO}` + (force ? '&force=1' : (base ? `&base=${encodeURIComponent(base)}` : '')) + extra;
  };
  let enBascule = false;
  const sansSuspension = st => ({ ...st, meta: { ...(st.meta || {}), envoiSuspendu: undefined } });

  const COMPTES_KEY = 'wealth-dashboard:comptes';
  const litComptes = () => {
    try { return localStorage.getItem(COMPTES_KEY) === '1'; } catch (e) { return false; }
  };
  let comptes = litComptes();
  /* LE CHEMIN LOCAL D'ABORD N'EST OUVERT QU'A QUI S'EST DEJA PRESENTE COMME SANS
     COMPTES. `'0'` n'est ecrit que par une sonde qui a repondu ; un drapeau
     absent -- premiere visite, ou site qui ne repond jamais -- laisse `app.js` sur
     le chemin prudent, l'identite avant toute lecture. Une demonstration
     publique revient donc ici a chaque visite apres la premiere ; une instance a
     comptes n'y passe jamais, son drapeau vaut '1'. */
  const sansComptesConnu = () => {
    try { return localStorage.getItem(COMPTES_KEY) === '0'; } catch (e) { return false; }
  };
  let probed = false;

  let available = false;        // /api/state repond
  let user = null;              // email Cloudflare Access
  let timer = null;
  let lastPayload = null;       // evite les ecritures identiques
  /* Les corps confies a `sendBeacon`, tant qu'aucune reponse ne dit s'ils sont
     arrives : le beacon part sans retour. Une liste et non un seul : deux
     fermetures de suite confient deux corps, et le premier peut arriver quand
     le second est refuse. */
  let beacons = [];
  let status = { lastPush: null, error: null, conflict: null, pushing: false };
  let onChange = () => {};
  let onConflit = () => {};

  const setOnChange = fn => { onChange = fn; };
  const setOnConflit = fn => { onConflit = fn; };

  /* Noter la version qu'on vient de lire. Le repere sert de `base` a la
     prochaine ecriture, et il doit donc se poser aussi quand on adopte l'etat du
     cloud sans l'avoir ecrit : sinon la sauvegarde suivante declare avoir lu une
     version qui n'est plus en place, et se fait refuser sans raison. */
  /* L'empreinte suit, et c'est celle du corps RECU (`corps`), tel qu'il est
     en ligne : la migration qui suit l'adoption peut le changer, et l'etat
     migre n'est alors pas en ligne -- `aJour()` le dit, et il part. Sans
     corps, l'etat courant. */
  const noterVersionLue = (at, corps, revision) => {
    markSynced(at); markSyncedBody(corps ?? corpsLocal()); markSyncedRev(revision || ''); status.conflict = null;
  };

  /* L'ESPACE EN LIGNE N'A JAMAIS SERVI : LA SAISIE D'ICI PASSE DEVANT.

     Une personne peut brancher son IA avant d'ouvrir l'application : le
     connecteur cree alors son espace, vide, et le marque (`meta.creePar`). La
     premiere decision enregistree retire la marque (`Store.save()`, et le
     connecteur de son cote). Face a cet espace, une saisie locale jamais
     envoyee n'a rien a ecraser, et la regle du detenteur la remplacerait par
     du vide.

     Ne passent pas devant : un etat deja synchronise tel quel (ce qui etait en
     ligne a ete efface depuis, et c'etait une decision), un etat qui porte
     encore la marque (rien n'y est decide non plus), un etat suspendu, qui ne
     porte que la graine, et un exemple, qui n'est pas une saisie. */
  const saisieAGarder = enLigne => {
    const ici = Store.state?.meta;
    return enLigne?.meta?.creePar === 'connecteur' && !!ici?.savedAt && !ici.creePar && ici.savedAt !== lastSyncedAt()
      && !Store.envoiSuspendu && !modeDemo() && !issuDeLaGraine(Store.state);
  };
  let passeDevant = false;
  function passerDevant(lu) {
    if (passeDevant || !lu || !lu.revision || lu.revision === lastSyncedRev() || !saisieAGarder(lu.donnees)) return false;
    passeDevant = true;
    retenirRev(lu.revision);
    return true;
  }

  const aJour = () => {
    const local = Store.state?.meta?.savedAt;
    if (!local) return true;
    return lastSyncedAt() === local && lastSyncedBody() === empreinte(corpsLocal());
  };

  async function probe() {
    const d = await Quotes.healthData();
    probed = true;
    available = !!d && (d.storage === 'kv' || d.storage === 'd1');
    user = (d && d.user) || null;
    userId = (d && d.userId) || null;
    if (d && typeof d.accounts === 'boolean') {
      comptes = d.accounts;
      try { localStorage.setItem(COMPTES_KEY, comptes ? '1' : '0'); } catch (e) {}
    }
    return available;
  }

  /* La lecture dit la version qu'on a : un lieu du reseau qui ne voit
     encore qu'une version que le connecteur a remplacee rend alors la notre,
     au lieu de nous ramener en arriere (voir `rattraperConnu()` dans
     `_worker.js`). */
  async function pull() {
    const connu = lastSyncedRev();
    const r = await fetch('/api/state' + (connu ? '?connu=' + encodeURIComponent(connu) : ''), {
      cache: 'no-store', headers: { 'X-Longward-User': userId || '' },
    });
    if (r.status === 204) return null;
    if (r.status === 503) {
      let d = null;
      try { d = await r.json(); } catch (e) { /* une 503 ordinaire */ }
      if (d && d.bascule) throw Object.assign(new Error('bascule en cours'), { bascule: true, attente: d.attente || 30 });
    }
    if (!r.ok) throw new Error(`lecture impossible (HTTP ${r.status})`);
    const texte = await r.text();
    return { donnees: JSON.parse(texte), texte, revision: r.headers.get('X-Longward-Revision') || '' };
  }

  /* La version jointe a un refus. Quand le serveur sait qu'une ecriture du
     connecteur a remplace notre base, il la joint au 409 : la lecture qui
     suivrait pourrait encore rendre l'ancienne, le temps que le cache du lieu
     expire. Meme forme que `pull()`, ou null. */
  function versionJointe(d) {
    const s = d && d.suite;
    if (!s || typeof s.texte !== 'string' || !s.revision) return null;
    try { return { donnees: JSON.parse(s.texte), texte: s.texte, revision: s.revision }; }
    catch (e) { return null; }
  }

  /* Un seul envoi en vol a la fois.

     L'envoi part a chaque geste : sans cette garde, deux clics rapproches
     lanceraient deux `PUT` concurrents, et le plus lent arriverait en
     dernier -- donc potentiellement un etat plus ancien, ecrit par-dessus le
     plus recent. Sur un reseau mobile ou les latences varient d'un facteur
     trois, ce n'est pas une hypothese d'ecole.

     Quand un envoi est deja parti, on ne l'annule pas : on note qu'il faudra
     recommencer, et le `finally` s'en charge. Le dernier etat gagne toujours,
     puisque `push()` relit `Store.state` a chaque tour. */
  let enVol = null;
  let aRejouer = false;
  let envoisLances = 0;
  const RETRY_DELAY = 15000;
  let reessaiArme = false;

  async function push(opts = {}) {
    if (enVol) { aRejouer = true; return enVol; }
    enVol = pushMaintenant(opts);
    try { return await enVol; }
    finally {
      enVol = null;
      if (aRejouer) { aRejouer = false; push(opts); }
    }
  }

  async function pushMaintenant({ force = false } = {}) {
    if (!available) return { skipped: true };
    /* Apres un etat local illisible, la memoire porte la graine : l'envoyer
       remplacerait la vraie version en ligne. Seuls la reprise de celle-ci ou
       un "Imposer" explicite (`force`) levent la suspension. */
    if (!force && Store.envoiSuspendu) return { skipped: true, suspendu: true };
    if (enBascule) return { skipped: true, bascule: true };
    const impose = force && Store.envoiSuspendu;
    const payload = impose ? JSON.stringify(sansSuspension(Store.state)) : JSON.stringify(Store.state);
    if (!force && payload === lastPayload) return { skipped: true };

    const envoyeAt = Store.state?.meta?.savedAt;

    envoisLances++;
    status.pushing = true;
    try {
      /* La version qu'on a lue part avec l'ecriture : le serveur n'accepte que si
         c'est encore celle en place. Voir la note de `handleState()` dans
         `_worker.js`, le seul point d'entree que Cloudflare Pages charge.
         Sans ce parametre, un onglet ouvert depuis des heures ecraserait ce
         qu'un autre appareil vient d'enregistrer, sur la seule foi d'une
         estampille plus fraiche. */
      const r = await fetch('/api/state' + parametresEcriture(force), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Longward-User': userId || '' },
        body: payload,
      });

      if (r.status === 409) {
        const d = await r.json();
        /* NOTRE PROPRE BEACON, ENVOYE A LA FERMETURE.

           A la fermeture, un corps part par `sendBeacon`, sans reponse. Si le
           serveur l'accepte, l'envoi suivant declare encore l'ancienne base et
           se fait refuser : sans ce cas, revenir sur l'application apres
           l'avoir cachee produirait un conflit contre soi-meme. La date seule ne le
           prouve pas, puisqu'une ecriture derivee garde la sienne : on lit la
           version en ligne et l'on compare les corps eux-memes, caractere pour
           caractere. Le meme corps, c'est le notre ; un autre, c'est un vrai
           conflit. */
        /* Une lecture qui echoue n'est pas un verdict : elle part dans le
           `catch`, comme une panne, avec son reessai, et les beacons restent en
           attente. */
        if (d && d.remoteSavedAt && beacons.some(b => b.at === d.remoteSavedAt)) {
          const distant = await pull();
          const texte = distant ? distant.texte : null;
          const sien = beacons.find(b => b.payload === texte);
          beacons = [];
          if (sien) {
            markSynced(sien.at);
            markSyncedBody(sien.payload);
            markSyncedRev(distant.revision);
            lastPayload = sien.payload;
            status.error = null;
            status.conflict = null;
            if (payload === sien.payload) return { ok: true };
            return pushMaintenant({ force });
          }
        }
        status.conflict = d;                 // une version plus recente existe en ligne
        status.error = null;
        onConflit(d);
        return { conflict: d };
      }
      if (!r.ok) throw new Error(r.status === 426 ? 'recharge nécessaire' : `écriture impossible (HTTP ${r.status})`);
      let accord = null;
      try { accord = await r.json(); } catch (e) { /* un serveur sans corps de reponse */ }

      lastPayload = payload;
      markSynced(envoyeAt);
      markSyncedBody(payload);
      markSyncedRev(accord && accord.revision);
      beacons = [];
      if (impose && Store.leverSuspension) {
        Store.leverSuspension();
        try { if (Store.ecrireLocal) Store.ecrireLocal(); } catch (e) { /* le prochain enregistrement s'en charge */ }
      }
      status.lastPush = new Date().toISOString();
      status.error = null;
      status.conflict = null;
      return { ok: true };
    } catch (e) {
      status.error = e.message;
      /* Un echec reseau arme un nouvel essai : sans lui, la modification
         attendrait la prochaine frappe ou la prochaine ouverture de
         l'application. Corriger un montant dans un train, puis ranger son
         telephone, suffirait a la laisser en arriere-plan pendant des heures.

         Un seul reessai arme, et non une boucle : si le reseau est vraiment
         coupe, c'est l'evenement `online` qui reprendra la main -- insister
         toutes les quinze secondes ne ferait que vider la batterie. Le repere
         est pose avant l'attente, pour que deux echecs de suite n'arment pas
         deux minuteurs. */
      if (!reessaiArme) {
        reessaiArme = true;
        setTimeout(() => { reessaiArme = false; push(); }, RETRY_DELAY);
      }
      return { error: e.message };
    } finally {
      status.pushing = false;
      onChange();
    }
  }

  function schedulePush() {
    if (!available) return;
    clearTimeout(timer);
    timer = setTimeout(push, WRITE_DELAY);
  }

  /* QUI GAGNE AU DEMARRAGE, ET POURQUOI. Fonction pure, sans reseau ni
     stockage : c'est la seule forme sous laquelle cette regle se teste pour de
     bon, en jouant la rencontre de deux appareils au lieu de relire la
     source.

     TROIS DATES, ET LA TROISIEME EST CELLE QUI COMPTE. `localAt` et `remoteAt`
     disent quand chaque cote a ete ecrit ; `syncedAt` dit ou cet appareil avait
     laisse le cloud la derniere fois qu'il l'a lu ou ecrit. Comparer les deux
     premieres ne repond qu'a "qui porte l'estampille la plus fraiche", ce qui
     n'est pas la question posee.

     Car une estampille fraiche ne prouve aucun contenu frais. Un appareil en
     retard de plusieurs jours date d'aujourd'hui sa premiere ecriture : sur la
     seule horloge, il l'emporterait sur un telephone qui a saisi entre-temps.

     `syncedAt` tranche parce qu'il parle de filiation et non d'heure : si le
     cloud n'est plus la ou nous l'avions laisse, quelqu'un d'autre a ecrit
     depuis, et cet ecart-la est un conflit quel que soit le sens des horloges.
     La regle du detenteur s'y applique alors comme partout ailleurs -- la
     version en ligne, avec une sauvegarde et un message. */
  /* `memesCorps` : le corps local est-il, caractere pour caractere, celui qu'on
     vient de lire ? Deux corps identiques sont alignes quelles que soient les
     dates. Un distant qui existe sans date n'est jamais ecrase sur la foi
     d'une absence : aucune filiation ne se prouve contre lui, et la regle du
     detenteur s'applique -- la version en ligne, avec sauvegarde et le message
     qui dit ou la retrouver, que le local ait une date ou non. Un local sans
     date face a un distant date n'a rien a perdre : il adopte. */
  function arbitrer({ localAt, remoteAt, syncedAt, memesCorps = false }) {
    if (memesCorps) return 'aligne';
    if (!remoteAt) return 'conflit';         // un distant sans date ne se remplace pas
    if (!localAt) return 'adopter';          // rien a perdre ici
    if (localAt === remoteAt) return 'aligne';
    if (remoteAt > localAt) {
      return localAt === syncedAt ? 'adopter' : 'conflit';
    }
    return remoteAt === syncedAt ? 'envoyer' : 'conflit';
  }

  /* `depasse` : la relecture du retour (`relireAuRetour`) passe une garde, qui
     dit si un envoi ou une saisie a eu lieu pendant la lecture. La reponse ne
     decrit alors plus l'etat d'ici : elle ne se compare a rien et ne pose
     aucun repere. Sur ce chemin, une lecture qui echoue n'est pas un envoi
     refuse : elle ne se note pas comme une erreur, et une lecture qui aboutit
     efface celle qui restait d'avant, puisque rien n'attend ici. */
  async function init(depasse = null) {
    if (!probed && !(await probe())) return { available: false };
    if (!available) return { available: false };
    let lu = null;
    try { lu = await pull(); }
    catch (e) {
      if (e.bascule || enBascule) {
        status.error = e.message;
        enBascule = true;
        return { available: true, bascule: true, attente: e.attente || 30 };
      }
      if (!depasse) status.error = e.message;
      return { available: true, error: e.message };
    }
    if (depasse) {
      if (depasse()) return { available: true, depasse: true };
      status.error = null;
    }
    enBascule = false;
    const remote = lu ? lu.donnees : null;
    const revisionLue = lu ? lu.revision : '';

    /* Rien en ligne. Le repere de synchronisation est efface avant l'envoi :
       il designe une version que le cloud n'a plus, donc le declarer ferait
       refuser l'ecriture qu'on veut justement faire. Sans lui, l'envoi part
       sans base, et c'est le serveur qui arbitre -- il n'insere que s'il n'y a
       toujours rien. Un `force` ici supprimerait cet arbitrage : si ce 204 est
       une fausse lecture, il ecraserait un patrimoine entier sans un mot. */
    /* `lastPayload` s'efface aussi : sur une page deja ouverte, il porte le
       dernier corps envoye, et l'envoi qui suit se croirait inutile. */
    if (!remote) { markSynced(''); markSyncedRev(''); lastPayload = null; return { available: true, empty: true, user }; }

    if (Store.envoiSuspendu) {
      lastPayload = JSON.stringify(remote);
      markSynced(remote?.meta?.savedAt);
      return { available: true, adopted: true, at: remote?.meta?.savedAt, data: remote, revision: revisionLue, user };
    }

    lastPayload = JSON.stringify(remote);

    if (saisieAGarder(remote)) {
      retenirRev(revisionLue);
      return { available: true, ready: true, user, aEnvoyer: true };
    }

    const remoteAt = remote?.meta?.savedAt;
    const localAt = Store.state?.meta?.savedAt;
    const verdict = arbitrer({ localAt, remoteAt, syncedAt: lastSyncedAt(),
                               memesCorps: corpsLocal() === lastPayload });

    if (verdict === 'adopter') {
      markSynced(remoteAt);
      return { available: true, adopted: true, at: remoteAt, data: remote, revision: revisionLue, user };
    }

    if (verdict === 'conflit') {
      return { available: true, newer: true, at: remoteAt, data: remote, revision: revisionLue, user, localAt };
    }

    if (verdict === 'aligne') {
      /* DATES EGALES, CORPS DIFFERENTS : QUI A LU QUOI ?

         Deux corps identiques sont alignes, et le repere se pose.

         Sinon, la date commune ne dit rien a elle seule : `horodatageApres()`
         ordonne les decisions d'UN appareil, pas de deux. Deux appareils
         partis de la meme version peuvent decider dans la meme milliseconde.
         Celui qui n'a jamais lu cette date n'a donc rien a imposer : c'est un
         conflit, regle comme les autres (version en ligne, sauvegarde,
         message).

         Celui qui l'a lue ou ecrite (`synced-at` egal) n'a pu la faire
         diverger que par des ecritures derivees, qui gardent la date. Si son
         corps n'est plus celui du repere -- ou s'il n'a pas de repere, sur une
         installation d'avant lui --, une ecriture derivee n'est peut-etre
         jamais partie : elle part maintenant, avec la date commune pour base.
         Ce qui s'y perd au pire, ce sont des cours plus frais ecrits par un
         autre appareil, que le prochain rafraichissement reprend. Si son
         corps est celui du repere, l'ecart vient d'un autre appareil : on
         prend sa version. */
      const local = corpsLocal();
      if (local === lastPayload) {
        markSynced(localAt);
        markSyncedBody(local);
        markSyncedRev(revisionLue);
      } else if (lastSyncedAt() !== localAt) {
        return { available: true, newer: true, at: remoteAt, data: remote, revision: revisionLue, user, localAt };
      } else if (lastSyncedBody() !== empreinte(local)) {
        markSyncedRev(revisionLue);
        return { available: true, ready: true, user, aEnvoyer: true };
      } else {
        markSynced(remoteAt);
        return { available: true, adopted: true, at: remoteAt, data: remote, revision: revisionLue, user };
      }
    }

    /* `envoyer` : cet appareil porte une modification jamais partie ET le cloud
       est reste exactement la ou il l'avait laisse. Il n'y a donc rien a perdre
       en ligne, et l'envoi part au demarrage plutot que d'attendre la frappe
       suivante : cette attente perdrait la saisie si l'application passe en
       veille avant l'envoi differe. */
    if (verdict === 'envoyer') markSyncedRev(revisionLue);
    return { available: true, ready: true, user, aEnvoyer: verdict === 'envoyer' };
  }

  /* Ecrit ce qui reste en attente quand l'onglet s'en va.

     `sendBeacon` et non `fetch` : le navigateur le prend en charge et le poste
     apres la fermeture, ce qu'une requete ordinaire ne survit pas.

     Le minuteur d'envoi differe est annule au passage : sans cela, une page
     restauree depuis le cache d'arriere-plan garde un minuteur arme sur un etat
     deja envoye, et repousse le meme corps une seconde fois. Sans consequence
     sur les donnees, mais une ecriture pour rien.

     RIEN N'EST MARQUE ENVOYE. `sendBeacon` rend false quand le navigateur
     refuse le corps (trop gros pour partir en arriere-plan, quota), et meme
     quand il l'accepte, le serveur peut le refuser sans que personne ne le
     sache. Le corps confie est seulement retenu dans `beacons` : un second
     passage avec le meme corps -- l'ecran se cache, puis la page se decharge --
     ne repart pas, et le retour sur la page (`reprendre`) verifie. */
  function flushOnUnload() {
    if (!available || Store.envoiSuspendu || enBascule) return;
    const payload = JSON.stringify(Store.state);
    if (payload === lastPayload) return;
    if (beacons.some(b => b.payload === payload)) return;
    clearTimeout(timer);
    try {
      /* `sendBeacon` ne porte pas d'en-tete : le compte passe donc en
         parametre, faute de mieux, et le serveur le compare a sa session. */
      const parti = navigator.sendBeacon('/api/state'
        + parametresEcriture(false, `&user=${encodeURIComponent(userId || '')}`),
        new Blob([payload], { type: 'application/json' }));
      if (parti) beacons.push({ payload, at: Store.state?.meta?.savedAt || '' });
    } catch (e) { /* rien a faire de plus au moment de la fermeture */ }
  }

  function reprendre() {
    if (!available || enBascule) return null;
    return beacons.length || !aJour() ? push() : null;
  }

  /* LE RETOUR SUR LA PAGE RELIT AUSSI CE QUI A BOUGE AILLEURS.

     Une application installee sur telephone n'est presque jamais rechargee :
     elle est gelee en arriere-plan, puis restauree telle quelle. Sans cette
     relecture, ce qu'un autre appareil ou le connecteur MCP a ecrit pendant ce
     temps n'apparait qu'a la prochaine ouverture a froid, alors que le site,
     rouvert, le montre deja.

     La relecture n'a lieu que si rien n'attend ici : ce qui reste a envoyer
     passe par `reprendre()`, qui sait lire un refus. Elle rejoue `init()`, le
     meme arbitrage qu'au demarrage, et rend son verdict a l'application, qui
     l'applique comme au chargement. Un envoi ou une saisie pendant la lecture
     la rend caduque (`depasse`) : la reponse peut decrire une version d'avant
     cet envoi, et l'adopter remettrait l'ancien etat a l'ecran et l'ancienne
     revision comme base. Une lecture coute peu, mais les retours
     se suivent (un `visibilitychange` puis un `pageshow`, ou deux allers-retours
     rapides) : une seule relecture en vol, et au plus une toutes les quinze
     secondes. */
  const RELECTURE_MIN = 15000;
  let derniereRelecture = -Infinity;
  let relectureEnVol = null;
  function relireAuRetour(maintenant = Date.now()) {
    if (!available || enBascule || enVol || relectureEnVol) return null;
    if (beacons.length || !aJour()) return null;
    if (maintenant - derniereRelecture < RELECTURE_MIN) return null;
    derniereRelecture = maintenant;
    const envois = envoisLances, corps = corpsLocal();
    const depasse = () => !!enVol || beacons.length > 0 || envoisLances !== envois || corpsLocal() !== corps;
    relectureEnVol = init(depasse).finally(() => { relectureEnVol = null; });
    return relectureEnVol;
  }

  return {
    init, pull, push, schedulePush, probe, flushOnUnload, reprendre, relireAuRetour, setOnChange,
    setOnConflit, noterVersionLue, arbitrer, versionJointe, passerDevant,
    isAvailable: () => available,
    enBascule: () => enBascule,
    aJour,
    getUser: () => user,
    getUserId: () => userId,
    comptesActifs: () => comptes,
    sansComptesConnu,
    status: () => ({ ...status }),
  };
})();
