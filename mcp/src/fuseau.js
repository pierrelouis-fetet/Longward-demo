/* L'heure de Paris pour le code du store.

   L'app tourne dans le navigateur du proprietaire, en heure de Paris : le
   store lit le jour, le mois et l'annee par les methodes "locales" de Date
   (getFullYear, getDate, new Date(a, m, j), "2026-12-01T00:00:00"...). Un
   Worker, lui, vit en UTC : entre minuit a Paris et minuit UTC, le mois en
   cours, une echeance ou un releve "du jour" changeraient de date.

   Le noyau recoit donc deux liaisons qui masquent les globaux dans sa portee :
   `Date`, dont tout ce qui est local se calcule en Europe/Paris, et `Intl`,
   dont les formats de date prennent ce fuseau par defaut. Le temps absolu ne
   bouge pas : Date.now(), getTime(), toISOString() et les methodes UTC sont
   celles de Date. Les tests comparent les fichiers de l'app charges tels
   quels sous TZ=Europe/Paris (test/aide/reference-vm.mjs) au noyau sous
   d'autres fuseaux, et l'horloge elle-meme autour de minuit et des
   changements d'heure (test/fuseau.test.mjs). */

export const FUSEAU = 'Europe/Paris';

const DateNative = Date;
const IntlNatif = Intl;
const HEURE = 3600000;

const formatParties = new IntlNatif.DateTimeFormat('en-US', {
  timeZone: FUSEAU, hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric',
});

/* Decalage de Paris sur UTC, en minutes, a l'instant t. Paris change d'heure
   a une heure pile UTC : le decalage est constant sur chaque heure UTC, d'ou
   le cache par heure (le store appelle ces methodes des milliers de fois). */
const cacheDecalage = new Map();
export function decalageParis(t) {
  if (!Number.isFinite(t)) return 0;
  const h = Math.floor(t / HEURE);
  let d = cacheDecalage.get(h);
  if (d === undefined) {
    const p = {};
    for (const x of formatParties.formatToParts(new DateNative(h * HEURE))) p[x.type] = x.value;
    const mur = DateNative.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    d = Math.round((mur - h * HEURE) / 60000);
    if (cacheDecalage.size > 5000) cacheDecalage.clear();
    cacheDecalage.set(h, d);
  }
  return d;
}

/* Une heure "murale" de Paris vers l'instant UTC. Pour une heure qui existe
   deux fois (octobre), le premier instant ; pour une heure qui n'existe pas
   (mars), le decalage d'avant le changement, comme le fait le moteur. */
export function depuisHeureParis(a, m, j = 1, h = 0, mi = 0, s = 0, ms = 0) {
  const mur = DateNative.UTC(a, m, j, h, mi, s, ms);
  if (!Number.isFinite(mur)) return NaN;
  const avant = decalageParis(mur - 3 * HEURE);
  const apres = decalageParis(mur + 3 * HEURE);
  const essai = mur - avant * 60000;
  if (decalageParis(essai) === avant) return essai;
  const autre = mur - apres * 60000;
  if (decalageParis(autre) === apres) return autre;
  return essai;
}

/* Les champs muraux de Paris d'un instant, lus sur une date decalee. */
const mural = t => new DateNative(t + decalageParis(t) * 60000);

/* Les formes de chaine que le moteur lit en heure locale : la date-heure ISO
   sans decalage. Une date ISO seule se lit en UTC, une forme avec Z ou un
   decalage est absolue : le moteur les traite deja comme il faut. */
const ISO_LOCAL = /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/;

function lireChaine(s) {
  const m = ISO_LOCAL.exec(String(s).trim());
  if (m) {
    /* Le moteur refuse un mois 13 ou une minute 60 mais fait deborder un
       31 fevrier : sa validite decide, le calcul a l'heure de Paris suit. */
    if (!Number.isFinite(DateNative.parse(String(s).trim()))) return NaN;
    const ms = m[7] ? Math.floor(+(m[7] + '00').slice(0, 3)) : 0;
    return depuisHeureParis(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), ms);
  }
  const t = DateNative.parse(s);
  if (!Number.isFinite(t)) return NaN;
  /* Une forme non ISO sans fuseau explicite est locale pour le moteur. */
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(s).trim()) && !/(Z|GMT|UTC|[+-]\d{2}:?\d{2})\b/i.test(String(s))) {
    /* L'heure murale ecrite : lue comme UTC (le moteur accepte le suffixe),
       elle donne ses champs tels quels, puis se replace a Paris. A defaut,
       les champs locaux du processus, qui sont aussi ceux de la chaine. */
    const enUtc = DateNative.parse(String(s).trim() + ' UTC');
    const u = new DateNative(Number.isFinite(enUtc) ? enUtc : t);
    return Number.isFinite(enUtc)
      ? depuisHeureParis(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds(), u.getUTCMilliseconds())
      : depuisHeureParis(u.getFullYear(), u.getMonth(), u.getDate(), u.getHours(), u.getMinutes(), u.getSeconds(), u.getMilliseconds());
  }
  return t;
}

const avecFuseau = o => ({ timeZone: FUSEAU, ...(o || {}) });

