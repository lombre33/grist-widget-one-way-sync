// Avant un parcours complet (40 minutes) : les textes que les essais e2e attendent existent-ils encore ?
//
//   node tests/tools/textes-des-essais.mjs [<référence git>]     (défaut : HEAD)
//
// Compare `i18n/fr.json` d'aujourd'hui à celui de la référence, et lit les chaînes et les expressions régulières des essais
// (`tests/e2e/`). Deux listes :
// - « périmés » : un morceau de texte qu'un essai attend, présent avant, absent aujourd'hui (le parcours s'arrêtera dessus) ;
// - « repliés » : un morceau attendu qui est aujourd'hui après le signe « ¶ » d'un texte (donc derrière « En savoir plus »,
//   invisible tant qu'on ne l'ouvre pas) alors qu'il était visible avant. À relire : l'essai doit déplier d'abord.
// Un texte déplacé sous « Détails » ou dans une partie fermée ne se voit pas ici : relire les essais des fenêtres touchées.
// Sort avec le code 1 s'il y a des morceaux périmés.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const BREAK = '¶';
const MIN = 9; // un morceau plus court, ou d'un seul mot, se retrouve partout
const ref = process.argv[2] || 'HEAD';

const norm = s => s.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ');
const before = JSON.parse(execFileSync('git', ['show', `${ref}:i18n/fr.json`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64e6 }));
const now = JSON.parse(readFileSync(join(ROOT, 'i18n/fr.json'), 'utf8'));
const corpus = texts => norm(Object.values(texts).join(' \n '));
const [old, current] = [corpus(before), corpus(now)];
// Ce qui est aujourd'hui replié et ne l'était pas : la partie après le signe.
const folded = Object.entries(now).filter(([key, text]) => text.includes(BREAK) && !(before[key] || '').includes(BREAK))
  .map(([key, text]) => [key, norm(text.slice(text.indexOf(BREAK) + 1))]);

// Les morceaux de texte fixe d'une chaîne ou d'une expression régulière d'essai.
const LITERALS = [/\/((?:[^/\\\n]|\\.){6,})\/[a-z]*/g, /'((?:[^'\\\n]|\\.){6,})'/g, /"((?:[^"\\\n]|\\.){6,})"/g, /`((?:[^`\\\n]|\\.){6,})`/g];
const SPLIT = /\.\*\??|\.\+\??|\||\\d\+?|\[[^\]]*\]\+?|\$\{[^}]*\}|\^|\$|\\[wWbBnt]|\(\?:|\(|\)|[?*+]/;
function chunksOf(line) {
  const out = [];
  for (const pattern of LITERALS) {
    for (const [, literal] of line.matchAll(pattern)) {
      const plain = literal.replace(/\\s/g, ' ').replace(/\\'/g, '’').replace(/\\([.?+()])/g, '$1');
      for (const part of plain.split(SPLIT)) {
        const chunk = norm(part).trim();
        if (chunk.length >= MIN && chunk.includes(' ')) out.push(chunk);
      }
    }
  }
  return out;
}

const files = ['tests/e2e', 'tests/e2e/tools'].flatMap(dir => readdirSync(join(ROOT, dir)).filter(name => name.endsWith('.mjs')).map(name => `${dir}/${name}`));
const stale = new Map();
const hidden = new Map();
const note = (map, key, where) => map.set(key, [...(map.get(key) || []), where]);
for (const file of files) {
  readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
    for (const chunk of chunksOf(line)) {
      const forms = [chunk, chunk.replaceAll("'", '’')];
      const inOld = forms.some(f => old.includes(f));
      if (inOld && !forms.some(f => current.includes(f))) note(stale, chunk, `${file}:${i + 1}`);
      for (const [key, rest] of folded) if (forms.some(f => rest.includes(f))) note(hidden, `${key} : « ${chunk} »`, `${file}:${i + 1}`);
    }
  });
}

const show = (title, map) => {
  console.log(`${title} : ${map.size}`);
  for (const [what, where] of map) console.log(`  ${what}  <-  ${[...new Set(where)].slice(0, 4).join(', ')}`);
};
show(`Morceaux périmés (présents dans ${ref}, absents aujourd'hui)`, stale);
show('Morceaux aujourd’hui repliés derrière « En savoir plus »', hidden);
process.exit(stale.size ? 1 : 0);
