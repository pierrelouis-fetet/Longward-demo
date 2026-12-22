/* Les outils d'ecriture du connecteur, sous la portee `longward.ecriture`.

   L'IA APPLIQUE ELLE-MEME, sans page de validation : une fois l'ecriture
   accordee au consentement, elle fait ce qu'on lui demande. Chaque `prepare_<operation>`
   calcule le changement sur une copie de l'etat et enregistre un apercu
   (avant, apres, effets sur les totaux) ; `apply_change`, ou `apply_now`,
   l'applique : revision controlee, sauvegarde avant, journal, annulation
   possible (changements.js). L'utilisateur garde la main par la portee
   d'ecriture accordee au consentement, la suspension et la revocation
   (/autorisations).

   Les operations sont typees une a une (src/ecriture/operations) et
   reprennent les regles du code de l'app : memes fonctions du store, memes
   controles de bornes, de dates, de references. Pas de requete libre, pas de
   remplacement brut de l'etat, pas d'acces aux secrets ; aucune operation
   ne contacte une banque ou un courtier.

   L'IA ne voit jamais les notes des comptes, des etablissements et des
   credits, ni la date de naissance, ni les references d'ordre, ni les noms
   des personnes du partage : ces champs sont masques a toute profondeur
   dans ce qu'elle recoit, et les personnes n'y paraissent que sous un alias
   opaque (ecriture/masque.js). */

import * as z from 'zod';
import { ErreurEtat, lireEtat, estDemonstration, AVERTISSEMENT_DEMONSTRATION } from './etat.js';
import { noyauPour } from './calculs.js';
import { OPERATIONS_PUBLIQUES, REGISTRE } from './ecriture/registre.js';
import {
  preparer, appliquer, reparer, statut, journal, listerSauvegardes, refuser, vuePublique, ErreurOperation, idValide, MAX_OPERATIONS,
} from './ecriture/changements.js';
import { PORTEE_ECRITURE } from './portees.js';
import { cartePersonnes, traduireArguments } from './ecriture/masque.js';

export { PORTEE_ECRITURE };

const IdChangement = z.string().regex(/^ch_[0-9a-f]{24}$/, 'identifiant de changement ch_…');
const CleIdempotence = z.string().min(8).max(120)
  .describe('clé unique de cette demande, réutilisée telle quelle en cas de nouvel essai : le même changement est rendu, sans doublon ; obligatoire avec apply_now');
const ApplyNow = z.boolean().default(false)
  .describe('applique aussitôt (application directe), avec une idempotency_key : sauvegarde prise avant, entrée au journal, annulation possible par prepare_undo_change');
const champsCommuns = {
  idempotency_key: CleIdempotence.optional(),
  add_to_change: IdChangement.optional().describe('complète un aperçu encore en attente, si les données n’ont pas bougé depuis : le tout s’applique en une fois'),
  apply_now: ApplyNow,
};
const RESULTATS_APPLICATION = ['applique', 'deja_applique', 'conflit', 'perime', 'expire', 'statut', 'suspendu', 'incertain', 'introuvable'];

/* --- la sortie commune ------------------------------------------------ */

