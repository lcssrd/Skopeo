import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'coverage/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-eval': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.js', 'test/**/*.js', 'scripts/**/*.js', '*.config.js'],
    ignores: ['src/shared/**'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['public/js/**/*.js', 'src/shared/**/*.js'],
    languageOptions: { globals: globals.browser },
    rules: {
      // Défense contre le XSS : jamais d'injection de HTML depuis le JavaScript.
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: 'Utiliser textContent.' },
        { property: 'outerHTML', message: 'Utiliser textContent.' },
        { property: 'insertAdjacentHTML', message: 'Construire les nœuds explicitement.' },
        { object: 'document', property: 'write', message: 'Interdit.' },
      ],
    },
  },
];
