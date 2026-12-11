// CIBLE : colonne de rattachement d'une table existante (fenêtre de correspondance, js/target/dest.js). Les lignes d'ici se
// rattachent à celles de la SOURCE par une colonne commune : une ligne d'ici dont cette colonne a la même valeur qu'une ligne reçue
// est mise à jour au lieu d'être doublée. Cette colonne doit donc **recevoir une colonne envoyée**, sinon il n'y a rien à
// comparer ; l'écran ne propose que celles-là, à mesure que la personne range les colonnes envoyées, et dit pourquoi les autres
// manquent (une colonne qui ne reçoit rien pour l'instant : la personne n'a pas encore dit quelle colonne envoyée y va).
// Logique pure, testée (tests/unit/match.test.mjs) ; le moteur ne connaît que le choix final (`entry.match`).

// Noms de colonnes dits dans l'avis avant « … ».
export const IDLE_SHOWN = 6;

// `destCols` : les colonnes d'ici qui peuvent recevoir (données, sans la clé du widget) ; `map` : colonne envoyée -> colonne d'ici
// qui la reçoit. Rend celles qui peuvent servir au rattachement (`offered`) et celles qui ne reçoivent rien pour l'instant (`idle`),
// dans l'ordre de la table d'ici.
export function matchChoices(destCols, map) {
  const received = new Set(Object.values(map || {}));
  return { offered: destCols.filter(col => received.has(col)), idle: destCols.filter(col => !received.has(col)) };
}

// La colonne de rattachement choisie, si elle peut encore servir ; sinon '' (« Ne pas rattacher »).
export const keptMatch = (match, offered) => (match && offered.includes(match) ? match : '');

// Les colonnes qui ne reçoivent rien, pour l'avis : les `max` premières, puis « … » s'il y en a d'autres.
export function idleText(idle, max = IDLE_SHOWN) {
  return idle.slice(0, max).join(', ') + (idle.length > max ? ', …' : '');
}
