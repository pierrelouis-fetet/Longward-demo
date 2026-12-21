/* Le registre des operations d'ecriture : nom -> definition. */

import { OPERATIONS_COMPTES } from './operations/comptes.js';
import { OPERATIONS_MARCHES } from './operations/marches.js';
import { OPERATIONS_BUDGET } from './operations/budget.js';
import { OPERATIONS_REGLAGES } from './operations/reglages.js';
import { OPERATIONS_SYSTEME } from './operations/systeme.js';

export const TOUTES_OPERATIONS = [
  ...OPERATIONS_COMPTES, ...OPERATIONS_MARCHES, ...OPERATIONS_BUDGET, ...OPERATIONS_REGLAGES, ...OPERATIONS_SYSTEME,
];

export function creerRegistre(liste = TOUTES_OPERATIONS) {
  const r = new Map();
  for (const def of liste) {
    if (r.has(def.nom)) throw new Error(`opération en double : ${def.nom}`);
    r.set(def.nom, def);
  }
  return r;
}

export const REGISTRE = creerRegistre();

/* Les operations que l'IA peut demander directement (prepare_<nom>,
   prepare_batch) : toutes sauf les internes. */
export const OPERATIONS_PUBLIQUES = TOUTES_OPERATIONS.filter(d => !d.interne);
