/* Charge avant les tests (node --import) : ce que le runtime Workers fournit
   et que Node n'a pas.
   - les modules `cloudflare:*` (la bibliotheque OAuth et le SDK agents en
     importent des classes ; les tests n'en utilisent aucune) ;
   - le drapeau de compatibilite `global_fetch_strictly_public`, que la
     bibliotheque lit pour activer les documents CIMD. */
import { registerHooks } from 'node:module';

const BOUCHON = `
export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
export class RpcTarget {}
export class WorkflowEntrypoint {}
export class WorkflowEvent {}
export class EmailMessage {}
export const exports = {};
export const env = {};
`;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('cloudflare:')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(BOUCHON), shortCircuit: true };
    }
    return next(specifier, context);
  },
});

globalThis.Cloudflare = { compatibilityFlags: { global_fetch_strictly_public: true } };
