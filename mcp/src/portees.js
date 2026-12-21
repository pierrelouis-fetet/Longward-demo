/* Les deux portees du connecteur.

   La lecture est la portee d'origine : un jeton qui ne porte qu'elle garde
   exactement les outils d'avant. L'ecriture s'y ajoute, jamais seule : elle
   donne les outils qui calculent un changement et l'APPLIQUENT directement
   (sans page de validation), avec une sauvegarde avant chacun et
   une annulation possible (ecriture/changements.js). L'utilisateur la
   suspend ou la revoque sur /autorisations. */
export const PORTEE_LECTURE = 'longward.lecture';
export const PORTEE_ECRITURE = 'longward.ecriture';
export const PORTEES = [PORTEE_LECTURE, PORTEE_ECRITURE];
