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
  return { open, openTop: rowMark(openTop), top: rowMark(top), topId: top ? top.id : 0 };
}

// Attente d'une ligne ouverte que ce poste n'a pas traitée lui-même, avant de s'en charger.
//  - Une **version** (dépliée par un autre poste, pas encore recopiée) : l'autre poste est au milieu de son passage, WAIT_MS lui
//    suffit, même sur une machine chargée. Passé ce délai, il n'y arrive pas (pas le droit d'écrire dans la table, page fermée entre
//    les deux) : ce poste recopie.
//  - Une **ligne reçue**, quand ce poste sait qu'un autre recopie ce journal (il lui laisse le pas) : TAKEOVER_MS, le temps du coup
//    d'œil suivant de l'autre poste (30 s au repos pour un éditeur) et de son passage. Passé ce délai, l'autre poste est parti ou
//    caché : celui-ci prend la suite.
export const WAIT_MS = 15000;
export const TAKEOVER_MS = 60000;

// Que faire de la plus récente des lignes ouvertes (`openRow`, null s'il n'y en a pas), d'après ce que le dernier passage a laissé
// (`known`, voir journalMarks ; absent : aucun passage abouti) :
//  - 'work'    : une ligne attend ce poste, un passage est dû ;
//  - 'wait'    : une ligne ouverte est laissée à un autre poste (voir WAIT_MS, TAKEOVER_MS) ;
//  - 'changed' : rien n'attend ce poste, mais les lignes ouvertes ne sont plus celles qu'il a laissées (un autre poste a recopié) ;
//  - 'same'    : rien de neuf parmi les lignes ouvertes.
// `waited` : la ligne que ce poste attend déjà, **encore ouverte** ({ since, raw } : depuis quand il l'attend, à son horloge, et si
// c'est une ligne reçue) ; c'est elle qui décide, pas la plus récente : dans un flux continu, il y a toujours une ligne plus
// récente, et un poste qui ne regarderait qu'elle n'en prendrait jamais aucune. `patient` : un autre poste recopie ce journal (ce
// poste vient de le voir faire) ; une ligne reçue qui arrive lui est alors laissée aussi. Sans cela, une ligne reçue que ce poste
// n'a pas lue est prise tout de suite.
export function openVerdict(known, openRow, { waited = null, patient = false, now = 0 } = {}) {
  if (!known) return 'work';
  if (waited) return now - waited.since >= (patient && waited.raw ? TAKEOVER_MS : WAIT_MS) ? 'work' : 'wait';
  const mark = rowMark(openRow);
  if (mark && !known.open.has(mark)) return isRaw(openRow) && !patient ? 'work' : 'wait';
  return mark === known.openTop ? 'same' : 'changed';
}

// Un passage a lu le journal et y trouve des lignes dépliées qu'il n'a pas écrites, plus récentes que tout ce que son passage
// précédent a laissé (`foreign`) : un autre poste déplie ce journal. Deux postes qui déplieraient chacun à leur tour sans jamais se
// croiser (un flux continu leur donne toujours une ligne neuve à prendre) liraient tous deux le journal à chaque coup d'œil : l'un
// des deux doit laisser le pas. Celui dont le passage précédent n'a rien déplié (`held` faux) le laisse aussitôt ; celui qui dépliait
// (`held`) continue, et ne le laisse que s'il revoit le travail de l'autre YIELD_STRIKES passages de suite (l'autre ne s'est pas
// retiré : deux postes se croyaient chacun seuls). `forced` : le passage a été demandé par la personne, ou reprend une ligne
// qu'aucun poste n'a prise (voir TAKEOVER_MS) : il ne laisse le pas à personne. Rend { yields, strikes }.
export const YIELD_STRIKES = 2;
export function yieldStep({ foreign = false, held = false, strikes = 0, forced = false } = {}) {
  if (forced || !foreign) return { yields: false, strikes: 0 };
  if (!held) return { yields: true, strikes: 0 };
  return strikes + 1 >= YIELD_STRIKES ? { yields: true, strikes: 0 } : { yields: false, strikes: strikes + 1 };
}

// Numéros des lignes que Grist donnerait après la dernière connue (`topId`) : les demander dit si le journal a grandi, sans lire sa
// dernière ligne (qui peut être une liste de clés de plusieurs centaines de ko). Rien ne revient tant que rien n'est arrivé.
export const PROBE_IDS = 100;
export const idsBeyond = topId => Array.from({ length: PROBE_IDS }, (_, i) => topId + 1 + i);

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
// Numéros des lignes de `table` que ces actions modifient.
export const updatedIds = (actions, table) => actions.filter(([, on]) => on === table)
  .flatMap(([kind, , target]) => (kind === 'BulkUpdateRecord' ? target : kind === 'UpdateRecord' ? [target] : []));

// Numéros des lignes ajoutées par un lot d'actions, d'après ce que Grist en rend (`result.retValues`, une valeur par action : la
// liste des numéros pour un ajout). Null si la réponse n'a pas cette forme (un autre port) : l'appelant relit alors la table.
export function addedIds(actions, result) {
  const values = result && Array.isArray(result.retValues) ? result.retValues : null;
  if (!values || values.length !== actions.length) return null;
  const ids = actions.flatMap(([kind], n) => (kind === 'BulkAddRecord' ? values[n] : []));
  return ids.every(id => Number.isInteger(id) && id > 0) ? ids : null;
}
