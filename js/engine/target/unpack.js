// CIBLE : le début du passage sur un journal. Ce qui est arrivé est déplié (une ligne reçue porte un lot ou une liste, voir
// journal.js), les signatures et les sceaux sont contrôlés (voir trust.js), et ce qui manque est noté dans le journal. Une seule
// page déplie chaque envoi : celle qui voit un autre poste le faire lui laisse le pas.
import { EXPORT_COL, KIND, LIST_COL, SEAL_COL, SYNC_TABLE, TABLE_COL, TYPE_COL, chunk, nowS } from '../logic/common.js';
import { claimActions, isRaw, nextAbsent, nextGaps, planPull, planUnpack, rowsByTable, unpackActions } from '../logic/journal.js';
import { addedIds, updatedIds, yieldStep } from '../logic/rhythm.js';
import { nextLate, nextTally } from '../logic/tally.js';
import { endedAt, nextSuspect } from '../logic/report.js';
import { checkSeals, checkSigned, isUnpacked, sealMark, sealRows, sealer } from '../logic/trust.js';
import { finishRenf, graceOpen, renfState } from '../logic/reinforce.js';
import { receivedKey } from '../logic/received.js';
import { apply, applyCount, fetchRows, pickRows, publicRecords } from '../port.js';
import { failure } from '../errors.js';
import { updateJournalNote } from './journals.js';
import { PASS_NOTE, YIELD_MS, inflow, looks, pulled, run, sealsSeen } from './pass-state.js';

// Lignes relues par leur numéro après un dépliage, au plus (au-delà, le journal est relu en entier) : la demande tient dans l'adresse.
const PICK_MAX = 200;
// Lignes reçues dépliées par passage, au plus ; au-delà de FLOOD_PER_MIN lignes reçues par minute,
// l'arrivée est anormale (le webhook n'en dépose que quelques-unes) : la carte le signale.
const RAW_BATCH = 500;
const FLOOD_PER_MIN = 600;

// Lien public : lit les instantanés de l'export dans la table Synchro de la SOURCE, sans
// identifiant, et ajoute au journal ce qui a changé, comme l'aurait fait un webhook. Les
// instantanés ne sont relus que si leur empreinte (taille et CRC-32, une petite ligne à part) a
// changé depuis la dernière lecture de cette page. Rend vrai si quelque chose est arrivé.
export async function pull(note, journal) {
  const read = kind => publicRecords(note.base, SYNC_TABLE, { [EXPORT_COL]: [note.export], [TYPE_COL]: [kind] });
  const marks = await read(KIND.mark);
  const seen = JSON.stringify(marks.map(r => [r.fields[TABLE_COL], r.fields[LIST_COL]]).sort());
  if (pulled.get(journal) === seen) return false;
  const { actions, tooBig, absent } = planPull({ records: await read(KIND.full), journalRows: await fetchRows(journal), journalTable: journal });
  await apply(actions);
  // Tables que la SOURCE a mises en attente (une colonne lue n'existe plus chez elle, voir renames.js) ; pas de clé sans attente.
  const waits = Object.keys(absent).length ? absent : undefined;
  if (JSON.stringify(tooBig) !== JSON.stringify(note.tooBig || []) || JSON.stringify(waits) !== JSON.stringify(note.absent)) {
    await updateJournalNote(journal, n => ({ ...n, tooBig, absent: waits }), PASS_NOTE);
  }
  pulled.set(journal, seen);
  return actions.length > 0;
}

// Arrivée anormale : plus de FLOOD_PER_MIN lignes reçues par minute depuis le passage précédent.
// Le premier passage d'un chargement ne peut pas le dire (on ne sait pas depuis quand elles sont là).
function flooded(journal, raw) {
  const at = nowS();
  const was = inflow.get(journal);
  inflow.set(journal, { ids: new Set(raw.map(r => r.id)), at });
  if (!was) return false;
  return raw.filter(r => !was.ids.has(r.id)).length > FLOOD_PER_MIN * Math.max(1, (at - was.at) / 60);
}