const Valeur = z.unknown();
const Ligne = z.object({
  objet: z.string(), champ: z.string().nullable(), nature: z.enum(['ajout', 'suppression', 'modification', 'ordre']),
  avant: Valeur, apres: Valeur,
}).strict();
const Paire = z.object({ avant: z.number().nullable(), apres: z.number().nullable() }).strict();
const SortieChangement = z.object({
  change_id: IdChangement,
  statut: z.enum(['en_attente', 'applique', 'refuse', 'expire', 'perime', 'remplace', 'incertain'])
    .describe('incertain : l’application a été interrompue ; l’utilisateur vérifie dans l’app si le changement y figure'),
  niveau: z.enum(['simple', 'renforce']).describe('renforce : suppression définitive, remplacement ou opération en masse ; à n’appliquer que si l’utilisateur l’a demandé'),
  cree_le: z.string(), expire_le: z.string(),
  resume: z.array(z.string()),
  identifiants_crees: z.array(z.record(z.string(), z.string())).describe('identifiants des objets que ce changement crée, connus dès l’aperçu et identiques une fois appliqué'),
  changements: z.array(Ligne), changements_omis: z.number().int(),
  effets: z.object({
    devise: z.string(), patrimoine_net: Paire, patrimoine_brut: Paire, dettes: Paire, financier: Paire,
    comptes: z.array(z.object({ compte: z.string(), id: z.string(), valeur: Paire }).strict()),
    mois_de_depenses: z.array(z.object({ mois: z.string(), total: Paire }).strict()),
  }).strict(),
  revision_base: z.string(),
  migration_app: z.object({ n: z.number().int(), chemins: z.array(z.string()), explication: z.string() }).strict().optional(),
  avertissement_demonstration: z.string().optional().describe('présent si l’espace vient du jeu de démonstration, ou si ce changement l’y ramène : à dire à l’utilisateur'),
  consigne: z.string().optional(), lien_proprietaire: z.string().optional().describe('page où l’utilisateur voit ce changement en détail'),
  application: z.enum(RESULTATS_APPLICATION).optional().describe('issue de l’application demandée par cet appel : applique, deja_applique, ou refus (conflit, perime : prépare de nouveau ; suspendu : écritures suspendues par l’utilisateur ; incertain : vérifie avec get_change_status)'),
  applique_le: z.string().optional(), revision_apres: z.string().optional(),
  remplace_par: z.string().optional(), annule_par: z.string().optional(), motif: z.string().optional(),
  rejoue: z.boolean().optional().describe('vrai si la clé d’idempotence avait déjà servi : rien n’a été recalculé'),
}).strict();

/* --- les erreurs -------------------------------------------------------- */

export class ErreurOutil extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function messageZod(e) {
  return (e.issues || []).slice(0, 8).map(i => `${(i.path || []).join('.') || 'arguments'} : ${i.message}`).join(' ; ');
}

/* --- les outils ---------------------------------------------------------- */

const OUTILS = [];

/* Un outil `prepare_<operation>` par operation publique. */
for (const def of OPERATIONS_PUBLIQUES) {
  OUTILS.push({
    nom: `prepare_${def.nom}`,
    titre: def.titre,
    description: `${def.description}\n\nÉcran de l’app : ${def.ecran}.\nCalcule le changement et rend un aperçu exact ; apply_now: true l’applique aussitôt (sinon apply_change).${def.niveau === 'renforce' ? ' Opération destructive (niveau renforcé).' : ''}`,
    entree: z.object({ ...def.entree.shape, ...champsCommuns }).strict(),
    sortie: SortieChangement,
    async executer(env, args, client) {
      const { idempotency_key, add_to_change, apply_now, ...reste } = args;
      return preparerVue(env, [{ nom: def.nom, args: reste }], { idempotency_key, add_to_change, apply_now, client });
    },
  });
}

const OperationDeLot = z.object({
  operation: z.string().max(60).describe('nom de l’opération, sans le préfixe prepare_ (ex. set_cash_balance)'),
  arguments: z.record(z.string(), z.unknown()).default({}),
}).strict();

OUTILS.push({
  nom: 'prepare_batch',
  titre: 'Plusieurs opérations en un changement',
  description: 'Réunit plusieurs opérations (les mêmes que les outils prepare_<opération>, sans leur préfixe) en un seul changement atomique : un aperçu, une application, tout ou rien. Au-delà de 20 opérations, niveau renforcé.',
  entree: z.object({ operations: z.array(OperationDeLot).min(1).max(MAX_OPERATIONS), ...champsCommuns }).strict(),
  sortie: SortieChangement,
  async executer(env, args, client) {
    const ops = args.operations.map((o, i) => {
      const def = REGISTRE.get(o.operation);
      if (!def || def.interne) throw new ErreurOutil(`Opération n°${i + 1} inconnue : ${o.operation}.`, 'inconnue');
      const r = def.entree.safeParse(o.arguments);
      if (!r.success) throw new ErreurOutil(`Opération n°${i + 1} (${o.operation}) : ${messageZod(r.error)}`, 'arguments');
      return { nom: def.nom, args: r.data };
    });
    return preparerVue(env, ops, { idempotency_key: args.idempotency_key, add_to_change: args.add_to_change, apply_now: args.apply_now, client, lot: ops.length > 20 });
  },
});

