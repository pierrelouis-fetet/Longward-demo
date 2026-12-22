/* Le marqueur d'un espace cree vide par le connecteur, tel que l'app le lit
   dans `cloudsync.js` de cet arbre. */
import fs from 'node:fs';
const source = fs.readFileSync(new URL('../../../assets/cloudsync.js', import.meta.url), 'utf8');
export const MARQUEUR_VIERGE = /creePar === '([^']+)'/.exec(source)?.[1];