// Clé de signature de l'export reçu (voir receivedKey) et sceau des lignes dépliées (voir trust.js).
// Première fois avec une clé, ou clé changée par une nouvelle invitation : les lignes dépliées
// déjà là sont scellées avec elle (confiance à ce moment-là) et son empreinte notée (`sceau`). Une
// fois notée, une clé introuvable (destination effacée, description vidée) arrête la recopie de ce
// journal, au lieu de tout accepter. Sans clé jamais vue (réception d'avant la 0.8, lien public) :
// rien n'est vérifié. Rend { key, seal, note }.
export async function sealing(schema, journal, note) {
  const key = note.mode === 'public' ? '' : receivedKey(schema, journal, note);
  if (!key) {
    if (note.sceau) throw failure('keyLost');
    return { key: '', seal: null, note };
  }
  const seal = await sealer(key);
  const mark = await sealMark(seal);
  if (note.sceau === mark) return { key, seal, note };
  sealsSeen.delete(journal);
  const sealed = await sealRows((await fetchRows(journal)).filter(isUnpacked), note.export, seal);
  await apply(chunk(sealed).map(part => ['BulkUpdateRecord', journal, part.map(r => r.id), { [SEAL_COL]: part.map(r => r[SEAL_COL]) }]));
  return { key, seal, note: await updateJournalNote(journal, n => ({ ...n, sceau: mark }), PASS_NOTE) };
}

// Lignes du journal sans les lignes dépliées au sceau faux (`forged`, numéros) : ajoutées par la
// clé du formulaire sans passer par le dépliage. Sans sceau (voir sealing) : toutes.
export async function trusted(journal, note, rows, seal) {
  if (!seal) return { rows, forged: [] };
  if (!sealsSeen.has(journal)) sealsSeen.set(journal, new Map());
  const { kept, forged } = await checkSeals(rows, note.export, seal, sealsSeen.get(journal));
  return { rows: kept, forged };
}

// Déplie ce qui est arrivé (lignes scellées, voir sealing), efface les lignes au sceau faux, et note
// dans le journal ce qui manque encore, les arrivées suspectes (lignes rejetées ou au sceau faux,
// flot anormal) et la fin de l'envoi annoncée par la SOURCE (`ended`, heure ; effacée si des
// données arrivent ensuite). Avec la clé de signature, les lignes mal signées sont rejetées. Rend
// la note à jour, les lignes du journal, s'il reste des lignes reçues pour le passage suivant, ce que
// l'horloge de ce poste a fait attendre (`clock`, voir planUnpack : jamais noté dans le journal, c'est l'affaire du poste), et les
// lignes reçues lues en commençant (`firstRaw`, leurs numéros : voir journalMarks). C'est la seule lecture du journal entier du passage.
export async function unpack(journal, { key, seal, note: known }) {
  let note = known;
  let rows = await fetchRows(journal);
  const raw = rows.filter(isRaw);
  const firstRaw = new Set(raw.map(r => r.id));
  const flood = flooded(journal, raw);
  // Un partage en cours de renforcement accepte, 7 jours au plus, l'ancien envoi sans signature ; la première
  // livraison signée avec la nouvelle clé finit le renforcement (voir reinforce.js).
  const { bad, bare, sure, signed } = key && raw.length ? await checkSigned(raw, key, note.export, { grace: graceOpen(note, nowS()) }) : {};
  if (signed && ['pending', 'expired'].includes(renfState(note, nowS()))) note = await updateJournalNote(journal, n => finishRenf(n, nowS()), PASS_NOTE);
  const plan = planUnpack(rows, journal, { exportId: note.mode === 'public' ? null : note.export, max: RAW_BATCH, now: nowS(), bad, bare, sure });
  if (await otherWorks(journal, note, rows, seal) && plan.removed.length) throw RACED;
  if (plan.actions.length) {
    run.lastArrival = Date.now();
    rows = await writeUnpacked(journal, rows, plan, seal ? await sealRows(plan.added, note.export, seal) : plan.added);
  }
  const checked = await trusted(journal, note, rows, seal);
  rows = checked.rows;
  if (checked.forged.length) await apply(chunk(checked.forged).map(ids => ['BulkRemoveRecord', journal, ids]));
  // Des lignes brutes lues sans que l'horloge de ce poste ait rien retenu : elle est à l'heure (voir clockNotice).
  const clock = plan.clock || (plan.removed.length ? { late: 0, held: 0 } : undefined);
  if (!plan.actions.length && !checked.forged.length) return { note, rows, left: 0, clock, firstRaw };
  const noted = await plainly(() => noteArrivals(journal, note, { plan, forged: checked.forged.length, flood, rows }));
  return { note: noted, rows, left: plan.left, clock, firstRaw };
}