/* L'HORLOGE FIGEE DES ECRITURES. Un changement se calcule deux fois : pour
   l'apercu, puis a la validation. Les deux calculs doivent rendre le meme
   etat, or le store tire ses identifiants de Date.now() et ses valeurs par
   defaut du jour courant. Pendant `avecHorlogeFigee(t, f)`, Date.now() et
   `new Date()` rendent `t` : le calcul de la validation rejoue l'instant de
   l'apercu. `f` est synchrone, et rien d'autre ne tourne dans l'isolat
   pendant qu'il s'execute ; l'horloge est rendue meme sur une exception. */
let instantFige = null;
export function avecHorlogeFigee(t, f) {
  if (!Number.isFinite(t)) throw new TypeError('instant invalide');
  const avant = instantFige;
  instantFige = t;
  try { return f(); } finally { instantFige = avant; }
}
export class DateParis extends DateNative {
  static now() { return instantFige ?? DateNative.now(); }
  constructor(...args) {
    if (args.length === 0) { if (instantFige === null) super(); else super(instantFige); }
    else if (args.length === 1) {
      const v = args[0];
      if (typeof v === 'string') super(lireChaine(v));
      else if (v instanceof DateNative) super(v.getTime());
      else super(v);
    } else {
      const [a, m, j = 1, h = 0, mi = 0, s = 0, ms = 0] = args.map(Number);
      const an = a >= 0 && a <= 99 ? 1900 + a : a;
      super(depuisHeureParis(an, m, j, h, mi, s, ms));
    }
  }
  static parse(s) { return lireChaine(s); }

  getFullYear() { return mural(this.getTime()).getUTCFullYear(); }
  getMonth() { return mural(this.getTime()).getUTCMonth(); }
  getDate() { return mural(this.getTime()).getUTCDate(); }
  getDay() { return mural(this.getTime()).getUTCDay(); }
  getHours() { return mural(this.getTime()).getUTCHours(); }
  getMinutes() { return mural(this.getTime()).getUTCMinutes(); }
  getSeconds() { return mural(this.getTime()).getUTCSeconds(); }
  getMilliseconds() { return mural(this.getTime()).getUTCMilliseconds(); }
  getTimezoneOffset() { return Number.isFinite(this.getTime()) ? -decalageParis(this.getTime()) : NaN; }

  /* Un mutateur local : lire les champs muraux, en changer, revenir a l'UTC. */
  #changer(f) {
    const t = this.getTime();
    if (!Number.isFinite(t)) return NaN;
    const u = mural(t);
    const c = [u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(),
               u.getUTCMinutes(), u.getUTCSeconds(), u.getUTCMilliseconds()];
    f(c);
    return this.setTime(depuisHeureParis(...c));
  }
  setFullYear(a, m, j) { return this.#changer(c => { c[0] = +a; if (m !== undefined) c[1] = +m; if (j !== undefined) c[2] = +j; }); }
  setMonth(m, j) { return this.#changer(c => { c[1] = +m; if (j !== undefined) c[2] = +j; }); }
  setDate(j) { return this.#changer(c => { c[2] = +j; }); }
  setHours(h, mi, s, ms) { return this.#changer(c => { c[3] = +h; if (mi !== undefined) c[4] = +mi; if (s !== undefined) c[5] = +s; if (ms !== undefined) c[6] = +ms; }); }
  setMinutes(mi, s, ms) { return this.#changer(c => { c[4] = +mi; if (s !== undefined) c[5] = +s; if (ms !== undefined) c[6] = +ms; }); }
  setSeconds(s, ms) { return this.#changer(c => { c[5] = +s; if (ms !== undefined) c[6] = +ms; }); }
  setMilliseconds(ms) { return this.#changer(c => { c[6] = +ms; }); }

  toLocaleString(l, o) { return DateNative.prototype.toLocaleString.call(this, l, avecFuseau(o)); }
  toLocaleDateString(l, o) { return DateNative.prototype.toLocaleDateString.call(this, l, avecFuseau(o)); }
  toLocaleTimeString(l, o) { return DateNative.prototype.toLocaleTimeString.call(this, l, avecFuseau(o)); }
}

/* `Intl` avec le fuseau de Paris par defaut pour les dates ; le reste (nombres,
   pluriels, tri) est celui du moteur. */
function DateTimeFormatParis(l, o) { return new IntlNatif.DateTimeFormat(l, avecFuseau(o)); }
DateTimeFormatParis.supportedLocalesOf = (...a) => IntlNatif.DateTimeFormat.supportedLocalesOf(...a);
DateTimeFormatParis.prototype = IntlNatif.DateTimeFormat.prototype;

export const IntlParis = Object.freeze(Object.create(IntlNatif, {
  DateTimeFormat: { value: DateTimeFormatParis, enumerable: false },
}));

/* La date du jour a Paris, au format AAAA-MM-JJ. */
export function aujourdhuiParis(maintenant = Date.now()) {
  const u = mural(maintenant);
  return `${u.getUTCFullYear()}-${String(u.getUTCMonth() + 1).padStart(2, '0')}-${String(u.getUTCDate()).padStart(2, '0')}`;
}
