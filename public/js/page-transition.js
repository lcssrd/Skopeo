/**
 * Script classique chargé dans <head> (avant le premier affichage) : la
 * transition animée entre pages est un bonus. Si le navigateur l'annule
 * (onglet masqué, navigation rapide), on évite une erreur non gérée.
 */
for (const type of ['pageswap', 'pagereveal']) {
  window.addEventListener(type, (event) => {
    const transition = event.viewTransition;
    if (!transition) return;
    const ignore = () => {};
    transition.ready?.catch(ignore);
    transition.finished?.catch(ignore);
    transition.updateCallbackDone?.catch(ignore);
  });
}
