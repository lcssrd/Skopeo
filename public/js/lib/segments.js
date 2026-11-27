/**
 * Afficheur à 7 segments (moniteur Dinamap), construit en SVG sans injection de HTML.
 * Les segments éteints restent visibles en « fantôme », comme derrière la vitre
 * fumée d'un vrai appareil. Géométrie reprise du moniteur d'Aerosgnu.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

const SEGMENTS = Object.freeze({
  a: '8,4 32,4 27,10 13,10',
  b: '33,5 37,9 34,31 29,27 29,11',
  c: '34,37 37,41 33,63 29,57 29,41',
  d: '13,58 27,58 32,64 8,64',
  e: '11,41 11,57 7,63 3,41 6,37',
  f: '11,11 11,27 6,31 3,9 7,5',
  g: '8,34 12,30 28,30 32,34 28,38 12,38',
});

/** Segments allumés pour chaque caractère (chiffres et quelques lettres). */
const GLYPHS = Object.freeze({
  0: 'abcdef',
  1: 'bc',
  2: 'abdeg',
  3: 'abcdg',
  4: 'bcfg',
  5: 'acdfg',
  6: 'acdefg',
  7: 'abc',
  8: 'abcdefg',
  9: 'abcdfg',
  '-': 'g',
  ' ': '',
  O: 'abcdef',
  n: 'ceg',
  F: 'aefg',
});

export class SegmentDisplay {
  #digits = [];
  #text = null;

  /** `host` : élément qui reçoit les chiffres ; `digits` : nombre de positions. */
  constructor(host, { digits = 3, label = '' } = {}) {
    this.host = host;
    this.label = label;
    host.setAttribute('role', 'img');
    for (let i = 0; i < digits; i += 1) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'seg__digit');
      svg.setAttribute('viewBox', '0 0 42 70');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      const segments = {};
      for (const [name, points] of Object.entries(SEGMENTS)) {
        const polygon = document.createElementNS(SVG_NS, 'polygon');
        polygon.setAttribute('points', points);
        svg.append(polygon);
        segments[name] = polygon;
      }
      host.append(svg);
      this.#digits.push(segments);
    }
    this.set('');
  }

  /** Affiche `value`, calé à droite ; une chaîne vide éteint l'afficheur. */
  set(value, spoken = null) {
    const count = this.#digits.length;
    const text = String(value ?? '')
      .slice(-count)
      .padStart(count, ' ');
    if (text === this.#text) return;
    this.#text = text;
    [...text].forEach((char, index) => {
      const lit = GLYPHS[char] ?? '';
      for (const [name, polygon] of Object.entries(this.#digits[index])) {
        polygon.classList.toggle('on', lit.includes(name));
      }
    });
    const shown = text.trim();
    const words = spoken ?? (shown === '' ? 'éteint' : shown.replace(/-+/g, 'en attente'));
    this.host.setAttribute('aria-label', this.label ? `${this.label} : ${words}` : words);
  }
}
