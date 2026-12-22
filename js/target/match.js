// CIBLE : colonne de rattachement d'une table existante (fenêtre de correspondance, js/target/dest.js). Les lignes d'ici se
// rattachent à celles de la SOURCE par une colonne commune : une ligne d'ici dont cette colonne a la même valeur qu'une ligne reçue
// est mise à jour au lieu d'être doublée. Cette colonne doit donc **recevoir une colonne envoyée**, sinon il n'y a rien à
// comparer ; l'écran ne propose que celles-là, à mesure que la personne range les colonnes envoyées, et dit pourquoi les autres
// manquent (une colonne qui ne reçoit rien pour l'instant : la personne n'a pas encore dit quelle colonne envoyée y va).
// Une colonne ne suffit pas toujours (deux personnes de même nom, un code qui ne vaut qu'avec son année) : la personne peut en
// ajouter une deuxième, puis une troisième ; une ligne d'ici n'est alors rattachée que si **toutes** ont la même valeur.
// Logique pure, testée (tests/unit/match.test.mjs) ; le moteur ne connaît que le choix final (`entry.match`).
import { MATCH_MAX } from '../engine/logic/match-key.js';

// Noms de colonnes dits dans l'avis avant « … ».
export const IDLE_SHOWN = 6;

// `destCols` : les colonnes d'ici qui peuvent recevoir (données, sans la clé du widget) ; `map` : colonne envoyée -> colonne d'ici
// qui la reçoit. Rend celles qui peuvent servir au rattachement (`offered`) et celles qui ne reçoivent rien pour l'instant (`idle`),
// dans l'ordre de la table d'ici.
export function matchChoices(destCols, map) {
  const received = new Set(Object.values(map || {}));
  return { offered: destCols.filter(col => received.has(col)), idle: destCols.filter(col => !received.has(col)) };
}

// Les champs de rattachement de l'écran, un par colonne possible (MATCH_MAX). `chosen` : ce que chaque champ porte ; `offered` :
// les colonnes qui reçoivent (matchChoices). Le premier champ est toujours montré, le suivant dès que celui d'avant a un choix.
// Chaque champ ne propose pas les colonnes prises par ceux d'avant. La suite s'arrête au premier champ sans choix valable (vide,
// colonne qui ne reçoit plus rien, ou déjà prise) : ce qui venait après est retiré avec lui, pour ne jamais rattacher par une suite
// que la personne n'a pas sous les yeux. `lost` : les choix retirés parce qu'ils ne reçoivent plus rien (à dire).
export function matchFields(chosen, offered, max = MATCH_MAX) {
  const kept = [];
  for (const col of chosen.slice(0, max)) {
    if (!col || !offered.includes(col) || kept.includes(col)) break;
    kept.push(col);
  }
  return {
    kept, lost: chosen.filter(col => col && !offered.includes(col)),
    fields: Array.from({ length: max }, (_, i) => ({ shown: i <= kept.length, value: kept[i] || '', offered: offered.filter(col => !kept.slice(0, i).includes(col)) })),
  };
}

// Les colonnes qui ne reçoivent rien, pour l'avis : les `max` premières, puis « … » s'il y en a d'autres.
export function idleText(idle, max = IDLE_SHOWN) {
  return idle.slice(0, max).join(', ') + (idle.length > max ? ', …' : '');
}
