/** Accueil : saisie du code de synchronisation et choix de l'écran. */
import { isValidCode } from './shared/vitals.js';
import { storage } from './lib/storage.js';
import { byId } from './lib/ui.js';
import { initMenuSites } from './menu-sites.js';
import { initContact } from './contact.js';

const menuSites = document.querySelector('[data-menu-sites]');
if (menuSites) initMenuSites(menuSites);
initContact(byId('contact'));

const input = byId('sync-code');
const ok = byId('sync-ok');
const message = byId('sync-message');

function showError(text) {
  input.setAttribute('aria-invalid', 'true');
  message.textContent = text;
  input.focus();
}

function refresh() {
  const digits = input.value.replace(/\D/g, '').slice(0, 4);
  if (digits !== input.value) input.value = digits;
  ok.hidden = digits.length !== 4;
  if (digits.length === 4 || digits.length === 0) {
    input.removeAttribute('aria-invalid');
    message.textContent = '';
  }
}

input.value = storage.getCode() ?? '';
refresh();
const flash = storage.takeFlash();
if (flash) message.textContent = flash;

input.addEventListener('input', refresh);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') input.blur();
});

// Pilote : sans code, une nouvelle session est créée ; avec un code, on le reprend.
byId('go-pilot').addEventListener('click', (event) => {
  const code = input.value;
  if (code === '') {
    storage.clearCode();
  } else if (isValidCode(code)) {
    storage.setCode(code);
  } else {
    event.preventDefault();
    showError('Le code comporte 4 chiffres. Laissez le champ vide pour créer une nouvelle session.');
  }
});

// Scope et Dinamap : le code affiché sur le Pilote est obligatoire.
for (const id of ['go-scope', 'go-dinamap']) {
  byId(id).addEventListener('click', (event) => {
    const code = input.value;
    if (!isValidCode(code)) {
      event.preventDefault();
      showError('Saisissez le code à 4 chiffres affiché sur le Pilote.');
      return;
    }
    storage.setCode(code);
  });
}
