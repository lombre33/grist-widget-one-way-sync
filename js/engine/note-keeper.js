// Une note relue, changée, écrite, puis gardée : voir logic/note-guard.js pour le pourquoi. `place` dit où elle est :
// { key (son nom, pour cette page), lock (nom du verrou entre les onglets du navigateur), column(schema) (sa colonne, ou rien),
// note(schema) (la note lue) }.
// `change` reçoit la note et rend la nouvelle (la même, telle quelle, s'il n'y a rien à changer : rien n'est écrit).
//
// Deux sortes d'écritures. Celle qui compte (`sure`, par défaut : un choix de la personne, une invitation, une pause) laisse
// sa marque et se vérifie : la page relit la note après CHECKS_MS, et refait le changement (TRIES fois au plus) si un autre
// poste a écrit par-dessus sans l'avoir lu. `change` doit donc pouvoir être rejoué plus tard sur une autre note : il dit ce
// qu'il veut voir dans la note, pas ce qu'elle doit valoir en entier. Plusieurs changements de cette page effacés ensemble
// sont refaits dans leur ordre, en une écriture (le dernier choix de la personne reste le dernier). Celle que le passage
// suivant recalcule de toute façon
// (`sure` faux : ce qui manque, le bilan, les marques d'un passage) s'écrit comme avant, sans marque ni vérification : la
// rejouer plus tard remettrait une valeur périmée.
//
// Limites, dites : rien n'empêche l'autre poste d'écrire par-dessus (Grist n'a pas d'écriture conditionnelle ici), le
// changement est remis après coup ; il n'est pas remis si la page se ferme avant la relecture, ni si l'écriture de l'autre
// poste arrive après la dernière relecture (elle serait partie d'une note lue plus de dix secondes avant).

import { noteAction, randomHex } from './logic/common.js';
import { holds, stamp } from './logic/note-guard.js';
import { apply, portNow, readSchema, withLock } from './port.js';

const CHECKS_MS = [1500, 10000];
const TRIES = 3;
let checksMs = CHECKS_MS;
const running = new Set();

// Pour les essais : d'autres délais (une liste vide : aucune relecture), et la fin des relectures en cours (les attentes ne
// retiennent pas le programme, voir pause : celui qui les attend le retient lui-même).
export const setNoteChecks = (ms) => { checksMs = ms || CHECKS_MS; };
export async function noteChecks() {
  const alive = setInterval(() => {}, 1000);
  try {
    while (running.size) await Promise.all([...running]);
  } finally {
    clearInterval(alive);
  }
}

// Attente qui ne retient pas un programme sur le point de finir (les essais) ; dans une page, une attente ordinaire.
const pause = ms => new Promise((resolve) => {
  /** @type {any} Un nombre dans une page, un objet sous Node. */
  const timer = setTimeout(resolve, ms);
  if (timer && typeof timer.unref === 'function') timer.unref();
});

async function write(place, change, mark) {
  const schema = await readSchema();
  const column = place.column(schema);
  if (!column) return { note: undefined, wrote: false };
  const note = place.note(schema);
  const next = change(note);
  if (next === note) return { note, wrote: false };
  const written = mark ? stamp(next, mark) : next;
  await apply([noteAction(column, written)]);
  return { note: written, wrote: true };
}

// Par note : les changements de cette page encore surveillés, dans l'ordre où ils ont été écrits ({ mark, change, tries }),
// et la file de ses relectures (une à la fois : deux relectures ensemble referaient deux fois le même changement).
const watched = new Map();
const queues = new Map();

// Relecture de la note `place`. Une marque absente : un autre poste a écrit par-dessus sans l'avoir lue ; les changements
// de cette page sont refaits depuis celui-là, dans leur ordre, en une écriture (qui se vérifie à son tour). Le port a changé
// (une autre page du moteur, un autre document) : on laisse.
async function check(place, mine) {
  if (portNow() !== mine) return;
  const list = watched.get(place.key) || [];
  if (!list.length) return;
  const schema = await readSchema();
  const note = place.column(schema) ? place.note(schema) : null;
  if (!note) return;
  // À refaire : le premier changement effacé et tous ceux que cette page a écrits après lui, même s'ils ont tenu (refait
  // seul, un choix plus ancien passerait par-dessus un choix plus récent du même réglage).
  const first = list.findIndex(entry => !holds(note, entry.mark));
  if (first < 0) return;
  const lost = list.slice(first);
  watched.set(place.key, list.slice(0, first));
  const tries = Math.min(...lost.map(entry => entry.tries));
  if (tries <= 0) {
    console.warn(`note : un changement n'a pas tenu après ${TRIES} essais (${place.key})`);
    return;
  }
  await update(place, n => lost.reduce((acc, entry) => entry.change(acc), n), tries - 1);
}

// Surveille l'écriture `entry` : une relecture après chaque délai, puis elle est oubliée.
function keep(place, entry) {
  const mine = portNow();
  watched.set(place.key, [...(watched.get(place.key) || []), entry]);
  const job = (async () => {
    for (const ms of checksMs) {
      await pause(ms);
      const turn = (queues.get(place.key) || Promise.resolve()).then(() => check(place, mine)).catch(e => console.warn('note : relecture impossible', e));
      queues.set(place.key, turn);
      await turn;
    }
    watched.set(place.key, (watched.get(place.key) || []).filter(other => other !== entry));
  })().finally(() => running.delete(job));
  running.add(job);
}

async function update(place, change, tries) {
  const mark = randomHex(4);
  const { note, wrote } = await withLock(place.lock, () => write(place, change, mark));
  if (wrote && checksMs.length) keep(place, { mark, change, tries });
  return note;
}

// Rend la note écrite (ou la note lue, si `change` l'a rendue telle quelle) ; `undefined` si sa colonne n'existe pas.
export async function updateNote(place, change, { sure = true } = {}) {
  if (sure) return update(place, change, TRIES);
  return (await withLock(place.lock, () => write(place, change, ''))).note;
}
