/** « Contacter le créateur » : ouvre et ferme la fenêtre à la carte de visite (voir contact.css). */
export function initContact(dialog) {
  for (const button of document.querySelectorAll('[data-contact]')) {
    button.addEventListener('click', () => dialog.showModal());
  }
  dialog.querySelector('[data-contact-fermer]').addEventListener('click', () => dialog.close());
}
