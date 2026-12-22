// CIBLE : ce que la colonne de rattachement (`entry.match`) laisse en double, dit à la personne (carte de la réception) et réparé sur
// son clic. Deux causes que la recopie ne peut pas défaire seule :
//  1. des lignes de la SOURCE ont **la même valeur** dans cette colonne : une seule ligne d'ici peut reprendre chacune, les autres
//     lignes de la SOURCE sont ajoutées (`repeated`) ;
//  2. le rattachement n'a lieu qu'à l'arrivée d'une clé **nouvelle** ici. Une ligne arrivée avec une valeur vide ou différente (colonne
//     de formule de la SOURCE recalculée ensuite, faute corrigée après coup) a été ajoutée ; quand sa valeur devient celle d'une
//     ligne d'ici, plus rien ne les rapproche : deux lignes qui se lisent pareil (`duplicates`). `mergeActions` les fusionne,
//     sur le clic d'un propriétaire, après une fenêtre qui dit ce qui est perdu (jamais seule : une ligne d'ici qui a la même valeur
//     qu'une ligne reçue peut aussi être voulue).
// Logique pure, testée (tests/unit/match-report.test.mjs). Pas en Échange (la recopie y suit la date de chaque ligne).
import { DELETE_COL, KEY_COL, STATE_COL, chunk, groupBy, isBlank, isTrue } from './common.js';
import { SETTLED_GONE } from './consolidation.js';
import { latestByKey } from './journal.js';
import { jointKey, matchColumns, matchLabel, matchValues } from './match-key.js';

// Exemples gardés pour la carte, et longueur d'une valeur montrée.
export const SAMPLES = 3;
const SHOWN = 40;
const clip = (value) => {
  const text = Array.isArray(value) ? value.slice(value[0] === 'L' ? 1 : 0).join(', ') : String(value ?? '');
  return text.length > SHOWN ? `${text.slice(0, SHOWN - 1)}…` : text;
};

// La dernière version de chaque ligne que la SOURCE a encore.
const liveVersions = journalRows => [...latestByKey(journalRows).values()]
  .filter(v => !isTrue(v.row[DELETE_COL]) && !SETTLED_GONE.has(v.row[STATE_COL]));

// Rang de chaque ligne d'ici (celui que Grist affiche dans une vue sans tri), clé ou non : le numéro dit à la personne où regarder.
function ranks(destRows) {
  const rank = r => (typeof r.manualSort === 'number' ? r.manualSort : r.id);
  const sorted = [...destRows].sort((a, b) => rank(a) - rank(b) || a.id - b.id);
  return new Map(sorted.map((r, i) => [r.id, i + 1]));
}

// Les valeurs de rattachement d'une ligne, telles qu'on les montre (« Durand · Anne » à plusieurs colonnes).
const shown = (row, cols) => cols.map(col => clip(row[col])).join(' · ');

// Valeurs que plusieurs lignes de la SOURCE partagent dans les colonnes de rattachement (`from`, colonnes du journal).
function repeatedValues(versions, from) {
  const key = v => jointKey(matchValues(v.row, from));
  const groups = groupBy(versions.filter(key), key);
  const repeated = [...groups.values()].filter(list => list.length > 1).sort((a, b) => b.length - a.length);
  return {
    count: repeated.length,
    rows: repeated.reduce((sum, list) => sum + list.length, 0),
    samples: repeated.slice(0, SAMPLES).map(list => ({ value: shown(list[0].row, from), n: list.length })),
  };
}

// Couples [ligne d'ici sans clé, ligne reçue] qui se lisent pareil dans les colonnes de rattachement, dans l'ordre de la table d'ici :
// chaque ligne n'entre que dans un couple.
export function duplicatePairs({ journalRows, destRows, matchCol }) {
  const cols = matchColumns(matchCol);
  const key = r => jointKey(matchValues(r, cols));
  const live = new Set(liveVersions(journalRows).map(v => v.row[KEY_COL]));
  const received = groupBy(destRows.filter(r => live.has(r[KEY_COL]) && key(r)), key);
  return destRows.filter(r => isBlank(r[KEY_COL]) && key(r)).flatMap((row) => {
    const twin = (received.get(key(row)) || []).shift();
    return twin ? [[row, twin]] : [];
  });
}

// Ce que la carte dit du rattachement d'une table : { col, repeated: { count, rows, samples }, duplicates: { count, samples } }, ou
// null quand rien n'est à dire (pas de colonne de rattachement, ou ni valeur répétée ni doublon). `samples` : { value, n } pour
// les valeurs répétées, { value, here, received } (rangs des deux lignes d'ici) pour les doublons.
export function matchReport({ journalRows, destRows, copyCols, matchCol }) {
  const cols = matchColumns(matchCol);
  const from = cols.map(col => (copyCols.find(([, to]) => to === col) || [])[0]);
  if (!from.length || !from.every(Boolean)) return null;
  const repeated = repeatedValues(liveVersions(journalRows), from);
  const pairs = duplicatePairs({ journalRows, destRows, matchCol });
  if (!repeated.count && !pairs.length) return null;
  const rank = ranks(destRows);
  return {
    col: matchLabel(cols), repeated,
    duplicates: { count: pairs.length, samples: pairs.slice(0, SAMPLES).map(([row, twin]) => ({ value: shown(row, cols), here: rank.get(row.id), received: rank.get(twin.id) })) },
  };
}

// La fusion : la ligne d'ici sans clé reprend la clé et les valeurs de la dernière version reçue de sa jumelle, qui est supprimée.
// Ce que la jumelle avait de plus dans des colonnes qui ne viennent pas de la SOURCE est perdu ; la ligne d'ici garde les siennes.
// La jumelle est retirée d'abord : une clé n'est portée que par une ligne. Annulable par Ctrl+Z dans Grist.
export function mergeActions({ journalRows, destRows, copyCols, matchCol, destTable }) {
  const latest = latestByKey(journalRows);
  const pairs = duplicatePairs({ journalRows, destRows, matchCol });
  const cells = part => ({
    [KEY_COL]: part.map(([, twin]) => twin[KEY_COL]),
    ...Object.fromEntries(copyCols.map(([from, to]) => [to, part.map(([, twin]) => latest.get(twin[KEY_COL]).row[from] ?? null)])),
  });
  return {
    count: pairs.length,
    actions: [
      ...chunk(pairs).map(part => ['BulkRemoveRecord', destTable, part.map(([, twin]) => twin.id)]),
      ...chunk(pairs).map(part => ['BulkUpdateRecord', destTable, part.map(([row]) => row.id), cells(part)]),
    ],
  };
}
