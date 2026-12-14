// CIBLE : comparer deux valeurs de rattachement (colonne commune d'une table qui existait avant la réception, `entry.match`).
// Deux cellules qui se lisent pareil à l'écran ne sont pas toujours égales octet pour octet : espace insécable, espace ou caractère
// de largeur nulle collé d'un autre logiciel, accent écrit en deux morceaux (é = e + accent), apostrophe ou tiret typographique,
// majuscule, nombre écrit en texte. Sans cette tolérance la ligne d'ici n'était pas reconnue et la ligne reçue était **ajoutée en
// double** (Antoine, 14 décembre : « les valeurs semblent être les mêmes »). La valeur exacte garde la priorité (voir candidatePool) :
// la comparaison tolérante n'intervient que pour ce que la comparaison exacte n'a pas trouvé. Les accents comptent (« Eté » n'est
// pas « Ete »). Logique pure, testée (tests/unit/match-key.test.mjs).
import { groupBy, isBlank } from './common.js';

const SINGLE_QUOTES = /[‘’‚‛′´`]/g;
const DOUBLE_QUOTES = /[“”„‟″]/g;
const DASHES = /[‐-―−]/g;
// Sans largeur ni effet à l'écran : trait d'union conditionnel, jonctions et espaces de largeur nulle, marques de sens d'écriture,
// opérateurs invisibles, octet d'ordre (BOM), séparateur de voyelle mongol.
const INVISIBLE = /[­͏᠎​-‏‪-‮⁠-⁯﻿]/g;

function plainText(text) {
  return text.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').replace(DASHES, '-')
    .normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// La valeur telle qu'on la compare : '' pour une cellule vide (qui ne rattache rien). Une liste de choix lue dans Grist commence
// par la marque 'L'.
export function matchKey(value) {
  if (isBlank(value)) return '';
  if (typeof value === 'string') return plainText(value);
  if (Array.isArray(value)) return (value[0] === 'L' ? value.slice(1) : value).map(matchKey).join(', ');
  return String(value);
}

// Les lignes d'ici que la recopie peut rattacher (sans clé, valeur remplie dans `col`), rendues une à une : `has(valeur)` dit s'il en
// reste une pour cette valeur, `take(valeur)` la donne (et ne la rendra plus). La valeur exacte passe d'abord, puis la valeur
// tolérante ; à égalité, la première ligne de la table.
export function candidatePool(rows, col) {
  const exact = groupBy(rows, r => r[col]);
  const loose = groupBy(rows, r => matchKey(r[col]));
  const taken = new Set();
  const first = (list) => {
    while (list && list.length && taken.has(list[0])) list.shift();
    return list && list[0];
  };
  const find = (value) => {
    const key = matchKey(value);
    return key ? first(exact.get(value)) || first(loose.get(key)) : null;
  };
  return {
    has: value => Boolean(find(value)),
    take(value) {
      const row = find(value);
      if (row) taken.add(row);
      return row || null;
    },
  };
}
