/* L'erreur d'une operation d'ecriture : un refus explique, dont le message
   peut etre rendu tel quel a l'IA (il ne contient aucun montant de l'etat,
   seulement ce que la demande elle-meme portait). */
export class ErreurOperation extends Error {
  constructor(message, code = 'operation') { super(message); this.code = code; }
}

export const refuser = (message, code) => { throw new ErreurOperation(message, code); };
export const exiger = (condition, message, code) => { if (!condition) refuser(message, code); };
