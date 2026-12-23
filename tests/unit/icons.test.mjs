// Icônes : toute icône que les écrans demandent est dessinée dans la feuille de style. Une icône absente ne lève aucune erreur :
// elle se montre comme un carré plein de la couleur du texte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const css = read('css/style.css');
const drawn = new Set([...css.matchAll(/\.icon-([a-z-]+)\s*\{/g)].map(m => m[1]));
const files = readdirSync(new URL('../../js', import.meta.url), { recursive: true }).filter(f => f.endsWith('.js') && !f.startsWith('engine'));
const code = [...files.map(f => read(`js/${f}`)), read('index.html')].join('\n');
// Les façons de demander une icône : icon('nom'), class="icon icon-nom", `icon: 'nom'` (écran vide), et le deuxième argument des
// fabriques de boutons des cartes.
const asked = new Set([
  ...[...code.matchAll(/\bicon\('([a-z-]+)'\)/g)].map(m => m[1]),
  ...[...code.matchAll(/\bicon icon-([a-z-]+)/g)].map(m => m[1]),
  ...[...code.matchAll(/\bicon: '([a-z-]+)'/g)].map(m => m[1]),
  ...[...code.matchAll(/\b(?:smallButton|button|actionButton|wizardButton|act)\([^\n]*?, '([a-z-]+)', /g)].map(m => m[1]),
]);

test('toute icône demandée par un écran est dessinée', () => {
  assert.ok(asked.size > 15, 'les icônes demandées sont bien relevées');
  assert.deepEqual([...asked].filter(name => !drawn.has(name)).sort(), []);
});
