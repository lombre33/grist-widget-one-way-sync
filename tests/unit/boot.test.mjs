// Le texte de secours d'index.html (audit du 22 décembre 2026) : si un module du widget ne se charge pas (fichier bloqué,
// navigateur qui ne lit pas l'import d'un JSON), aucun script ne tourne et l'écran restait vide. Le texte est donc dans la page
// elle-même, dans les deux langues, caché par la feuille de style puis montré seul au bout de quelques secondes ; le widget le
// retire dès qu'il démarre. Vérifié dans un vrai Grist par une sonde ; cet essai garde les trois pièces d'accord.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const html = read('index.html');
const css = read('css/style.css');
const main = read('js/main.js');

test('index.html porte un texte de secours, en français et en anglais, sans script', () => {
  const boot = html.match(/<div id="boot" class="boot"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(boot, 'bloc #boot dans <main>');
  assert.match(html, /<main id="main">[\s\S]*id="boot"[\s\S]*<\/main>/, 'dans <main> : le premier écran dessiné le remplace');
  assert.match(boot[1], /<p lang="fr">[\s\S]*Rechargez la page/);
  assert.match(boot[1], /<p lang="en">[\s\S]*Reload the page/);
  assert.match(boot[1], /<a class="btn" href="">/, 'un lien qui recharge, sans script');
  assert.doesNotMatch(boot[1], /<script|on\w+=/i);
});

test('la feuille de style le cache puis le montre seule ; le widget le retire en démarrant', () => {
  const rule = css.match(/\.boot \{([^}]*)\}/);
  assert.ok(rule, 'règle .boot');
  assert.match(rule[1], /visibility: hidden/);
  const delay = rule[1].match(/animation: boot-show 0s linear (\d+)s forwards/);
  assert.ok(delay && Number(delay[1]) >= 3 && Number(delay[1]) <= 8, 'montré après quelques secondes, pas tout de suite, pas trop tard');
  assert.match(css, /@keyframes boot-show \{ to \{ visibility: visible; \} \}/);
  const start = main.slice(main.indexOf('async function start()'));
  assert.ok(start.indexOf("getElementById('boot')?.remove()") > 0 && start.indexOf("getElementById('boot')?.remove()") < start.indexOf('installSafetyNet()'),
    'première chose que fait start()');
});