OUTILS.push({
  nom: 'prepare_undo_change',
  titre: 'Annuler un changement appliqué',
  description: 'Prépare l’annulation d’un changement déjà appliqué par ce connecteur, si ce qu’il a écrit est encore en place (apply_now: true l’applique aussitôt). Sinon, prepare_restore_backup reste possible.',
  entree: z.object({ change_id: IdChangement, idempotency_key: CleIdempotence.optional(), apply_now: ApplyNow }).strict(),
  sortie: SortieChangement,
  async executer(env, args, client) {
    return preparerVue(env, [{ nom: '_annuler', args: { changement: args.change_id } }], { idempotency_key: args.idempotency_key, apply_now: args.apply_now, client });
  },
});

OUTILS.push({
  nom: 'prepare_restore_backup',
  titre: 'Restaurer une sauvegarde',
  description: 'Prépare la restauration d’une sauvegarde prise avant un changement (list_backups) : l’état revient tel qu’il était (apply_now: true l’applique aussitôt). Niveau renforcé ; l’état remplacé est lui-même sauvegardé.',
  entree: z.object({ backup_id: z.string().max(80), idempotency_key: CleIdempotence.optional(), apply_now: ApplyNow }).strict(),
  sortie: SortieChangement,
  async executer(env, args, client) {
    return preparerVue(env, [{ nom: '_restaurer', args: { sauvegarde: args.backup_id } }], { idempotency_key: args.idempotency_key, apply_now: args.apply_now, client });
  },
});

OUTILS.push({
  nom: 'apply_change',
  titre: 'Appliquer un changement préparé',
  description: 'Applique un changement préparé par ce même assistant et encore en attente. La révision des données est contrôlée (si elles ont changé depuis l’aperçu : statut perime, prépare de nouveau), une sauvegarde est prise juste avant, le changement entre au journal et s’annule par prepare_undo_change. Rejouer cet appel n’applique jamais deux fois.',
  entree: z.object({ change_id: IdChangement }).strict(),
  sortie: SortieChangement,
  async executer(env, args, client) {
    const { rec, resultat } = await appliquer(env, REGISTRE, args.change_id, { client: client || null });
    if (!rec) throw new ErreurOutil('Changement introuvable ou expiré.', 'introuvable');
    return { ...(await vuePublique(env, rec, origine(env))), application: resultat };
  },
});

OUTILS.push({
  nom: 'get_change_status',
  titre: 'État d’un changement',
  description: 'Dit où en est un changement : en attente (pas encore appliqué), appliqué, abandonné, expiré, périmé (les données ont changé : en préparer un nouveau), remplacé ou incertain (application interrompue : vérifier dans l’app).',
  lecture: true,
  entree: z.object({ change_id: IdChangement }).strict(),
  sortie: SortieChangement,
  async executer(env, args) {
    /* Un changement en place mais pas finalise (panne) : le journal et les
       marqueurs se completent ici aussi, sans jamais ecrire l'etat. */
    await reparer(env, args.change_id).catch(() => {});
    const rec = await statut(env, args.change_id);
    if (!rec) throw new ErreurOutil('Changement introuvable ou expiré.', 'introuvable');
    return vuePublique(env, rec, origine(env));
  },
});

