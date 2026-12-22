// Rythme de la recopie de la CIBLE : que faire de la réponse de Grist à « qu'est-ce qui a changé ? » (docChanges, voir
// rest-port.js). Trois cas :
//  - 'answered'   : Grist a répondu (une empreinte et les tables touchées, ou « tout relire » avec une empreinte neuve) ;
//  - 'unanswered' : Grist n'a pas pu répondre (réseau coupé, document rechargé, ou refus que le navigateur ne laisse pas lire,
//                   par exemple un 403 sans en-tête CORS : fetch lève alors une erreur, sans code) ; l'empreinte reste celle
//                   d'avant et les tables sont inconnues ;
//  - 'refused'    : Grist refuse la comparaison (401, 403 lisible : il faut pouvoir lire tout le document).
// Une réponse manquée ne veut pas dire « rien n'a changé » : mesuré dans un vrai Grist (le 18 novembre), la CIBLE, qui la lisait
// ainsi, ne recopiait plus que toutes les 5 minutes quand /compare était bloqué comme sur DINUM (221 s et 301 s au lieu de 10 s).
// Elle garde alors le rythme d'avant la comparaison (toutes les 10 s tant que des lignes arrivent, puis toutes les minutes), et
// renonce à la comparaison après COMPARE_TRIES réponses manquées de suite (un raté isolé ne la coupe pas).
import { APPLIED_COL, RECEIVED_COL } from './common.js';
import { isRaw } from './journal.js';

export const COMPARE_TRIES = 3;

export function changeVerdict(changes, hash) {
  if (!changes) return 'refused';
  return changes.tables === null && changes.hash === hash ? 'unanswered' : 'answered';
}

// Réponses manquées de suite après celle-ci (`fails`) et la comparaison est-elle gardée (`keep`) ?
export function nextCompare(fails, verdict) {
  if (verdict === 'answered') return { fails: 0, keep: true };
  const next = fails + 1;
  return { fails: next, keep: verdict === 'unanswered' && next < COMPARE_TRIES };
}

// ---------------------------------------------------------------------------------------------
// Coup d'œil sur un journal, sans le relire. Un passage lit le journal entier ; à plusieurs postes, ou pour qui Grist refuse de dire
// ce qui a changé (tout éditeur qui n'est pas propriétaire : voir rest-port.js), c'était un journal relu par poste et par minute
// (audit du 22 décembre : 24 Mo en trois minutes au repos pour un journal de 5 000 lignes). La page demande à la place la plus
// récente des lignes « ouvertes » du journal (reçue pas encore dépliée, ou version pas encore recopiée : APPLIED_COL faux), une
// seule ligne, et la compare à ce que son dernier passage a laissé. Grist numérote une ligne nouvelle après toutes les autres, et le
// nettoyage garde toujours la plus récente (voir planPurge) : une arrivée est donc toujours la plus récente des lignes ouvertes,
// tant qu'aucun poste ne l'a traitée.

// Ce qui désigne une ligne du journal d'un coup d'œil à l'autre : son numéro et son heure d'arrivée (un numéro rendu par Grist à une
// autre ligne n'a pas la même heure).
export const rowMark = row => (row ? `${row.id}:${row[RECEIVED_COL] ?? ''}` : '');

// Ce qu'un passage laisse du journal (`rows` : ses lignes à la fin du passage) : les lignes ouvertes (`open`, leurs marques), la plus
// récente d'entre elles (`openTop`) et la plus récente de toutes (`top`). Une ligne reçue arrivée pendant le passage (absente de
// `firstRaw`, les lignes reçues qu'il a lues en commençant) n'en fait pas partie : elle reste une nouveauté.
export function journalMarks(rows, firstRaw = new Set()) {
  const open = new Set();
  let openTop = null;
  let top = null;
  for (const row of rows) {
    if (!top || row.id > top.id) top = row;
    if (row[APPLIED_COL] !== false || (isRaw(row) && !firstRaw.has(row.id))) continue;
    open.add(rowMark(row));
    if (!openTop || row.id > openTop.id) openTop = row;
  }
  return { open, openTop: rowMark(openTop), top: rowMark(top) };
}

// Que faire de la plus récente des lignes ouvertes (`openRow`, null s'il n'y en a pas), d'après ce que le dernier passage a laissé
// (`known`, voir journalMarks ; absent : aucun passage abouti) :
//  - 'work'    : une ligne que ce poste n'a pas vue attend, un passage est dû ;
//  - 'wait'    : une version dépliée par un autre poste, pas encore recopiée : il est en train de le faire, on lui laisse un coup
//                d'œil (`waited` : la marque déjà attendue une fois ; encore là au coup d'œil suivant, c'est 'work') ;
//  - 'changed' : rien n'attend ce poste, mais les lignes ouvertes ne sont plus celles qu'il a laissées (un autre poste a recopié) ;
//  - 'same'    : rien de neuf parmi les lignes ouvertes.
// `patient` : un autre poste recopie ce journal plus vite que celui-ci (il vient de le voir faire). Une ligne reçue qui arrive lui est
// alors laissée un coup d'œil aussi ('wait') : s'il la traite, ce poste ne relit pas le journal pour rien ; sinon il la prend.
export function openVerdict(known, openRow, waited = '', patient = false) {
  if (!known) return 'work';
  const mark = rowMark(openRow);
  if (mark && !known.open.has(mark)) return waited === mark || (isRaw(openRow) && !patient) ? 'work' : 'wait';
  return mark === known.openTop ? 'same' : 'changed';
}

// Les lignes du journal après les marques que la recopie vient d'y écrire (`actions` : seules celles qui visent `journal` comptent),
// sans le relire. Null dès qu'une action n'est pas une simple mise à jour de lignes connues : l'appelant relit alors le journal.
export function markedRows(rows, journal, actions) {
  const place = new Map(rows.map((row, at) => [row.id, at]));
  const next = [...rows];
  for (const [kind, table, target, values] of actions) {
    if (table !== journal) continue;
    const ids = kind === 'BulkUpdateRecord' ? target : kind === 'UpdateRecord' ? [target] : null;
    if (!ids || !values) return null;
    for (const [n, id] of ids.entries()) {
      if (!place.has(id)) return null;
      const patch = Object.fromEntries(Object.entries(values).map(([col, value]) => [col, kind === 'BulkUpdateRecord' ? value[n] : value]));
      next[place.get(id)] = { ...next[place.get(id)], ...patch };
    }
  }
  return next;
}

// Numéros des lignes de `table` que ces actions effacent.
export const removedIds = (actions, table) => actions.filter(([kind, on]) => kind === 'BulkRemoveRecord' && on === table).flatMap(([, , ids]) => ids);

// Numéros des lignes ajoutées par un lot d'actions, d'après ce que Grist en rend (`result.retValues`, une valeur par action : la
// liste des numéros pour un ajout). Null si la réponse n'a pas cette forme (un autre port) : l'appelant relit alors la table.
export function addedIds(actions, result) {
  const values = result && Array.isArray(result.retValues) ? result.retValues : null;
  if (!values || values.length !== actions.length) return null;
  const ids = actions.flatMap(([kind], n) => (kind === 'BulkAddRecord' ? values[n] : []));
  return ids.every(id => Number.isInteger(id) && id > 0) ? ids : null;
}