// Écritures ordinaires d'un passage (le dépliage et ce qu'il note, la recopie d'une table, le nettoyage) : après elles, un second
// passage n'aurait rien à faire. Toute autre écriture faite pendant le passage d'un journal (colonne ajoutée, note d'une table,
// fichier déposé, cellule complétée, refus corrigé…) peut en appeler une autre : le passage suivant vient alors sans attendre (voir
// consolidate). Comptées par différence, pour ne dépendre d'aucune liste de cas.
export async function plainly(work) {
  const before = applyCount();
  try {
    return await work();
  } finally {
    run.plainWrites += applyCount() - before;
  }
}

// Un autre poste a déplié ces lignes le premier (voir claimActions), ou déplie ce journal (voir otherWorks) : ce passage laisse ce
// journal, il y revient au coup d'œil suivant.
export const RACED = Symbol('raced');

// Un autre poste a recopié des versions que ce passage allait marquer, et fait le ménage (voir planPurge) : Grist refuse tout le lot
// (une écriture qui change une ligne disparue). Ce n'est pas une panne : le travail est fait.
export const OVERTAKEN = Symbol('overtaken');
export async function marksGone(journal, actions) {
  const ids = updatedIds(actions, journal);
  return ids.length > 0 && takenByOther(journal, ids).catch(() => false);
}

export const roleOf = (journal) => {
  if (!looks.roles.has(journal)) looks.roles.set(journal, { held: false, strikes: 0 });
  return looks.roles.get(journal);
};

// Un autre poste déplie-t-il ce journal ? Oui si le journal porte des lignes dépliées plus récentes que tout ce que le passage
// précédent de cette page a laissé (elle ne les a donc pas écrites), au sceau juste quand il y a une clé : une ligne posée par la clé
// du formulaire ne passe pas pour le travail d'un poste, la ligne d'essai du lien non plus (ni reçue ni dépliée : prise pour le
// travail d'un autre, elle faisait attendre une minute le tout premier envoi). Les sceaux sont vérifiés à part (`checkSeals` oublie
// ceux des lignes qu'on ne lui montre pas). Vrai : cette page lui laisse le pas (voir yieldStep), et le passage ne déplie rien. Un
// passage demandé par la personne, ou qui reprend une ligne que personne n'a prise, ne laisse le pas à personne.
async function otherWorks(journal, note, rows, seal) {
  const known = looks.known.get(journal);
  const taken = looks.forced.delete(journal);
  // Reprise d'une ligne que personne n'a traitée dans les temps : cette page ne compte plus sur un autre poste.
  if (taken) looks.yields.delete(journal);
  const forced = looks.forcedAll || taken || looks.seats.get(journal) === 'front';
  const beyond = known ? rows.filter(row => isUnpacked(row) && row.id > known.topId) : [];
  const foreign = beyond.length > 0 && (!seal || (await checkSeals(beyond, note.export, seal)).kept.length > 0);
  const role = roleOf(journal);
  const { yields, strikes } = yieldStep({ foreign, held: role.held, strikes: role.strikes, forced });
  role.strikes = strikes;
  if (yields) looks.yields.set(journal, Date.now() + YIELD_MS);
  return yields;
}

