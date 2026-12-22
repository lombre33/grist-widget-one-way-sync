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

// Rattachement par plusieurs colonnes (audit externe du 22 décembre : deux personnes de même nom, un code qui ne vaut qu'avec son
// année) : `entry.match` est le nom d'une colonne d'ici (comme avant) ou une liste de MATCH_MAX noms au plus. Une ligne d'ici se
// rattache quand **toutes** ces colonnes se lisent comme celles de la ligne reçue ; une ligne dont l'une de ces colonnes est vide
// ne se rattache à rien (jamais sur une partie de la clé).
export const MATCH_MAX = 3;
export const matchColumns = match => [...new Set((Array.isArray(match) ? match : [match]).filter(col => typeof col === 'string' && col))].slice(0, MATCH_MAX);
// Ce que la note garde : rien, le nom de la colonne (comme avant) ou la liste.
export const matchNote = cols => (cols.length > 1 ? cols : cols[0] || '');
// Les colonnes de rattachement telles qu'on les dit à la personne.
export const matchLabel = match => matchColumns(match).join(' + ');
// Les valeurs de rattachement d'une ligne, dans l'ordre des colonnes `cols`.
export const matchValues = (row, cols) => cols.map(col => row[col]);
// Ces valeurs telles qu'on les compare : '' dès que l'une est vide.
const JOINT = '\u0001';
export function jointKey(values) {
  const keys = values.map(matchKey);
  return keys.length && keys.every(Boolean) ? keys.join(JOINT) : '';
}

// Les lignes d'ici que la recopie peut rattacher (sans clé, valeur remplie dans chaque colonne de `match`), rendues une à une :
// `has(valeurs)` dit s'il en reste une pour ces valeurs (une par colonne, dans l'ordre), `take(valeurs)` la donne (et ne la rendra
// plus). Les valeurs exactes passent d'abord, puis les valeurs tolérantes ; à égalité, la première ligne de la table.
export function candidatePool(rows, match) {
  const cols = matchColumns(match);
  const exactKey = values => JSON.stringify(values);
  const exact = groupBy(rows, r => exactKey(matchValues(r, cols)));
  const loose = groupBy(rows, r => jointKey(matchValues(r, cols)));
  const taken = new Set();
  const first = (list) => {
    while (list && list.length && taken.has(list[0])) list.shift();
    return list && list[0];
  };
  const find = (values) => {
    const key = jointKey(values);
    return key ? first(exact.get(exactKey(values))) || first(loose.get(key)) : null;
  };
  return {
    has: values => Boolean(find(values)),
    take(values) {
      const row = find(values);
      if (row) taken.add(row);
      return row || null;
    },
  };
}
