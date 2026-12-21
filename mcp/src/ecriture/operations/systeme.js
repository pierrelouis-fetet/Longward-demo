/* Les operations internes : annuler un changement applique, restaurer une
   sauvegarde. Elles ne sont pas des outils `prepare_<nom>` : l'IA les
   demande par prepare_undo_change et prepare_restore_backup, et elles
   passent par le meme apercu et la meme validation que les autres.

   Leur calcul a besoin de donnees rangees dans KV (les entrees du
   changement a defaire, le texte de la sauvegarde). Le hook asynchrone
   `completer` les lit avant le calcul, a l'apercu comme a la validation :
   ces donnees ne changent plus une fois ecrites, donc les deux calculs
   retrouvent le meme resultat. */

import { z, operation, exiger } from '../aides.js';
import { preparerNoyau } from '../../calculs.js';
import { appliquerInverse } from '../diff.js';
import { verifierAnnulation, lireSauvegarde } from '../changements.js';

export const OPERATIONS_SYSTEME = [

  operation({
    nom: '_annuler',
    interne: true,
    titre: 'Annuler un changement appliqué',
    ecran: 'Ctrl+Z de l’app (pile d’annulation)',
    source: 'app-01-socle.js (Store.undo)',
    description: 'Défait un changement appliqué par le connecteur, si ce qu’il a écrit est encore en place.',
    entree: z.object({ changement: z.string().regex(/^ch_[0-9a-f]{24}$/) }).strict(),
    async completer(env, args) {
      const rec = await verifierAnnulation(env, args.changement);
      return { entrees: rec.entrees, niveau: rec.niveau, resumes: rec.resumes };
    },
    executer(N, a, ctx) {
      const c = ctx.complement;
      exiger(c && Array.isArray(c.entrees), 'Changement à annuler introuvable.', 'reference');
      const r = appliquerInverse(N.Store.state, c.entrees);
      exiger(r.ok, `Annulation impossible : ces données ont été modifiées depuis (${(r.conflits || []).slice(0, 5).join(' ; ')}).`, 'conflit_annulation');
      return { resume: `Annulation de : ${(c.resumes || []).join(' ; ')}`, niveau: c.niveau };
    },
  }),

  operation({
    nom: '_restaurer',
    interne: true,
    titre: 'Restaurer une sauvegarde',
    ecran: 'Réglages › Sauvegardes › « Restaurer »',
    source: 'app-08-actions-donnees.js (restaurer une sauvegarde locale)',
    description: 'Remet l’état tel qu’il était dans une sauvegarde prise avant un changement du connecteur.',
    niveau: 'renforce',
    entree: z.object({ sauvegarde: z.string().max(80) }).strict(),
    async completer(env, args) {
      const texte = await lireSauvegarde(env, args.sauvegarde);
      exiger(texte, 'Sauvegarde introuvable ou expirée.', 'reference');
      let etat;
      try { etat = JSON.parse(texte); } catch { etat = null; }
      exiger(etat && typeof etat === 'object' && Array.isArray(etat.positions) && Array.isArray(etat.monthly), 'Sauvegarde illisible.', 'valeur');
      return { etat };
    },
    executer(N, a, ctx) {
      exiger(ctx.complement && ctx.complement.etat, 'Sauvegarde introuvable.', 'reference');
      preparerNoyau(N, ctx.complement.etat);
      return { resume: `Restauration de la sauvegarde ${a.sauvegarde}` };
    },
  }),
];
