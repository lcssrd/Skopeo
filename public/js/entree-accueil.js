/**
 * Script classique chargé dans <head> (avant le premier affichage) : l'entrée animée de
 * l'accueil se joue à chaque affichage de la page, retour compris. Au retour depuis un écran
 * de Skopéo, elle remplace la transition entre pages : les deux ensemble se contrarieraient
 * (le titre glisserait vers une carte encore invisible). Les styles de l'entrée sont dans
 * accueil.css (classe .entree). Le bloc garde ses variables hors de la portée globale.
 */
{
  const racine = document.documentElement;
  racine.classList.add('entree');

  // Retour par l'historique depuis le cache du navigateur : la page revient telle qu'on l'a
  // quittée, on relance l'entrée (le recalcul forcé la fait repartir de zéro).
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    racine.classList.remove('entree');
    void racine.offsetWidth;
    racine.classList.add('entree');
  });

  // page-transition.js, chargé avant, rattrape déjà les promesses de la transition annulée.
  window.addEventListener('pagereveal', (event) => {
    event.viewTransition?.skipTransition();
  });
}
