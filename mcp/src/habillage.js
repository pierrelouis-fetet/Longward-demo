/* L'habillage des pages du connecteur : les couleurs de la page de connexion
   de l'app (`AUTH_STYLE`, dans `_worker.js`), pour qu'on reconnaisse Longward
   au moment ou il demande une adresse et un accord.

   Tout tient dans la page : le logo est un trace, et la politique de contenu
   (`default-src 'none'`) n'a rien a ouvrir. Aucun script : une adresse a
   copier se selectionne d'un clic (`user-select`). */

export const STYLE = ':root{color-scheme:dark}*{box-sizing:border-box}'
  + 'body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;min-height:100dvh;padding:24px 16px;color:#ECEADF;background:#08080A radial-gradient(60em 40em at 20% -10%,rgba(126,77,255,.16),transparent 60%) no-repeat}'
  + 'main{width:min(27rem,100%);margin:0 auto;background:#121216;border:1px solid #292930;border-radius:18px;padding:24px}body.large main{width:min(56rem,100%)}'
  + '.marque{display:flex;align-items:center;gap:10px;font-weight:650;margin-bottom:18px}.marque svg{flex:none}'
  + 'h1{font-size:1.35rem;line-height:1.25;margin:0 0 .5rem}h2{font-size:1.05rem;margin:1.75rem 0 .5rem}p{margin:.6rem 0;color:#c3c1c9}'
  + 'a{color:#bd9cff}ul,ol{padding-left:1.2rem;color:#c3c1c9}.petit{font-size:.82rem;color:#a3a1ab}'
  + '.prudence,.renforce,.ok{padding:.7rem .9rem;border-radius:11px;border:1px solid;font-size:.92rem}'
  + '.prudence{background:#2a2210;border-color:#54441b;color:#f1dca6}.renforce{background:#2d1518;border-color:#6b2a31;color:#ffc4c4}.ok{background:#11281b;border-color:#24573a;color:#b9ebcb}'
  + 'form{margin:1rem 0 0}label{display:block;font-size:.85rem;margin-bottom:.4rem}'
  + 'input.champ{width:100%;font:inherit;padding:.75rem .85rem;border-radius:11px;border:1px solid #45454f;background:#0e0e12;color:#fff}'
  + 'button,a.bouton{font:inherit;display:inline-block;padding:.7rem 1rem;border-radius:11px;border:1px solid #45454f;background:#1b1b22;color:#ECEADF;cursor:pointer;text-decoration:none}'
  + 'button.oui,a.bouton.oui{background:#7446f0;border-color:#7446f0;color:#fff;font-weight:650}'
  + '.colonne button,.choix button{display:block;width:100%;margin-top:.75rem}'
  + '.choix button.droit{text-align:left;border-color:#5b459f}.droit b,.droit span{display:block}.droit em{font-style:normal;font-weight:500;font-size:.8rem;color:#bfa6ff}.droit span{font-size:.86rem;color:#c3c1c9;margin-top:.2rem}'
  + 'a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid #bd9cff;outline-offset:2px}'
  + 'details{border-top:1px solid #292930;padding:.7rem 0 .2rem;margin-top:.7rem;font-size:.92rem}summary{cursor:pointer;color:#cdb8ff}'
  + 'code{font:.85rem/1.45 ui-monospace,Consolas,monospace;word-break:break-all;color:#ECEADF}'
  + 'code.adresse{display:block;padding:.75rem .85rem;border-radius:11px;border:1px solid #45454f;background:#0e0e12;-webkit-user-select:all;user-select:all}'
  + 'table{border-collapse:collapse;width:100%;font-size:.9rem;margin:1rem 0}td,th{border-bottom:1px solid #292930;padding:.4rem;text-align:left;vertical-align:top}'
  + '.acces{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem 1rem;border-bottom:1px solid #292930;padding:.7rem 0}.acces div{flex:1 1 14rem}.acces form{margin:0}';

const LOGO = '<svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lw" x1="0" y1="0" x2="1" y2="1">'
  + '<stop offset="0" stop-color="#8d5bff"/><stop offset=".55" stop-color="#7a2cff"/><stop offset="1" stop-color="#3f6bff"/></linearGradient></defs>'
  + '<rect width="64" height="64" rx="14" fill="#0c0c0f"/><path d="M22 18v23a4 4 0 0 0 4 4h16" fill="none" stroke="url(#lw)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export const habiller = corps => `<main><div class="marque">${LOGO}Longward</div>${corps}</main>`;