// Écrit le dépliage (`added` : les lignes dépliées, scellées s'il y a une clé) et rend les lignes du journal après lui, sans le
// relire en entier quand Grist dit les numéros des lignes ajoutées : celles lues en commençant, moins les lignes reçues effacées,
// plus les lignes ajoutées, relues par leur numéro. Si Grist refuse le lot parce qu'un autre poste a déjà effacé ces lignes reçues,
// rien n'est écrit : RACED.
async function writeUnpacked(journal, rows, plan, added) {
  const actions = [...claimActions(journal, rows, plan.removed), ...unpackActions(journal, added, plan.removed)];
  let result;
  try {
    result = await plainly(() => apply(actions));
  } catch (e) {
    if (await takenByOther(journal, plan.removed)) throw RACED;
    throw e;
  }
  if (plan.removed.length) {
    // Cette page a déplié : c'est elle qui travaille.
    looks.yields.delete(journal);
    roleOf(journal).held = true;
  }
  const gone = new Set(plan.removed);
  const kept = rows.filter(r => !gone.has(r.id));
  const ids = addedIds(actions, result);
  if (ids && !ids.length) return kept;
  const picked = ids && ids.length <= PICK_MAX ? await pickRows(journal, { filter: { id: ids } }) : null;
  if (picked && picked.length === ids.length) return [...kept, ...picked.sort((a, b) => a.id - b.id)];
  return fetchRows(journal);
}

// Des lignes reçues que ce passage allait effacer ne sont plus dans le journal : un autre poste les a dépliées.
async function takenByOther(journal, removed) {
  const asked = removed.slice(0, PICK_MAX);
  const still = await pickRows(journal, { filter: { id: asked } });
  if (still) return still.length < asked.length;
  const present = new Set((await fetchRows(journal)).map(r => r.id));
  return removed.some(id => !present.has(id));
}

// Ce que le dépliage note dans le journal (voir unpack) ; rend la note à jour.
async function noteArrivals(journal, note, { plan, forged, flood, rows }) {
  const rejected = plan.rejected + forged;
  const gaps = nextGaps(note, plan);
  // Tables que la SOURCE a mises en attente (une colonne lue n'existe plus chez elle, voir renames.js) ; pas de clé sans attente.
  // Par lien public, c'est la lecture des instantanés qui le note (voir pull) : rien n'y touche ici.
  const viaLink = note.mode === 'public';
  const absent = viaLink ? {} : nextAbsent(note.absent, plan.absent, note.tables.map(tb => tb.table));
  const waits = viaLink ? note.absent : Object.keys(absent).length ? absent : undefined;
  if (rejected || flood) gaps.suspect = nextSuspect(note.suspect, rejected, flood, nowS());
  const ended = endedAt(note, plan, nowS());
  // Nombre de clés annoncé par la SOURCE pour chaque table (voir tally.js) ; pas de clé 'tally' sans annonce.
  const announced = withLate(nextTally(note.tally, plan.tally, note.tables.map(tb => tb.table)), note.tally, plan.recent, rows);
  const tally = Object.keys(announced).length ? announced : undefined;
  if (!gaps.suspect && ended === note.ended && JSON.stringify(gaps) === JSON.stringify({ missing: note.missing || {}, big: note.big || {} })
    && JSON.stringify(tally) === JSON.stringify(note.tally) && JSON.stringify(waits) === JSON.stringify(note.absent)) return note;
  await updateJournalNote(journal, n => ({ ...n, ...gaps, ended, tally, absent: viaLink ? n.absent : waits }), PASS_NOTE);
  return { ...note, ...gaps, ended, tally, absent: waits };
}

// Les lignes en retard (voir tally.js) de chaque table annoncée : celles que la note garde déjà (`was`) et les dernières
// modifications des lots arrivés (`recent`) que les versions du journal (`rows`) n'ont pas rattrapées. Rien n'est lu
// tant que ni la note ni les lots n'en parlent : un dépliage ordinaire ne coûte rien de plus.
function withLate(announced, was = {}, recent = {}, rows = []) {
  const tables = Object.keys(announced).filter(table => (was[table] || {}).late || (recent[table] || []).length);
  if (!tables.length) return announced;
  const groups = rowsByTable(rows);
  const next = { ...announced };
  for (const table of tables) {
    const late = nextLate((was[table] || {}).late, recent[table] || [], groups.get(table) || []);
    const entry = { ...next[table] };
    delete entry.late;
    next[table] = Object.keys(late).length ? { ...entry, late } : entry;
  }
  return next;
}
