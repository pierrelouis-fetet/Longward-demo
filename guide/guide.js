'use strict';
/* Le guide marche sans ce fichier : il ajoute le lien de cette instance et les
   boutons qui copient. La politique de securite refuse tout script en ligne,
   d'ou un fichier a part, servi sans session comme les pages du guide. */
(() => {
  const par = id => document.getElementById(id);
  for (const bouton of document.querySelectorAll('button[data-copie]')) {
    const libelle = bouton.textContent;
    const dire = (texte, duree) => {
      bouton.textContent = texte;
      setTimeout(() => { bouton.textContent = libelle; }, duree);
    };
    bouton.hidden = false;
    bouton.addEventListener('click', async () => {
      const source = par(bouton.dataset.copie);
      try {
        await navigator.clipboard.writeText(source.textContent.trim());
        dire(bouton.dataset.fait, 2000);
      } catch {
        /* Sans acces au presse-papiers, le texte se selectionne et le bouton
           le dit : rien n'est copie, il reste un geste a faire. */
        getSelection().selectAllChildren(source);
        dire(bouton.dataset.secours, 5000);
      }
    });
  }
  fetch('/api/connecteur').then(r => (r.ok ? r.json() : null)).then(d => {
    if (!d || typeof d.adresse !== 'string') return;
    par('adresse').textContent = d.adresse;
    par('avecLien').hidden = false;
    par('sansLien').hidden = true;
  }).catch(() => { /* la phrase qui renvoie a l'invitation reste affichee */ });
})();