OUTILS.push({
  nom: 'list_changes',
  titre: 'Journal des changements',
  description: 'Les derniers changements appliqués par ce connecteur, du plus récent au plus ancien (90 jours au plus).',
  lecture: true,
  entree: z.object({ limite: z.number().int().min(1).max(100).default(20) }).strict(),
  sortie: z.object({
    changements: z.array(z.object({
      change_id: z.string(), applique_le: z.string().nullable(), niveau: z.string(), resume: z.array(z.string()),
      annule_par: z.string().nullable(), sauvegarde: z.string().nullable().describe('identifiant de la sauvegarde prise juste avant'),
    }).strict()),
  }).strict(),
  async executer(env, args) {
    const l = await journal(env, args.limite);
    return {
      changements: l.map(r => ({
        change_id: r.id, applique_le: r.appliqueLe ? new Date(r.appliqueLe).toISOString() : null, niveau: r.niveau,
        resume: r.resumes, annule_par: r.annulePar || null, sauvegarde: r.sauvegarde ? r.sauvegarde.split(':backup:mcp:')[1] || null : null,
      })),
    };
  },
});

OUTILS.push({
  nom: 'cancel_change',
  titre: 'Abandonner un aperçu',
  description: 'Abandonne un aperçu encore en attente : il ne pourra plus être appliqué. Ne touche pas aux données.',
  entree: z.object({ change_id: IdChangement }).strict(),
  sortie: SortieChangement,
  async executer(env, args, client) {
    const rec = await refuser(env, args.change_id, 'Abandonné à la demande de l’assistant.', { client: client || null });
    if (!rec) throw new ErreurOutil('Changement introuvable ou expiré.', 'introuvable');
    return vuePublique(env, rec, origine(env));
  },
});

OUTILS.push({
  nom: 'list_backups',
  titre: 'Sauvegardes restaurables',
  description: 'Les sauvegardes prises automatiquement avant chaque tentative d’application d’un changement de ce connecteur (90 jours), classées par date de préparation du changement, de la plus récente à la plus ancienne. `statut_changement` dit si ce changement a été appliqué : la sauvegarde d’avant la dernière modification effective est la première dont le statut vaut « applique », à condition qu’aucune plus récente n’ait un statut inconnu (null) ou « incertain » ; sinon, la dernière modification n’est pas certaine : relis (get_change_status, list_changes) avant de restaurer. Une sauvegarde d’un changement non appliqué (suspendu, abandonné) est l’état de ce moment-là, restaurable aussi.',
  lecture: true,
  entree: z.object({ limite: z.number().int().min(1).max(100).default(30) }).strict(),
  sortie: z.object({ sauvegardes: z.array(z.object({ backup_id: z.string(), prise_le: z.string().nullable(), avant_changement: z.string().nullable(), statut_changement: z.string().nullable() }).strict()) }).strict(),
  async executer(env, args) {
    const l = await listerSauvegardes(env, args.limite);
    return { sauvegardes: l.map(s => ({ backup_id: s.id, prise_le: s.at ? new Date(s.at).toISOString() : null, avant_changement: s.changement, statut_changement: s.statutChangement })) };
  },
});

/* Les identifiants et rangs dont les operations ont besoin, sans montant
   superflu ni texte sensible. */
OUTILS.push({
  nom: 'list_editable_objects',
  titre: 'Objets modifiables',
  description: 'Les identifiants et rangs à passer aux outils prepare_* : comptes (parts de cash par usage, lignes), établissements et crédits, titres, ventes, achats, catégories, revenus et charges fixes (rang + libellé), personnes du partage, flux exceptionnels, relevés, mois de dépenses, cibles, sociétés et rapprochements proposés, types de compte, comptes clos, alertes masquées, cartes des pages. Les montants se lisent avec les outils get_*.',
  lecture: true,
  entree: z.object({}).strict(),
  sortie: z.object({ revision: z.string(), avertissement_demonstration: z.string().optional(), objets: z.record(z.string(), z.unknown()) }).strict(),
  async executer(env) {
    const lu = await lireEtat(env);
    const N = noyauPour(lu.etat);
    const { versAlias } = await cartePersonnes(env, N.contributors().map(g => g.id));
    return {
      revision: lu.revision, ...(estDemonstration(lu.etat) ? { avertissement_demonstration: AVERTISSEMENT_DEMONSTRATION } : {}),
      objets: objetsModifiables(N, versAlias),
    };
  },
});

