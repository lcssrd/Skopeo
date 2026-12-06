/**
 * Script classique chargé dans <head> (avant le premier affichage) : l'entrée animée de
 * l'accueil ne se joue qu'à la première ouverture dans l'onglet. Si l'accueil arrive par la
 * transition entre pages (retour depuis un écran de Skopéo), c'est elle qui anime : l'entrée
 * ne s'y ajoute pas. Les styles de l'entrée sont dans accueil.css (classe .entree).
 * Le bloc garde ses variables hors de la portée globale.
 */
{
  let dejaVue = false;
  try {
    dejaVue = sessionStorage.getItem('skopeo-entree') === '1';
    sessionStorage.setItem('skopeo-entree', '1');
  } catch {
    // Stockage indisponible : on ne sait pas si l'entrée a déjà été vue, elle se joue.
  }
  if (!dejaVue) {
    document.documentElement.classList.add('entree');
    window.addEventListener(
      'pagereveal',
      (event) => {
        if (event.viewTransition) document.documentElement.classList.remove('entree');
      },
      { once: true },
    );
  }
}
