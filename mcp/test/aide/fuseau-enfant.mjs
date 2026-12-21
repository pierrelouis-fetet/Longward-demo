/* Execute la meme liste d'operations de date avec la Date native ou avec
   DateParis, et ecrit le resultat en JSON. Lance par fuseau.test.mjs avec
   differentes valeurs de TZ. */
import { DateParis, IntlParis } from '../../src/fuseau.js';

const variante = process.argv[2];
const D = variante === 'paris' ? DateParis : Date;
const I = variante === 'paris' ? IntlParis : Intl;
const r = [];
const noter = (nom, f) => { try { const v = f(); r.push([nom, v === undefined ? 'undefined' : Number.isNaN(v) ? 'NaN' : v]); } catch (e) { r.push([nom, 'ERREUR ' + e.constructor.name]); } };
const temps = d => (Number.isNaN(d.getTime()) ? 'NaN' : d.getTime());

const INSTANTS = [
  Date.UTC(2026, 0, 1, 0, 0), Date.UTC(2025, 11, 31, 22, 59, 59), Date.UTC(2025, 11, 31, 23, 0, 0),
  Date.UTC(2026, 2, 29, 0, 59, 59), Date.UTC(2026, 2, 29, 1, 0, 0), Date.UTC(2026, 9, 25, 0, 59, 59),
  Date.UTC(2026, 9, 25, 1, 0, 0), Date.UTC(2026, 9, 24, 23, 30), Date.UTC(2026, 1, 28, 23, 30),
  Date.UTC(2028, 1, 29, 12), Date.UTC(2026, 11, 31, 23, 30), Date.UTC(1999, 5, 15, 12), Date.UTC(2040, 6, 1, 10),
  Date.UTC(2026, 4, 31, 22, 15), Date.UTC(2026, 11, 20, 23, 5),
];
for (const t of INSTANTS) {
  const d = new D(t);
  for (const m of ['getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'getMilliseconds', 'getTimezoneOffset', 'toISOString']) {
    noter(`${t}.${m}`, () => d[m]());
  }
  noter(`${t}.toLocaleDateString`, () => d.toLocaleDateString('fr-FR'));
  noter(`${t}.toLocaleDateString.court`, () => d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }));
  noter(`${t}.toLocaleDateString.en`, () => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
  noter(`${t}.toLocaleTimeString`, () => d.toLocaleTimeString('fr-FR'));
  noter(`${t}.toLocaleString`, () => d.toLocaleString('fr-FR'));
  noter(`${t}.Intl`, () => new I.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short' }).format(d));
  noter(`${t}.IntlParts`, () => new I.DateTimeFormat('fr-FR', { month: 'long', day: 'numeric' }).formatToParts(d).map(p => p.value).join(''));
  noter(`${t}.IntlNombre`, () => new I.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(t / 1e9));
}

const CONSTRUCTEURS = [
  [2026, 2, 29, 2, 30], [2026, 9, 25, 2, 30], [2026, 0, 31], [2026, 1, 31], [2026, 12, 1], [2026, 0, 0],
  [2026, 0, 1, -1], [99, 0, 1], [2026, 5], [2026, 2, 29, 1, 59, 59, 999], [2026, 2, 29, 3, 0], [2026, 9, 25, 1, 59],
  [2026, 9, 25, 3, 0], [2026, 11, 31, 23, 59, 59, 999], [2027, 0, 1], [2026, 6, 14, 12, 0, 0, 500],
];
for (const a of CONSTRUCTEURS) noter(`new(${a.join(',')})`, () => temps(new D(...a)));

const CHAINES = [
  '2026-03-29T02:30:00', '2026-10-25T02:30:00', '2026-12-01T00:00:00', '2026-12-01T00:00', '2026-12-01T23:59:59.999',
  '2026-12-01', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00+05:00', '2026-12-01 10:00', 'Dec 1, 2026',
  'December 1, 2026 10:00:00', '2026-02-30', 'pas une date', '2026-06-01T00:00:00', '2026-01-31T00:00:00',
  '2026-10-25T01:30:00', '2026-03-29T00:00:00', '2026-12-31T12:00:00', '2025-12-31T23:59:59',
  '2027-13-01T00:00:00', '2027-00-10T00:00:00', '2027-02-31T00:00:00', '2027-04-31T00:00', '2027-01-01T24:00:00',
  '2027-01-01T24:30:00', '2027-01-01T25:00:00', '2027-01-01T23:60:00', '2027-01-01T10:00:61',
];
for (const s of CHAINES) {
  noter(`new("${s}")`, () => temps(new D(s)));
  noter(`parse("${s}")`, () => D.parse(s));
}

const MUTATIONS = [
  ['setMonth(1)', d => d.setMonth(1)], ['setDate(0)', d => d.setDate(0)], ['setDate(32)', d => d.setDate(32)],
  ['setFullYear(2027,1,29)', d => d.setFullYear(2027, 1, 29)], ['setHours(26)', d => d.setHours(26)],
  ['setMinutes(-1)', d => d.setMinutes(-1)], ['setMilliseconds(1500)', d => d.setMilliseconds(1500)],
  ['setSeconds(61)', d => d.setSeconds(61)], ['setMonth(2,29)+setHours(2,30)', d => { d.setMonth(2, 29); return d.setHours(2, 30); }],
  ['setMonth(9,25)+setHours(2,30)', d => { d.setMonth(9, 25); return d.setHours(2, 30); }],
  ['setMonth(11,31)+setDate(32)', d => { d.setMonth(11, 31); return d.setDate(32); }],
  ['setFullYear(2025)', d => d.setFullYear(2025)], ['setMonth(-1)', d => d.setMonth(-1)], ['setMonth(13)', d => d.setMonth(13)],
];
for (const [nom, f] of MUTATIONS) noter(`mut.${nom}`, () => { const d = new D(2026, 0, 31, 12); f(d); return temps(d); });

noter('UTC', () => D.UTC(2026, 0, 0));
noter('instanceof', () => new D() instanceof Date);
noter('offsetMaintenantType', () => typeof new D().getTimezoneOffset());
process.stdout.write(JSON.stringify(r));