/* Les personnes du partage n'y paraissent que sous leur alias (masque.js). */
export function objetsModifiables(N, versAlias = new Map()) {
  const st = N.Store.state;
  const nomCompte = c => { try { return N.nomCompteV2(c); } catch { return c.libelle || c.id; } };
  return {
    comptes: (st.comptes || []).map(c => ({
      id: c.id, nom: nomCompte(c), type: c.type, statut: c.statut || 'ouvert', etablissement_id: c.etabId || null,
      parts_cash: (c.cash || []).map(p => ({ affectation: p.affectation })),
      lignes: (c.lignes || []).map(l => ({ id: l.id, libelle: l.libelle || null, classe: l.classe || null, statut: l.statut || null })),
    })),
    comptes_clos: (() => { try { return N.comptesAnciens().clos.map(x => ({ id: x.id, nom: x.label || x.id })); } catch { return []; } })(),
    alertes_masquees: (() => { try { return N.notifsMasquees().filter(c => typeof c === 'string').slice(0, 100); } catch { return []; } })(),
    cartes: (() => {
      try {
        const vue = d => ({ ordre: d.ordre, masquees: d.masquees, par_defaut: d.parDefaut });
        return { apercu: vue(N.dispositionApercu()), marches: vue(N.dispositionMarches()) };
      } catch { return {}; }
    })(),
    etablissements: (st.etabs || []).map(e => ({
      id: e.id, nom: e.nom || null, credits: (e.dettes || []).map(d => ({ id: d.id, libelle: d.libelle || null, bien_id: d.bienId || null })),
    })),
    titres: (st.positions || []).map(p => ({ id: p.id, nom: p.name, compte_id: p.account, classe: p.assetClass, role: p.role, saisie_manuelle: !!p.manual })),
    ventes: (st.sales || []).map(v => ({ id: v.id, date: v.date, nom: v.name, pour_memoire: !!v.declaree })),
    achats: (st.purchases || []).map(a => ({ id: a.id, date: a.date, nom: a.name })),
    categories: N.expenseCategories().map(c => ({ nom: c, retiree: N.categorieRetiree(c) })),
    revenus: (st.budget?.income || []).map((r, rang) => ({ rang, libelle: r.label })),
    charges_fixes: (st.budget?.fixedCharges || []).map((c, rang) => ({ rang, libelle: c.label, credit_id: c.creditId || null, bien_id: c.bienId || null })),
    personnes_du_partage: N.contributors().map(g => ({ id: versAlias.get(g.id) || 'pers_inconnue' })),
    flux_exceptionnels: (N.APPORTS() || []).map(a => ({ id: a.id, date: a.date, libelle: a.libelle })),
    releves: (st.monthly || []).map(r => r.date),
    mois_de_depenses: (st.budget?.expenses || []).map(r => String(r.month).slice(0, 7)),
    cibles: {
      classes: Object.fromEntries(Object.entries(st.targets?.classes || {}).map(([k, v]) => [k, v !== null && typeof v === 'object' ? 'decoupee' : 'simple'])),
      exclues: st.targets?.exclues || [],
      modeles: N.MODELES_CIBLES.map(m => m.id),
    },
    societes: N.societesDeclarees().map(s => ({ id: s.id, nom: s.nom })),
    rapprochements_proposes: (() => {
      try { return N.suggestionsRapprochement().map(({ a, b }) => ({ entite_a: a.cle, entite_b: b.cle, libelles: [...a.participations, ...b.participations].map(p => p.libelle).slice(0, 6) })); }
      catch { return []; }
    })(),
    types_de_compte: N.typesCompteChoix().map(t => ({ id: t.id, libelle: t.label })),
  };
}

/* --- l'execution ----------------------------------------------------------- */

const origine = env => `https://${env.HOTE_CANONIQUE}`;

/* Les alias des personnes du partage (pers_…), traduits en identifiants
   avant tout calcul : seules les operations qui en portent lisent l'etat
   pour cela. */
