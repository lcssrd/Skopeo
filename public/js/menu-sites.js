/**
 * Menus de la barre et du pied de page, « Aussi sur Eidos-Simul » et « Contacter le créateur », comme sur les autres sites :
 * le bouton ouvre et ferme le panneau ; un clic en dehors, la touche Échap ou le focus qui
 * quitte le menu le referment. L'apparence découle de aria-expanded (voir barre.css).
 */
function initMenuSites(menu) {
  const button = menu.querySelector('[aria-controls]');
  if (!button) return;

  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
  const setOpen = (open) => button.setAttribute('aria-expanded', String(open));

  button.addEventListener('click', () => setOpen(!isOpen()));

  document.addEventListener('click', (event) => {
    if (isOpen() && !menu.contains(event.target)) setOpen(false);
  });

  // Échap ferme le menu et rend le focus au bouton
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });

  // Le focus qui quitte le menu (touche Tab) le referme
  menu.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    if (next && !menu.contains(next)) setOpen(false);
  });
}

document.querySelectorAll('[data-menu-sites]').forEach(initMenuSites);
