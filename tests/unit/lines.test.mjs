// Lisibilité du code servi : une ligne de `js/` tient en 200 caractères au plus. Une expression plus longue se coupe (une propriété par
// ligne, un nom donné à un morceau), une longue liste de mots s'écrit en tableau : la relecture d'un changement se fait ligne à ligne.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LINE_MAX = 200;

const scripts = dir => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => (entry.isDirectory() ? scripts(join(dir, entry.name)) : entry.name.endsWith('.js') ? [join(dir, entry.name)] : []));

test(`aucune ligne de js/ ne dépasse ${LINE_MAX} caractères`, () => {
  const long = scripts(join(ROOT, 'js')).flatMap(file => readFileSync(file, 'utf8').split('\n')
    .map((line, index) => (line.length > LINE_MAX ? `${relative(ROOT, file)}:${index + 1} (${line.length})` : null))
    .filter(Boolean));
  assert.deepEqual(long, []);
});