async function traduirePersonnes(env, operations) {
  const porte = o => o.args && (typeof o.args.personne_id === 'string' || (o.args.parts && typeof o.args.parts === 'object'));
  if (!operations.some(porte)) return operations;
  const lu = await lireEtat(env);
  /* Les personnes telles que l'app les lit (apres migration), comme
     list_editable_objects. */
  const ids = noyauPour(lu.etat).contributors().map(g => g && g.id).filter(x => typeof x === 'string');
  const { versId } = await cartePersonnes(env, ids);
  return operations.map(o => (porte(o) ? { ...o, args: traduireArguments(o.args, versId) } : o));
}

async function preparerVue(env, operations, { idempotency_key, add_to_change, apply_now = false, client, lot = false }) {
  /* Sans cle, un nouvel essai apres une reponse perdue appliquerait deux
     fois : l'application directe exige la sienne. */
  if (apply_now && !idempotency_key) {
    throw new ErreurOutil('apply_now demande une idempotency_key (la même si tu réessaies) : sans elle, un nouvel essai appliquerait deux fois. Ajoute-la, ou prépare sans apply_now puis appelle apply_change.', 'arguments');
  }
  const { rec, rejoue } = await preparer(env, REGISTRE, {
    operations, traduire: ops => traduirePersonnes(env, ops),
    cleIdempotence: idempotency_key || null, ajouterA: add_to_change || null, client: client || null, niveauMin: lot ? 'renforce' : 'simple',
  });
  /* Application directe : sur le changement tout juste calcule (ou rejoue
     par la cle d'idempotence : deja applique, il le reste). */
  if (apply_now && ['en_attente', 'applique', 'incertain'].includes(rec.statut)) {
    let r, resultat;
    try { ({ rec: r, resultat } = await appliquer(env, REGISTRE, rec.id, { client: client || null, attendu: rec.revisionCible })); }
    catch (e) {
      /* Le changement est enregistre : son identifiant accompagne toujours
         l'erreur. Un refus connu n'a rien ecrit ; une erreur technique peut
         survenir apres l'ecriture de l'etat : son issue est incertaine. */
      if (e instanceof ErreurOperation && e.code !== 'indisponible') throw new ErreurOutil(`${e.message} (change_id ${rec.id})`, e.code);
      throw new ErreurOutil(`Application interrompue, issue incertaine : vérifie avec get_change_status (change_id ${rec.id}) avant de réessayer avec la même idempotency_key.`, 'incertain');
    }
    const v = await vuePublique(env, r || rec, origine(env));
    if (rejoue) v.rejoue = true;
    return { ...v, application: resultat };
  }
  const v = await vuePublique(env, rec, origine(env));
  if (rejoue) v.rejoue = true;
  return v;
}

export const OUTILS_ECRITURE = OUTILS;

export async function executerEcriture(nom, args, env, client) {
  const o = OUTILS.find(x => x.nom === nom);
  if (!o) throw new ErreurOutil('Outil inconnu.', 'inconnue');
  /* Le SDK valide deja l'entree par le schema de l'outil ; revalider ici
     garde la meme regle pour tout appel, quel qu'en soit le chemin. */
  const r = o.entree.safeParse(args ?? {});
  if (!r.success) throw new ErreurOutil(messageZod(r.error), 'arguments');
  return o.executer(env, r.data, client);
}

/* Le message rendu a l'IA pour une erreur : celui de l'operation (il ne
   contient que ce que la demande portait), sinon un texte fixe. */
export function messageErreur(e) {
  if (e instanceof ErreurOperation || e instanceof ErreurOutil) return { code: e.code || 'operation', message: e.message };
  if (e instanceof ErreurEtat) return { code: e.code, message: e.message };
  if (e && e.name === 'ZodError') return { code: 'arguments', message: messageZod(e) };
  return { code: 'calcul', message: 'Opération impossible : l’état Longward n’a pas pu être lu, calculé ou écrit. Vérifie avec get_change_status avant de réessayer.' };
}

export { idValide };
