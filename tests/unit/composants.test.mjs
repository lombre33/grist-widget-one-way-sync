// Les composants de la feuille de style (css/style.css) tiennent les valeurs des composants communs du kit de GFS (0.52.0 : bouton, grisé,
// écran vide, onglet, titre de section). Sync+ n'embarque pas le kit : il garde ces valeurs dans sa feuille, et cet essai les garde d'accord.
// Un changement voulu de l'une se change ici et se dit dans GFS-ETAT.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'css', 'style.css'), 'utf8');

// Les déclarations de la règle dont le sélecteur est exactement `selector` (une seule règle de ce nom au niveau de la feuille ; celles d'une
// requête de média sont renfoncées et ne comptent pas).
function rule(selector) {
  const found = [...css.matchAll(/(^|\n)([^\s{}][^\n{}]*)\{([^}]*)\}/g)].filter(m => m[2].trim() === selector);
  assert.equal(found.length, 1, `une règle « ${selector} »`);
  return Object.fromEntries(found[0][3].split(';').map(d => d.split(/:(.*)/s)).filter(p => p[1] !== undefined).map(([k, v]) => [k.trim(), v.trim()]));
}

// Les jetons d'un thème : `--nom: valeur` du bloc dont le sélecteur est `selector`, après ceux du clair.
const tokens = selector => {
  const block = css.slice(css.indexOf(selector)).match(/\{([^}]*)\}/)[1];
  return Object.fromEntries([...block.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
};
const light = tokens(':root {');
const dark = { ...light, ...tokens(':root[data-theme="dark"] {') };

const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('bouton : 30 px dans une fenêtre, 26 dans une barre, 24 dans une carte ; 13 px, une graisse (600)', () => {
  assert.equal(rule('.btn')['min-height'], '30px');
  assert.equal(rule('.btn')['font-size'], '13px');
  assert.equal(rule('.btn')['font-weight'], '600');
  assert.equal(rule('.toolbar .btn')['min-height'], '26px');
  assert.equal(rule('.btn-small')['min-height'], '24px');
  assert.equal(rule('.btn-small')['font-size'], '12px');
});

test('bouton plein : le bleu à l\'action, le survol le fonce ; une action qui détruit à bord rouge', () => {
  assert.equal(rule('.btn-primary')['background'], 'var(--accent-solid)');
  assert.equal(rule('.btn-primary:hover:not(:disabled, [aria-disabled="true"])')['background'], 'var(--accent-solid-hover)');
  assert.equal(rule('.btn-danger-text')['border-color'], 'var(--danger)');
  // Le survol d'un bouton neutre prend le fond creusé ; un bouton plein ou sans cadre garde le sien (sinon texte blanc sur fond clair).
  assert.equal(rule('.btn:hover:not(:disabled, [aria-disabled="true"])')['background'], 'var(--surface-sunken)');
  assert.equal(rule('.btn-danger:hover:not(:disabled, [aria-disabled="true"])')['background'], 'var(--danger-solid)');
  assert.equal(rule('.btn-link:hover:not(:disabled, [aria-disabled="true"])')['background'], 'none');
});

test('grisé : pointillés, texte et bord discrets, fond transparent, aucune transparence ; contraste de 4,5 au moins, en clair et en sombre', () => {
  const grey = rule('.btn:disabled, .btn[aria-disabled="true"]');
  assert.equal(grey['border-style'], 'dashed');
  assert.equal(grey['border-color'], 'var(--text-muted)');
  assert.equal(grey['color'], 'var(--text-muted)');
  assert.equal(grey['background'], 'transparent');
  assert.equal(grey['opacity'], undefined, 'un grisé n\'est jamais rendu par la transparence');
  for (const [name, theme] of [['clair', light], ['sombre', dark]]) {
    for (const ground of ['--surface', '--bg', '--surface-sunken']) {
      assert.ok(contrast(theme['--text-muted'], theme[ground]) >= 4.5, `${name} : texte discret sur ${ground}`);
    }
  }
  // Les chiffres du kit : 5,4 en clair et 6,3 en sombre, sur le fond d'une fenêtre.
  assert.ok(contrast(light['--text-muted'], light['--surface']) >= 5.35);
  assert.ok(contrast(dark['--text-muted'], dark['--surface']) >= 6.3);
});

test('écran vide : une icône de 32 px, un titre de 14 px, une phrase de 13 px, au plus 420 px de large', () => {
  assert.equal(rule('.empty')['max-width'], '420px');
  assert.equal(rule('.empty > .icon')['width'], '32px');
  assert.equal(rule('.empty > strong')['font-size'], '14px');
  assert.equal(rule('.empty > p')['font-size'], '13px');
});

test('onglet : 13 px, demi-gras, le choisi souligné de l\'accent et écrit en couleur du texte', () => {
  assert.equal(rule('.tabs button')['font-size'], '13px');
  assert.equal(rule('.tabs button')['font-weight'], '600');
  assert.equal(rule('.tabs button[aria-selected="true"]')['border-bottom-color'], 'var(--accent)');
  assert.equal(rule('.tabs button[aria-selected="true"]')['color'], 'var(--text)');
});

test('titre de section : 13 px, demi-gras, casse normale', () => {
  for (const selector of ['.form label, .form h3, .field-title', '.sec .sec-title', '.set-group', '.history-title']) {
    const title = rule(selector);
    assert.equal(title['font-size'], '13px', selector);
    assert.equal(title['font-weight'], '600', selector);
    assert.equal(title['text-transform'], undefined, selector);
  }
});
