// CIBLE : la recopie, tant qu'un éditeur a la page du widget ouverte. Toutes les 10 secondes, le
// widget regarde si quelque chose attend (voir due : les tables que Grist dit changées, ou un coup
// d'œil sur la dernière ligne de chaque journal) ; alors, et au moins toutes les 5 minutes, chaque
// journal est déplié, recopié dans ses destinations, puis nettoyé (un « passage », qui lit le journal
// en entier, une fois). Le résultat de chaque passage est gardé ici pour l'onglet.
import {
  APPLIED_COL, ARCHIVE_COL, DELETE_COL, EXPORT_COL, HUB, KEY_COL, KIND, LIST_COL, LOT_COL, RESEND_COL, SCHEMA_COL, SEAL_COL, SYNC_TABLE, TABLE_COL, TYPE_COL, chunk, isBlank, isTrue, nowS,
  randomHex, sleep,
} from '../logic/common.js';
import { exportTables, returnExportTables } from '../logic/exports.js';
import {
  awaitingPartner, claimActions, clockNotice, currentRows, destColumns, expandRows, hasSchema, isRaw, nextAbsent, nextGaps, planPull, planPurge, planUnpack, rowsByTable, sentColumns, touchedTables,
  unpackActions,
} from '../logic/journal.js';
import { copyColumns, destRefs, droppedColumns, exchangeRules, followRenames, keepTimes, manualEdits, planConsolidation, receivedColumns, refusedGaps, restoreActions, rowNumbers, writtenKeys, changedMeanwhile, unchangedGuard } from '../logic/consolidation.js';
import { WINDOW_S } from '../logic/formulas.js';
import { resendValue } from '../logic/resend.js';
import { addedIds, changeVerdict, idsBeyond, journalMarks, markedRows, nextCompare, openVerdict, removedIds, rowMark, updatedIds, yieldStep } from '../logic/rhythm.js';
import { nextLate, nextTally, tallyDue, tallyGap } from '../logic/tally.js';
import { citedFiles, fillActions, resolveRows, short, waitingVersions } from '../logic/files.js';
import { decideLinks, fillLinks, linkActions, planLinks, resolveLinks, targetRows, textFill, unlinkActions } from '../logic/links.js';
import { backfillActions, acknowledged, structureChanges } from '../logic/structure.js';
import { adoptionPreview, adoptionStep } from '../logic/adopt.js';
import { matchReport, mergeActions } from '../logic/match-report.js';
import { columnAliases } from '../logic/renamed.js';
import { formulaColumns } from './formulas.js';
import { cardShape, driftResult, endedAt, exportShape, filesSummary, historyShape, nextSuspect, offersOf, tableResult, wrote } from '../logic/report.js';
import { apply, applyCount, docChanges, docIdentity, fetchRows, isOwner, page, pickRows, prefs, publicRecords, readSchema, t, withLock } from '../port.js';
import { retainCutoff } from '../logic/clean.js';
import { forgetOld } from './forget.js';
import { updateJournalNote, upgradeJournal } from './journals.js';
import { moveNotes } from '../note-move.js';
import { addDestColumnsActions, missingColumns, optionActions, receivedJournals, receivedKey, restyleOptionActions, valueChoiceActions } from '../logic/received.js';
import { checkSeals, checkSigned, isUnpacked, sealMark, sealRows, sealer } from '../logic/trust.js';
import { finishRenf, graceOpen, renfState } from '../logic/reinforce.js';
import { noteHeldFiles } from '../source/files.js';
import { attachments, receiveFiles } from './files.js';
import { styleColumns } from './style.js';
import { describeColumns } from './describe.js';
import { layoutColumns } from './layout.js';
import { ensureSyncTable, readSourceNote, syncRows } from '../source/synchro.js';
import { stopReturn, wireExchange } from '../exchange.js';
import { errorText, failure, noteError } from '../errors.js';

const POLL_MS = 10000;
const IDLE_MS = 60000;
// Quand Grist dit ce qui a changé (voir due), un passage sans changement ne sert qu'aux tâches à
// échéance (marques de refus, fichiers à retenter) : toutes les 5 minutes. Un passage relit chaque
// journal en entier (mesuré : 16 Mo pour deux réceptions de 10 000 lignes).
const QUIET_MS = 300000;
// Sans la comparaison de Grist (tout éditeur qui n'est pas propriétaire) : un coup d'œil sur les journaux (voir glance) toutes les
// POLL_MS tant que des lignes arrivent, puis toutes les LOOK_IDLE_MS. S'il reste sans réponse LOOK_TRIES fois de suite, la page
// reprend pour LOOK_OFF_MS le rythme d'avant (un passage par minute).
const LOOK_IDLE_MS = 30000;
const LOOK_TRIES = 3;
const LOOK_OFF_MS = 600000;
// Plusieurs pages ouvertes sur le même document : une seule déplie chaque envoi (voir writeUnpacked). Celle qui voit un autre poste
// faire ce travail lui laisse le pas pendant YIELD_MS, renouvelé chaque fois qu'elle le revoit faire : elle ne prend une ligne reçue
// que si l'autre poste ne l'a pas prise (voir openVerdict, TAKEOVER_MS), et son écran ne se met à jour qu'à l'accalmie. Laisser le
// pas à un poste parti ne coûte qu'une attente de TAKEOVER_MS, une fois : d'où une heure, pour qu'un changement isolé après un long
// calme ne fasse pas relire le journal à tous les postes.
const YIELD_MS = 3600000;
// Onglet en arrière-plan : la page reste en secours et ne regarde les journaux qu'une fois par minute (voir dueHidden).
const HIDDEN_MS = 60000;
// Lignes relues par leur numéro après un dépliage, au plus (au-delà, le journal est relu en entier) : la demande tient dans l'adresse.
const PICK_MAX = 200;
// Ce qu'un passage note dans un journal (ce qui manque, le bilan, ses marques, les fiches des tables) : le passage suivant le
// recalcule, de ce poste ou d'un autre. Écrit sans marque ni vérification (voir note-keeper.js) : le rejouer plus tard
// remettrait une valeur périmée.
const PASS_NOTE = { light: true };
// Décision prise pendant un passage : le suivant est relancé dès que celui-ci finit.
const DECIDE_RETRY_MS = 300;
// Lignes reçues dépliées par passage, au plus ; au-delà de FLOOD_PER_MIN lignes reçues par minute,
// l'arrivée est anormale (le webhook n'en dépose que quelques-unes) : la carte le signale.
const RAW_BATCH = 500;
const FLOOD_PER_MIN = 600;
// Une destination dont le journal n'a pas changé n'est relue, pour y voir les retouches faites à la
// main, que si Grist dit qu'elle a changé (voir due), au retour sur la page, sur « Synchroniser »,
// et au plus tard au bout de 5 minutes.
const REREAD_MS = 300000;
// Refus corrigé, chez le document qui administre un Échange : la demande d'envoi posée au lot
// (Synchro_Renvoi, marque FIX_MARK suivie de l'heure) est effacée au premier passage après
// FIX_HOLD_S secondes ; l'envoi est parti depuis longtemps (Grist le met en file aussitôt).
const FIX_MARK = 'refus';
const FIX_VALUE = new RegExp(`^${FIX_MARK}(\\d+):`);
const FIX_HOLD_S = 60;

// Ce que l'onglet montre. `results` : dernier passage par journal ({ at, rows, gaps } ; { at,
// error, text } en cas d'erreur) et par table reçue (clé `journal|table` : { at, text, table,
// stats, recent, dest, copyCols, labelCol, labelCols, types, drift, droppedCols, driftCount,
// driftGone, pending, gaps, files, matching }, ou { at, error, text } ; voir tableResult dans
// logic/report.js). `drift` : les premières lignes retouchées à la main (SHOWN), `droppedCols` :
// les colonnes reçues effacées ici ([colonne du journal, d'ici]), `driftCount` : le nombre de
// retouches en tout (cellules, lignes et colonnes effacées), `driftGone` : celui des lignes
// effacées. Échange administré ici : `pending`, les changements d'un participant à valider ;
// `gaps`, les lignes refusées restées différentes chez lui (voir planConsolidation). `files` :
// pièces jointes attendues, trop grosses ({ waiting, big, public }). `matching` : valeurs répétées à la SOURCE et doublons de la colonne
// de rattachement (null s'il n'y en a pas, voir match-report.js). `offers` : tables proposées
// par journal ([{ table, columns, n }]). `readOnly` : le document refuse l'écriture (lecteur).
// `lastVisit` : date de la visite précédente sur ce document (secondes), ou 0.
// `failure` : le passage de recopie lui-même échoue (hors d'un journal : schéma illisible, Grist injoignable, droits) ; { n (échecs de
// suite), text, at }. Rien d'autre ne le dit à l'écran : un passage qui échoue laisse chaque carte sur son dernier état (« À jour »).
export const state = { results: new Map(), offers: new Map(), readOnly: false, viewer: false, lastVisit: null, failure: null };
// Nombre d'échecs de suite à partir duquel l'onglet le dit (un seul : le document qui se recharge, un réseau qui tousse une seconde).
export const FAILURE_SHOWN = 2;
const failureShown = () => Boolean(state.failure && state.failure.n >= FAILURE_SHOWN);
// Après un échec, le passage suivant ne attend pas un changement que Grist signalerait (il a déjà été vu et consommé) ni les 5 minutes
// du repos : il revient à intervalles croissants (10 s, 20 s, 40 s… au plus 2 minutes).
const RETRY_MIN_MS = 10000;
const RETRY_MAX_MS = 120000;
let retryAt = 0;
export const retryDelay = n => Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** Math.max(0, n - 1));
// Échange : le lot reconnaît les lignes d'une recopie à leurs clés et à son heure (voir origin, formulas.js). La formule d'une
// version antérieure du widget n'a que l'heure de la dernière recopie : une seconde recopie dans sa fenêtre (WINDOW_S) ferait
// repartir les lignes de la première avec l'heure de la recopie, qui l'emporterait sur des modifications plus récentes. Elle
// attend alors que la fenêtre soit passée, tant que la formule n'est pas à jour (un propriétaire la réécrit à sa recopie).
const SWAP_SPACING_MS = (WINDOW_S + 1) * 1000;
let swapWrittenAt = 0;
let formulasTried = false;
async function afterSwapWindow() {
  const left = swapWrittenAt + SWAP_SPACING_MS - Date.now();
  if (left > 0) await sleep(left);
}
const knowsOrigins = schema => (schema.columns(SYNC_TABLE).find(c => c.colId === LOT_COL)?.formula || '').includes('def origin(r):');
async function spacingNeeded(schema) {
  if (knowsOrigins(schema)) return false;
  if (formulasTried || !(await isOwner().catch(() => false))) return true;
  formulasTried = true;
  await ensureSyncTable().catch(noteError);
  return !knowsOrigins(await readSchema());
}

export const tableKey = (journal, table) => `${journal}|${table}`;
// Refus de Grist faute de droits (lecteur) : le widget passe en lecture seule.
export const isAccessError = e => /access|denied|blocked|permission/i.test(e.message);

let busy = false;
let lastArrival = Date.now(); // dernière arrivée dans un journal (ou retour sur la page)
let lastPass = 0; // début du dernier passage
// Coup d'œil sur le document (voir due) : son état au coup d'œil précédent (`hash`), les journaux
// et destinations du dernier passage (`tables`), ses journaux recopiés (`journals`), un journal en lien public (`pull`) ; `compare`
// passe à faux si Grist refuse la comparaison, ou n'y répond pas trois fois de suite (`fails`). `own` : le dernier passage de cette
// page a écrit dans le document sans que le repère ait pu être remis après ses écritures (voir markOwnWrites) : ce que Grist dira
// changé au coup d'œil suivant vient alors, au moins en partie, d'elle. `owed` : journaux touchés pendant le dernier passage, à
// regarder au coup d'œil suivant.
const watch = { hash: '', tables: new Set(), journals: [], pull: false, compare: true, fails: 0, own: false, owed: [] };
export const comparing = () => watch.compare; // pour le diagnostic
// Coup d'œil sur les journaux (voir glance) : ce que le dernier passage a laissé de chacun (`known`, voir journalMarks), les versions
// qu'un autre poste est en train de recopier (`waited`), un passage dû au coup d'œil suivant (`again` : le dernier n'a pas tout fini),
// l'heure du prochain passage qui ne sert qu'à mettre l'écran à jour (`refreshAt`, 0 : aucun), celles des derniers coups d'œil sans
// la comparaison de Grist (`at`, et `deepAt` pour celui qui regarde aussi la dernière ligne), et les coups d'œil restés sans réponse.
// `waited` : journal -> { mark, id, since }, la ligne ouverte que cette page laisse à un autre poste, et depuis quand.
// `yields` : les journaux qu'un autre poste recopie (journal -> heure jusqu'à laquelle cette page lui laisse le pas).
// `roles` : journal -> { held, strikes } : cette page y a déplié et n'a laissé le pas à personne depuis (`held`), et combien de
// passages de suite elle y a vu le travail d'un autre poste (voir yieldStep). `forced` : les journaux dont le prochain passage
// reprend une ligne qu'aucun poste n'a prise ; `forcedAll` : le passage en cours a été demandé par la personne (voir
// consolidateAll). `behind` : un passage a laissé un journal à un autre poste sans mettre sa carte à jour : l'écran est à refaire.
// `calm` : coups d'œil de suite sans ligne laissée à un autre poste ; l'écran d'une page qui ne travaille pas n'est refait qu'au
// second (une accalmie : refaire l'écran pendant que l'autre poste recopie, c'est écrire en même temps que lui).
// `hidden` : le dernier coup d'œil a été jeté onglet caché (la page est alors patiente pour tous les journaux), à `hiddenAt`.
// `seats` : réception en lecture seule (voir lockAclRules), où seul un propriétaire recopie : sa page ne laisse le pas à personne
// ('front'), celle d'un autre lui laisse toujours une ligne reçue le temps de TAKEOVER_MS ('back').
const looks = {
  known: new Map(), waited: new Map(), yields: new Map(), roles: new Map(), forced: new Set(), forcedAll: false, behind: false,
  calm: 0, seats: new Map(), again: false, refreshAt: 0, at: 0, deepAt: 0, fails: 0, offUntil: 0, hidden: false, hiddenAt: 0,
};
const patientFor = (journal, now) => looks.seats.get(journal) !== 'front' && (looks.hidden || looks.seats.get(journal) === 'back' || now < (looks.yields.get(journal) || 0));
export const looking = () => looks.fails === 0 && Date.now() >= looks.offUntil; // pour le diagnostic : le coup d'œil sur les journaux répond
let onChange = async () => {}; // l'onglet, redessiné quand un passage a changé quelque chose
const inflow = new Map(); // journal -> { ids, at } : lignes reçues vues au passage précédent
const settled = new Map(); // `journal|table` -> { signature, at, dest, deps } : journal déjà recopié sans effet (`deps` : tables visées par ses Références)
const lastRead = new Map(); // `journal|table` -> { numbers, drift, … matching } : numéros de ligne, retouches et doublons du rattachement, à la dernière lecture
const blocked = new Map(); // `journal|table` -> lignes gardées par le dernier verrou qui a échoué (voir unchangedGuard)
const pulled = new Map(); // journal -> empreintes des instantanés publics déjà lus
const stopped = new Set(); // Échanges coupés par l'autre document dont l'envoi de retour est arrêté
const decided = new Map(); // `journal|version` -> 'accepter' ou 'refuser', jusqu'au passage qui l'applique
let choices = new Map(); // les décisions prises en compte par le passage en cours

export function startAutoConsolidation(render) {
  onChange = render;
  // Le coup d'œil suivant est armé quoi qu'il arrive : un échec isolé (réponse de Grist perdue, dessin raté) ne doit jamais
  // arrêter la recopie jusqu'à ce que la page soit rouverte (audit du 25 novembre : la boucle s'arrêtait sans un mot).
  const tick = async () => {
    try {
      if (page.visible() ? await due() : await dueHidden()) await consolidateAll();
    } catch (e) {
      console.warn(e);
      noteError(e);
    } finally {
      setTimeout(tick, POLL_MS);
    }
  };
  setTimeout(tick, POLL_MS);
  page.onShow(() => {
    lastArrival = Date.now();
    consolidateAll({ reread: true });
  });
}

// Un passage est-il dû ? Grist dit quelles tables ont changé depuis le coup d'œil précédent (docChanges) : une destination retouchée
// à la main (elle est alors relue), le schéma, ou un journal. Un journal touché ne vaut pas un passage à lui seul : ce peut être
// l'écriture de cette page, ou le travail d'un autre poste ; la page y jette un coup d'œil (voir glance) et ne passe que si une ligne
// l'attend. Sinon un passage toutes les QUIET_MS. Quand Grist refuse la comparaison (tout éditeur qui n'est pas propriétaire), ou n'y
// répond pas (réponse bloquée en route, réseau coupé : `rhythm.js` ; après COMPARE_TRIES coups d'œil sans réponse de suite, la
// comparaison est laissée), le coup d'œil sur les journaux la remplace (voir withoutCompare). Un lien public, que rien ne signale
// ici, garde son rythme : toutes les POLL_MS tant que des lignes arrivent, puis toutes les minutes.
async function due() {
  if (busy) return false; // un passage en cours : le coup d'œil attend le suivant
  looks.hidden = false;
  if (state.failure) {
    if (Date.now() < retryAt) return false;
    settled.clear(); // ce que Grist a signalé depuis l'échec n'a pas été relu : tout l'est
    return true;
  }
  const now = Date.now();
  const elapsed = now - lastPass;
  const steady = elapsed >= (now - lastArrival > IDLE_MS ? IDLE_MS : POLL_MS);
  if (watch.compare) {
    const changes = await docChanges(watch.hash).catch(() => ({ hash: watch.hash, tables: null }));
    const verdict = changeVerdict(changes, watch.hash);
    ({ fails: watch.fails, keep: watch.compare } = nextCompare(watch.fails, verdict));
    if (verdict === 'answered') {
      const touched = changes.hash === watch.hash ? [] : touchedTables(changes.tables, watch.tables);
      const mine = watch.own;
      watch.hash = changes.hash;
      watch.own = false;
      if (touched === null) settled.clear();
      else for (const [key, was] of settled) if ([was.dest, ...(was.deps || [])].some(table => touched.includes(table))) settled.delete(key);
      if (elapsed >= QUIET_MS || touched === null || looks.again || (watch.pull && steady)) return true;
      return afterCompare(touched, mine, now);
    }
  }
  if (elapsed >= QUIET_MS || looks.again || (watch.pull && steady)) return true;
  return withoutCompare(steady, now);
}

// Onglet en arrière-plan : la page reste en secours. Une fois par HIDDEN_MS, elle demande à Grist la plus récente ligne ouverte de
// chaque journal (une ligne), toujours patiente (voir patientFor) : elle ne passe que si une ligne reçue attend depuis TAKEOVER_MS
// (WAIT_MS pour une version dépliée) sans qu'une page visible s'en soit chargée, et son passage ne laisse alors le pas à personne.
// Ni passage de routine, ni lien public, ni écran à refaire : personne ne la regarde. Sans réponse de Grist, ou avec un port qui ne
// sait pas lire quelques lignes, elle ne fait rien (comme avant la 5.10.0). Le navigateur peut ralentir ou endormir un onglet caché :
// ce secours n'est pas une promesse.
async function dueHidden() {
  const now = Date.now();
  if (busy || now - looks.hiddenAt < HIDDEN_MS) return false;
  looks.hiddenAt = now;
  looks.hidden = true;
  if (state.failure) {
    if (now < retryAt) return false;
    settled.clear();
    return true;
  }
  if (!watch.journals.length) return false;
  const verdicts = await Promise.all(watch.journals.map(journal => glance(journal, false)));
  return verdicts.includes('work');
}

// Coup d'œil sur un journal (voir openVerdict, rhythm.js) : la plus récente de ses lignes ouvertes, une seule ligne demandée à Grist.
// Si cette page laissait une ligne à un autre poste et qu'elle n'est plus la plus récente, une seconde demande dit si elle est encore
// ouverte : traitée, l'autre poste travaille, le pas lui est laissé (voir YIELD_MS) ; encore là après le délai, cette page s'en charge
// (`forced` : son passage ne laisse alors le pas à personne). `deep` : quand rien n'a changé parmi les lignes ouvertes, la page demande
// aussi les lignes qui suivraient la dernière qu'elle connaît (voir idsBeyond) : un autre poste a pu tout déplier et recopier depuis
// son dernier passage, et son écran est alors en retard ('changed'). 'mute' : Grist n'a pas répondu, ou le port ne sait pas lire
// quelques lignes.
async function glance(journal, deep) {
  const open = await pickRows(journal, { filter: { [APPLIED_COL]: [false] }, sort: '-id', limit: 1 });
  if (!open) return 'mute';
  const known = looks.known.get(journal);
  const newest = open[0] || null;
  const now = Date.now();
  let waited = looks.waited.get(journal) || null;
  if (waited && waited.mark !== rowMark(newest)) {
    const still = newest ? await pickRows(journal, { filter: { id: [waited.id], [APPLIED_COL]: [false] }, limit: 1 }) : [];
    if (!still) return 'mute';
    if (!still.some(row => rowMark(row) === waited.mark)) waited = null;
  }
  // La ligne que cette page attendait n'est plus ouverte : un autre poste l'a traitée, il travaille.
  if (looks.waited.has(journal) && !waited) looks.yields.set(journal, now + YIELD_MS);
  const verdict = openVerdict(known, newest, { waited, patient: patientFor(journal, now), now });
  if (verdict === 'wait') looks.waited.set(journal, waited || { mark: rowMark(newest), id: newest.id, since: now, raw: isRaw(newest) });
  else looks.waited.delete(journal);
  if (verdict === 'work' && waited) looks.forced.add(journal);
  if (verdict !== 'same' || !deep) return verdict;
  const beyond = await pickRows(journal, { filter: { id: idsBeyond(known.topId) }, limit: 1 });
  return beyond && beyond.length ? 'changed' : 'same';
}

// Passage qui ne sert qu'à mettre l'écran à jour (un autre poste a recopié) : rien ne presse, et jamais plus d'un par minute.
function scheduleRefresh(now) {
  looks.refreshAt ||= Math.max(now + POLL_MS, lastPass + IDLE_MS);
}
const refreshDue = now => looks.refreshAt > 0 && now >= looks.refreshAt;

// Grist a dit ce qui a changé (`touched`) ; `mine` : le dernier passage de cette page a écrit. Une destination ou le schéma changés
// sans qu'un journal le soit : une retouche à la main, relue tout de suite (sauf si c'est l'écriture de cette page). Un journal
// changé : un coup d'œil dit si une ligne attend cette page ; si c'est le travail d'un autre poste, l'écran suit plus tard.
// `watch.owed` : journaux que le dernier passage de cette page a touchés ; une ligne a pu s'y déposer pendant lui, un coup d'œil le dit.
async function afterCompare(touched, mine, now) {
  const owed = watch.owed;
  watch.owed = [];
  const journals = watch.journals.filter(journal => touched.includes(journal) || looks.waited.has(journal));
  if (looks.behind) scheduleRefresh(now);
  if (!journals.length && !mine && touched.length > 0) return true;
  const looked = watch.journals.filter(journal => journals.includes(journal) || owed.includes(journal));
  if (!looked.length) return calmRefresh([], now);
  const verdicts = await Promise.all(looked.map(journal => glance(journal, true)));
  if (verdicts.some(v => v === 'work' || v === 'mute')) return true;
  if ((journals.length && !mine) || verdicts.includes('changed')) scheduleRefresh(now);
  return calmRefresh(verdicts, now);
}

// Ce passage a écrit : l'état de Grist d'après ses écritures devient le repère des coups d'œil (une comparaison de plus, quelques
// millisecondes). Sans cela, Grist disait au coup d'œil suivant « la table a changé » sans que la page sache si c'était elle, et une
// retouche faite à la main dans les secondes qui suivaient une écriture de la page n'était relue qu'au passage de routine (QUIET_MS).
// Ce que Grist dit changé depuis le repère précédent mêle les écritures du passage et ce qui est arrivé pendant lui : un journal est
// regardé au coup d'œil suivant (`owed`), une destination que le passage a laissée telle quelle (`settled` ne garde que celles-là)
// a été retouchée par quelqu'un d'autre : elle est relue au coup d'œil suivant. Sans réponse de Grist : comme avant (`own`).
async function markOwnWrites(wrote) {
  watch.own = wrote;
  if (!wrote || !watch.compare || !watch.hash) return;
  const changes = await docChanges(watch.hash).catch(() => null);
  const touched = changes && changes.hash ? touchedTables(changes.tables, watch.tables) : null;
  if (!touched) return;
  Object.assign(watch, { hash: changes.hash, own: false, owed: watch.journals.filter(journal => touched.includes(journal)) });
  for (const [key, was] of settled) {
    const retouched = touched.includes(was.dest);
    if (!retouched && !(was.deps || []).some(table => touched.includes(table))) continue;
    settled.delete(key);
    if (retouched) looks.again = true;
  }
}

// L'écran est-il à refaire maintenant ? Pas tant qu'une ligne est laissée à un autre poste : il travaille, et un passage de cette
// page écrirait en même temps que lui. L'écran attend l'accalmie : deux coups d'œil de suite sans ligne laissée.
function calmRefresh(verdicts, now) {
  looks.calm = verdicts.includes('wait') ? 0 : looks.calm + 1;
  return looks.calm >= 2 && refreshDue(now);
}

// Sans la comparaison de Grist : un coup d'œil sur chaque journal. Tant qu'il n'a pas de réponse, la page garde le rythme d'avant
// (`steady` : toutes les POLL_MS tant que des lignes arrivent, puis toutes les minutes).
async function withoutCompare(steady, now) {
  if (now < looks.offUntil || !watch.journals.length) return steady;
  const recent = now - lastArrival <= IDLE_MS;
  if (!recent && !looks.waited.size && now - looks.at < LOOK_IDLE_MS) return looks.calm >= 2 && refreshDue(now);
  looks.at = now;
  const deep = now - looks.deepAt >= IDLE_MS;
  if (deep) looks.deepAt = now;
  const verdicts = await Promise.all(watch.journals.map(journal => glance(journal, deep)));
  if (verdicts.includes('mute')) {
    looks.fails = verdicts.every(v => v === 'mute') ? looks.fails + 1 : 0;
    if (looks.fails >= LOOK_TRIES) Object.assign(looks, { fails: 0, offUntil: now + LOOK_OFF_MS });
    return steady;
  }
  looks.fails = 0;
  if (verdicts.includes('work')) return true;
  if (looks.behind || verdicts.includes('changed')) scheduleRefresh(now);
  return calmRefresh(verdicts, now);
}

// Date de la visite précédente, retenue par navigateur et par document : la seule chose que le
// widget garde hors de Grist pour l'historique (aucune donnée des tables).
async function readLastVisit() {
  if (state.lastVisit !== null) return;
  const key = `visit.${(await docIdentity()).docId}`;
  state.lastVisit = Number(prefs.read(key)) || 0;
  prefs.write(key, String(Math.floor(nowS())));
}

// Oublie ce qui est gardé d'un journal (réception arrêtée).
export function forgetJournal(journal) {
  for (const key of [...state.results.keys()]) if (key === journal || key.startsWith(`${journal}|`)) state.results.delete(key);
  for (const map of [settled, lastRead, blocked]) for (const key of [...map.keys()]) if (key.startsWith(`${journal}|`)) map.delete(key);
  for (const map of [looks.known, looks.waited, looks.yields, looks.roles, looks.forced]) map.delete(journal);
  state.offers.delete(journal);
}

// ---------------------------------------------------------------------------------------------
// Un passage sur un journal

// Lien public : lit les instantanés de l'export dans la table Synchro de la SOURCE, sans
// identifiant, et ajoute au journal ce qui a changé, comme l'aurait fait un webhook. Les
// instantanés ne sont relus que si leur empreinte (taille et CRC-32, une petite ligne à part) a
// changé depuis la dernière lecture de cette page. Rend vrai si quelque chose est arrivé.
async function pull(note, journal) {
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

// Sceaux déjà vérifiés, par journal (voir checkSeals).
export const sealsSeen = new Map();

// Lignes du journal sans les lignes dépliées au sceau faux (`forged`, numéros) : ajoutées par la
// clé du formulaire sans passer par le dépliage. Sans sceau (voir sealing) : toutes.
async function trusted(journal, note, rows, seal) {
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
async function unpack(journal, { key, seal, note: known }) {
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
    lastArrival = Date.now();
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
let plainWrites = 0;
async function plainly(work) {
  const before = applyCount();
  try {
    return await work();
  } finally {
    plainWrites += applyCount() - before;
  }
}

// Un autre poste a déplié ces lignes le premier (voir claimActions), ou déplie ce journal (voir otherWorks) : ce passage laisse ce
// journal, il y revient au coup d'œil suivant.
const RACED = Symbol('raced');

// Un autre poste a recopié des versions que ce passage allait marquer, et fait le ménage (voir planPurge) : Grist refuse tout le lot
// (une écriture qui change une ligne disparue). Ce n'est pas une panne : le travail est fait.
const OVERTAKEN = Symbol('overtaken');
async function marksGone(journal, actions) {
  const ids = updatedIds(actions, journal);
  return ids.length > 0 && takenByOther(journal, ids).catch(() => false);
}

const roleOf = (journal) => {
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

// Colonnes d'une table reçue, avant sa recopie : celles qui arrivent (voir receivedColumns),
// celles effacées ici (notées ; l'Échange les recrée, comme avant : la destination repart vers
// l'autre document), et celles qui manquent à la destination, ajoutées tout de suite. Rend
// l'entrée à jour (correspondance, colonnes effacées, numéros des colonnes, Références décidées),
// les colonnes recopiées, leurs types, les colonnes de pièces jointes et celles qui sont des
// Références vers une table reçue (`links`, voir linkColumns).
async function prepareColumns(ctx, noted, tableRows) {
  const base = await addColumns(ctx, noted, tableRows);
  const { received, dropped, kept, made, own } = base;
  await refreshColumnOptions(ctx, base, tableRows);
  const { linked, laid, formulas } = await decideColumns(ctx, base, tableRows);
  const structure = ctx.exchange ? null : structureChanges({ ...laid, own }, { held: received.held, all: received.all, described: hasSchema(tableRows), here: ctx.schema.columns(received.entry.dest) });
  // Un clic sur « Appliquer » : les avis sont vus (voir acknowledged), et les colonnes créées à l'instant se remplissent.
  const ack = ctx.approve ? acknowledged(laid, structure) : laid.ack;
  const entry = { ...laid, ...(ack ? { ack } : {}), sends: received.sends.length ? received.sends : undefined, ...(received.doc ? { sourceDoc: received.doc } : {}), refs: destRefs(ctx.schema, received.entry.dest), dropped: dropped.length ? dropped.map(([, to]) => to) : undefined };
  const copyCols = copyColumns(received.sent.map(c => c.id), ctx.schema.columns(entry.dest), entry.map);
  const types = Object.fromEntries(received.sent.map(c => [c.id, c.type]));
  const created = ctx.approve ? made.map(id => ({ from: id, to: (received.entry.map || {})[id] || id })) : [];
  return { entry, dropped, copyCols, types, formulas, structure: ctx.approve ? null : structure, created, fileCols: copyCols.filter(([from]) => types[from] === 'Attachments'), links: linked.specs, relinkable: linked.text };
}

// Les colonnes qui arrivent, celles effacées ici et celles qui manquent à la destination, ajoutées tout de suite.
async function addColumns(ctx, noted, tableRows) {
  // La réception demande l'accord (`ask`) : les colonnes arrivées après coup attendent un clic (voir structure.js).
  const received = receivedColumns(noted, tableRows, ctx.schema, ctx.allowedFor(noted.dest), Math.floor(nowS()), { hold: ctx.ask && !ctx.approve, aliases: ctx.aliasesFor(noted.dest) });
  const dropped = ctx.exchange ? [] : droppedColumns(received.entry, received.sent, ctx.schema.columns(received.entry.dest).map(c => c.colId));
  const kept = received.sent.filter(c => !dropped.some(([from]) => from === c.id));
  const added = [...addDestColumnsActions(ctx.schema, received.entry.dest, kept, received.entry.map), ...archiveColumn(ctx, received.entry.dest)];
  const made = missingColumns(ctx.schema, received.entry.dest, kept, received.entry.map);
  const own = received.entry.own && made.length ? [...new Set([...received.entry.own, ...made])] : received.entry.own;
  if (added.length) {
    await apply(added);
    ctx.schema = await readSchema();
  }
  return { received, dropped, kept, made, own };
}

// Choix ajoutés à la SOURCE, format d'une colonne créée avant l'arrivée de sa description ; ou, sur
// demande (« Reprendre la mise en forme »), le style de chaque colonne reçue remis sur celui de la SOURCE.
async function refreshColumnOptions(ctx, { received, kept, own }, tableRows) {
  const again = ctx.restyle || {}; // « Reprendre depuis la SOURCE » : les éléments à reprendre ({ style, notes, table, formulas })
  const options = (again.style ? restyleOptionActions : optionActions)(ctx.schema, { ...received.entry, own }, kept);
  if (options.length) {
    await apply(options);
    ctx.schema = await readSchema();
  }
  // Pas de liste envoyée (export filtré) : les choix sont les valeurs reçues.
  const values = valueChoiceActions(ctx.schema, { ...received.entry, own }, kept, () => currentRows(tableRows));
  if (values.length) {
    await apply(values);
    ctx.schema = await readSchema();
  }
}

// Ce que la SOURCE décide pour les colonnes reçues, dans l'ordre : références, mise en forme, descriptions, ordre de la page, formules.
async function decideColumns(ctx, { received, kept, own }, tableRows) {
  const again = ctx.restyle || {};
  const linked = await linkColumns(ctx, { ...received.entry, own }, kept, tableRows, { relink: Boolean(again.links) });
  // Règles de mise en forme conditionnelle de la SOURCE (reconstruites, jamais copiées), et sa langue.
  const styled = await styleColumns(ctx, linked.entry, kept, { replace: Boolean(again.style) });
  // Descriptions des colonnes et de la table, envoyées par la SOURCE si l'export les porte.
  const described = await describeColumns(ctx, styled, destColumns(kept), { tableNote: received.tableNote, replace: Boolean(again.notes), replaceTable: Boolean(again.table) });
  // Ordre et colonnes cachées de la page de la table (voir layout.js) : décidés une fois pour les colonnes créées ici, puis sur « Reprendre depuis la SOURCE ».
  const laid = await layoutColumns(ctx, described, destColumns(kept), { replace: Boolean(again.layout) });
  // Formules de colonne : lues à chaque passage (la carte les montre), posées seulement sur « Reprendre depuis la SOURCE ».
  const formulas = await formulaColumns(ctx, laid, kept, { replace: Boolean(again.formulas) });
  return { linked, laid, formulas };
}

// Références conservées (voir links.js) : une colonne que la SOURCE envoie comme Référence ou Liste de références
// vers une autre table de l'export, créée ici en texte et encore vide, devient une Référence (une Liste de références)
// vers la table reçue (affichant la même colonne). Une colonne déjà remplie reste du texte ; dans les deux cas le sort
// est noté (`linked`) et la destination n'est plus relue pour cela. Jamais en Échange (les colonnes y vont dans les
// deux sens, par nom). Rend l'entrée à jour, les colonnes qui sont des Références (`specs`) et celles qui sont restées
// du texte (`text`, que « Refaire les références » convertit sur demande : `relink` les convertit toutes, remplies
// comprises, et leurs cellules reprennent la SOURCE). Une colonne dont la SOURCE ne garde plus le lien redevient du texte.
async function linkColumns(ctx, noted, sent, tableRows, { relink = false } = {}) {
  if (ctx.exchange) return { entry: noted, specs: [], text: [] };
  const plan = planLinks(ctx.schema, noted, sent, ctx.dests, { relink });
  let entry = noted;
  if (plan.undo.length) {
    await apply(unlinkActions(entry.dest, plan.undo));
    await apply(textFill({ journalRows: tableRows, destRows: await fetchRows(entry.dest), specs: plan.undo, destTable: entry.dest }));
    ctx.schema = await readSchema();
    entry = { ...entry, linked: (entry.linked || []).filter(id => !plan.undo.some(s => s.from === id)) };
  }
  if (!plan.todo.length) return { entry, specs: plan.ready, text: plan.text };
  const destRows = await fetchRows(entry.dest);
  const { convert, decided } = decideLinks(plan.todo, to => destRows.every(r => isBlank(r[to])), { all: relink });
  if (convert.length) {
    await apply(convert.flatMap(spec => linkActions(entry.dest, spec)));
    ctx.schema = await readSchema();
  }
  return {
    entry: { ...entry, linked: [...new Set([...(entry.linked || []), ...decided])] },
    specs: [...plan.ready, ...convert.map(spec => (relink ? { ...spec, relink: true } : spec))],
    text: [...plan.text, ...plan.todo.filter(spec => !convert.includes(spec))],
  };
}

// Réception en archive : la case des lignes parties de la SOURCE, ajoutée à la destination qui ne
// l'a pas (aussi quand l'option est choisie après coup).
const archiveColumn = (ctx, dest) => (ctx.archive && !ctx.schema.columns(dest).some(c => c.colId === ARCHIVE_COL)
  ? [['AddVisibleColumn', dest, ARCHIVE_COL, { type: 'Bool', label: t('recv.archive.col'), isFormula: false }]] : []);

// Recopie d'une table dans sa destination (voir prepareColumns pour ses colonnes). Rend l'entrée à
// jour (destination renommée, correspondance, colonnes effacées), les compteurs, les colonnes
// recopiées et leurs types, les numéros de ligne et les retouches faites à la main (lus après la
// recopie).
async function copyTable(ctx, noted) {
  const renamed = followRenames(noted, ctx.schema);
  if (!ctx.schema.has(renamed.dest)) return { entry: renamed, error: failure('destMissing', { dest: renamed.dest }) };
  const tableRows = ctx.groups.get(renamed.table) || [];
  const { entry, copyCols, types, dropped, fileCols, links, relinkable, formulas, structure, created } = await prepareColumns(ctx, renamed, tableRows);
  const present = fileCols.length ? await ctx.files() : new Map();
  // Échange : une version dont un fichier n'est pas encore arrivé attend (voir waitingVersions).
  const waiting = ctx.exchange ? waitingVersions(tableRows, fileCols.map(([from]) => from), present) : new Map();
  const key = tableKey(ctx.journal, entry.table);
  const signature = JSON.stringify([tableRows.map(r => r.id), copyCols, entry.match || '', entry.dest, present.size, links.map(s => [s.to, s.target])]);
  if (unchanged(key, signature)) return { entry, stats: { added: 0, updated: 0, removed: 0 }, copyCols, types, dropped, links, relinkable, formulas, structure, wrote: false, ...lastRead.get(key) };
  // Références conservées : la cellule porte le numéro de la ligne d'ici qui a la clé citée.
  const lookups = await linkLookups(links);
  const rows = resolveLinks(resolveRows(tableRows, fileCols.map(([from]) => from), present), links, lookups);
  // Échange : la destination est lue après l'attente, jamais avant (une modification faite ici pendant elle serait écrasée).
  if (ctx.spaced && ctx.swap && tableRows.some(r => !isTrue(r[APPLIED_COL]))) await afterSwapWindow();
  const destRows = await fetchRows(entry.dest);
  const plan = planTable(ctx, entry, { rows, destRows, copyCols, waiting });
  // Table qui existait avant la réception, dans une réception qui demande l'accord : rien n'y est écrit avant que la personne ait vu
  // ce qui arriverait aux lignes déjà là (voir adopt.js).
  const adopting = adoptionStep(ctx, entry, destRows);
  if (adopting === 'hold' && plan.stats.added + plan.stats.updated > 0) {
    const adoption = adoptionPreview(plan, { copyCols, destRows, match: entry.match || '' });
    return { entry, stats: { added: 0, updated: 0, removed: 0 }, copyCols, types, dropped, links, formulas, structure: { held: [], gone: [], retyped: [], ...structure, adoption },
      numbers: rowNumbers(destRows), drift: [], pending: [], gaps: [], files: null, matching: matchingOf(ctx, { journalRows: rows, destRows, copyCols, match: entry.match }), wrote: false };
  }
  const fill = fillWrites(ctx, entry, { tableRows, rows, destRows, fileCols, present, links, lookups, created });
  // Un verrou qui échoue deux fois sur les mêmes heures ne vient pas d'une saisie (qui les changerait) : Grist ne retrouve pas ce
  // qu'on a lu, et mieux vaut écrire sans verrou que bloquer la recopie sans le dire.
  const held = JSON.stringify(ctx.exchange ? unchangedGuard(entry.dest, destRows, plan.touched) : []);
  let destChanged;
  try {
    destChanged = await writeTable(ctx, entry, plan, fill, blocked.get(key) === held ? [] : destRows);
    blocked.delete(key);
  } catch (e) {
    if (!changedMeanwhile(e)) throw (await marksGone(ctx.journal, plan.actions)) ? OVERTAKEN : e;
    // Quelqu'un a écrit ici entre la lecture et l'écriture : rien n'est écrit, le passage suivant relit (voir unchangedGuard).
    blocked.set(key, held);
    settled.delete(key);
    lastArrival = Date.now();
    looks.again = true;
    return { entry, stats: { added: 0, updated: 0, removed: 0 }, copyCols, types, dropped, links, relinkable, formulas, structure, wrote: false,
      numbers: rowNumbers(destRows), drift: [], pending: [], gaps: [], files: null, matching: null, ...lastRead.get(key) };
  }
  if (plan.actions.length || destChanged) settled.delete(key);
  else settled.set(key, { signature, at: Date.now(), dest: entry.dest, deps: links.map(s => s.target) });
  const after = destChanged ? await fetchRows(entry.dest) : destRows;
  const files = filesSummary(tableRows, fileCols, present, ctx.mode === 'public', plan.waiting);
  rememberRead(ctx, key, { rows, after, copyCols, plan, files, match: entry.match });
  // Ce que la recopie vient d'écrire dans le journal (les marques des versions) : le passage s'en sert pour ne pas le relire.
  const marks = plan.actions.filter(([, table]) => table === ctx.journal);
  return { entry: { ...entry, waiting: files.waiting, ...(adopting === 'mark' ? { adopted: true } : {}) }, stats: plan.stats, copyCols, types, dropped, links, relinkable, formulas, structure, wrote: plan.actions.length > 0, marks, ...lastRead.get(key) };
}

// Cellules à compléter en même temps que la recopie. Pièces jointes : la recopie écrit les fichiers que le document a déjà ; ceux qui
// arrivent ensuite complètent les cellules (fillActions). Pas en Échange : une version n'y est écrite qu'avec tous ses fichiers (voir
// `waiting`), une cellule complétée repartirait comme une modification d'ici.
function fillWrites(ctx, entry, { tableRows, rows, destRows, fileCols, present, links, lookups, created }) {
  const presentKeys = new Set([...present.keys()].map(short));
  return [
    ...(ctx.exchange ? [] : fillActions({
      journalRows: tableRows, destRows, copyCols: fileCols, present, destTable: entry.dest, arrived: new Set((entry.waiting || []).filter(k => presentKeys.has(k))),
    })),
    ...fillLinks({ journalRows: tableRows, destRows, specs: links, lookups, destTable: entry.dest }),
    // Colonnes que la personne vient d'accepter (voir structure.js) : leurs valeurs, déjà reçues, y sont mises.
    ...backfillActions({ journalRows: rows, destRows, specs: created, destTable: entry.dest }),
  ];
}

// Ce que la destination montre après la recopie : numéros de ligne, retouches à la main, lignes en attente, écarts d'un refus, fichiers.
function rememberRead(ctx, key, { rows, after, copyCols, plan, files, match }) {
  lastRead.set(key, {
    numbers: rowNumbers(after), drift: manualEdits({ journalRows: rows, destRows: after, copyCols, exchange: ctx.exchange, except: plan.gone }),
    pending: plan.pending, gaps: ctx.review ? refusedGaps({ journalRows: rows, destRows: after, copyCols }) : [], files: files.card,
    matching: matchingOf(ctx, { journalRows: rows, destRows: after, copyCols, match }),
  });
}

// Ce que la colonne de rattachement laisse en double (valeurs répétées à la SOURCE, lignes qui se lisent pareil : voir match-report.js).
// Rien en Échange : la recopie y suit la date de chaque ligne.
const matchingOf = (ctx, { journalRows, destRows, copyCols, match }) => (ctx.exchange ? null : matchReport({ journalRows, destRows, copyCols, matchCol: match || '' }));

// Pour chaque table d'ici visée par une Référence : ses lignes (voir targetRows).
async function linkLookups(specs) {
  const targets = [...new Set(specs.map(s => s.target))];
  return new Map(await Promise.all(targets.map(async target => [target, targetRows(await fetchRows(target))])));
}

// La destination n'est relue que si le journal de cette table a changé depuis le dernier passage
// resté sans effet (ou qu'un fichier est arrivé), ou pour y revoir les retouches (REREAD_MS).
function unchanged(key, signature) {
  const was = settled.get(key);
  return Boolean(was && was.signature === signature && Date.now() - was.at < REREAD_MS && lastRead.has(key));
}

// Recopie d'une table, planifiée (voir planConsolidation) : les suppressions de la SOURCE sont
// appliquées telles quelles (la CIBLE est passive), sauf en archive (rien n'y est effacé).
function planTable(ctx, entry, { rows, destRows, copyCols, waiting }) {
  return planConsolidation({
    journalRows: rows, destRows, copyCols, destTable: entry.dest, journalTable: ctx.journal, matchCol: entry.match || '',
    exchange: ctx.exchange, hub: ctx.hub || ctx.shared.has(entry.dest), rules: ctx.rules, decisions: ctx.decisions, waiting,
    deleteCol: ctx.schema.columns(entry.dest).some(c => c.colId === DELETE_COL),
    now: nowS(), archive: ctx.archive,
  });
}

// Écrit la recopie d'une table et les cellules complétées par un fichier arrivé ; rend vrai si la
// destination a changé. Échange : la ligne 'echange' de l'export est touchée dans le même lot (voir
// syncFormulas) : les lignes reçues ne repartent pas vers l'autre document. Un refus corrigé, au
// contraire, fait repartir la ligne d'ici : à part, puis demandé au lot.
async function writeTable(ctx, entry, { actions, stats, fix, touched }, fill, destRows) {
  const written = stats.added + stats.updated + stats.removed > 0;
  const writes = [...actions, ...fill];
  // La ligne 'echange' dit quelles lignes viennent de cette recopie (voir origin, formulas.js) ; le nombre au hasard la fait
  // changer même quand les clés sont les mêmes.
  const swap = ctx.swap && written
    ? [['UpdateRecord', SYNC_TABLE, ctx.swap.id, { [RESEND_COL]: JSON.stringify({ n: randomHex(4), k: writtenKeys(entry.dest, writes) }) }]] : [];
  // Les heures des versions reçues s'écrivent en dernier, sinon Grist les remplace par celle de la recopie (voir keepTimes).
  // Échange : si une saisie est faite ici entre la lecture et cette écriture, rien ne s'écrit (voir unchangedGuard).
  const guard = ids => (ctx.exchange ? unchangedGuard(entry.dest, destRows, ids) : []);
  const bundle = [...guard(touched), ...swap, ...writes, ...keepTimes(entry.dest, writes)];
  // Des cellules complétées avec la recopie (fichier arrivé, lien, colonne acceptée) : le passage suivant vient sans attendre.
  await (fill.length ? apply(bundle) : plainly(() => apply(bundle)));
  if (swap.length) swapWrittenAt = Date.now();
  if (fix.actions.length) {
    try {
      await apply([...guard(fix.touched), ...fix.actions, ...keepTimes(entry.dest, fix.actions)]);
      await askResend(ctx.lots.get(entry.dest), entry.dest, fix.keys);
    } catch (e) {
      if (!changedMeanwhile(e)) throw e; // saisie faite ici entre-temps : plus récente, c'est elle qui part
    }
  }
  return written || fix.actions.length > 0 || fill.length > 0;
}

// Refus corrigé : le lot de la table (`lot`, ligne de Synchro) envoie les lignes corrigées, quoi
// qu'il en soit de leur heure (Synchro_Renvoi, comme un renvoi). La demande est effacée plus tard
// (voir clearFixMarks).
async function askResend(lot, dest, keys) {
  if (!lot || !keys.length) return;
  const wanted = new Set(keys);
  const ids = (await fetchRows(dest)).filter(r => wanted.has(r[KEY_COL])).map(r => r.id);
  if (ids.length) await apply([['UpdateRecord', SYNC_TABLE, lot.id, { [RESEND_COL]: resendValue(`${FIX_MARK}${Math.floor(nowS())}`, ids) }]]);
}

async function clearFixMarks(lots) {
  const now = nowS();
  const age = value => { const m = FIX_VALUE.exec(String(value || '')); return m ? now - Number(m[1]) : -1; };
  const stale = lots.filter(lot => age(lot[RESEND_COL]) > FIX_HOLD_S);
  if (stale.length) await apply(stale.map(lot => ['UpdateRecord', SYNC_TABLE, lot.id, { [RESEND_COL]: '' }]));
}

// Contexte de la recopie d'un journal. Échange : la ligne 'echange' de l'export et, côté du
// document qui a invité (`review`), les colonnes que son export envoie par table, s'il administre
// un Échange à plusieurs (`hub`), ses règles pour les changements reçus (`rules`), les décisions
// prises sur la carte (`decisions`) et les lots de l'export, par table (`lots`). Voir
// planConsolidation.
async function copyContext(schema, journal, note, groups) {
  const exchange = note.mode === 'echange';
  const review = exchange && Boolean(note.retour);
  const rows = exchange ? await syncRows(schema) : [];
  const sentHere = review ? exportTables(rows, note.export) : [];
  const own = review ? new Map(sentHere.map(tb => [tb.table, new Set(tb.columns.map(c => c.id))])) : null;
  // Colonnes que l'export d'ici a renommées : le participant les vise encore sous l'ancien nom tant qu'il ne l'a pas appris.
  const renamedHere = new Map(sentHere.map(tb => [tb.table, columnAliases(tb.columns)]));
  const swap = rows.find(r => r[EXPORT_COL] === note.export && r[TYPE_COL] === KIND.swap) || null;
  const lots = new Map(rows.filter(r => r[EXPORT_COL] === note.export && r[TYPE_COL] === KIND.lot).map(r => [r[TABLE_COL], r]));
  if (review) await clearFixMarks([...lots.values()]);
  const prefix = `${journal}|`;
  // Les tables d'ici qu'un autre export en Échange envoie aussi : une ligne cochée Supprime y reste, cochée, pour repartir
  // vers les participants de l'autre export (comme dans un Échange à plusieurs).
  const exchanges = new Set(rows.filter(r => r[TYPE_COL] === KIND.swap).map(r => r[EXPORT_COL]));
  const elsewhere = review ? rows.filter(r => r[TYPE_COL] === KIND.lot && r[EXPORT_COL] !== note.export && exchanges.has(r[EXPORT_COL])) : [];
  return {
    schema, journal, groups, exchange, swap, review, lots, rows, mode: note.mode, archive: Boolean(note.archive) && !exchange, ask: Boolean(note.ask) && !exchange,
    dests: new Map(note.tables.map(tb => [tb.table, tb])),
    shared: new Set(elsewhere.map(r => r[TABLE_COL])),
    spaced: Boolean(swap) && await spacingNeeded(schema),
    hub: Boolean(review && swap && swap[SCHEMA_COL] === HUB),
    rules: review ? exchangeRules(readSourceNote(schema).exports.find(e => e.id === note.export)) : null,
    decisions: new Map([...choices].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [Number(k.slice(prefix.length)), v])),
    allowedFor: dest => (own ? own.get(dest) || new Set() : null),
    aliasesFor: dest => renamedHere.get(dest) || {},
  };
}

// Notes des tables changées (destination renommée, colonnes arrivées après coup). Échange, côté
// CIBLE : l'export de retour suit (voir followExchange).
// Fusionné dans la note relue au moment d'écrire : une table rangée ou une colonne de nom choisie
// pendant le passage (fenêtres de l'onglet) reste.
async function saveEntries(journal, updates) {
  if (!updates.size) return;
  // `columns` et `renamedCols` : une colonne renommée à la SOURCE est suivie (voir renamed.js), l'entrée la connaît sous son nouveau nom.
  const noted = ({ dest, map, match, refs, dropped, addedCols, waiting, own, linked, styled, sourceDoc, sends, described, laid, tabled, ack, adopted, columns, renamedCols }) => JSON.parse(JSON.stringify({
    dest, map, match, refs, dropped, addedCols, waiting, own, linked, styled, sourceDoc, sends, described, laid, tabled, ack, adopted, columns, renamedCols,
  }));
  const merged = n => ({ ...n, tables: n.tables.map(tb => (updates.has(tb.table) ? { ...tb, dropped: undefined, waiting: undefined, sends: undefined, ...noted(updates.get(tb.table)) } : tb)) });
  await followExchange(await updateJournalNote(journal, merged, PASS_NOTE));
}

// Échange, côté CIBLE : l'export de retour envoie les destinations de la note, avec leurs colonnes.
// Seul un propriétaire peut le changer (Synchro lui est réservée, voir acl.js) : après le passage
// d'un éditeur, celui d'un propriétaire le remet d'accord (`rows` : lignes de Synchro déjà lues).
async function followExchange(note, rows = null) {
  if (note.mode !== 'echange' || note.retour || !(await isOwner().catch(() => false))) return;
  if (rows) {
    const schema = await readSchema();
    const want = returnExportTables(note, schema);
    if (exportShape(exportTables(rows, note.export)) === exportShape(want)) return;
  }
  await wireExchange(note);
}

// Les lignes d'une table du journal telles que la recopie les voit (dépliées, contrôlées, fichiers et liens résolus), relues à l'instant.
async function readJournalTable(schema, journal, table, { copyCols, types, links }) {
  const { note } = receivedJournals(schema).find(r => r.journal === journal);
  const fileCols = copyCols.filter(([from]) => types[from] === 'Attachments').map(([from]) => from);
  const { seal } = await sealing(schema, journal, note);
  const rows = (await trusted(journal, note, await fetchRows(journal), seal)).rows;
  return resolveLinks(resolveRows(rowsByTable(expandRows(rows)).get(table) || [], fileCols, fileCols.length ? await attachments() : new Map()), links, await linkLookups(links));
}

// « Corriger » : une table reçue reprend l'état exact de la SOURCE (la dernière version reçue de
// chaque ligne), relu au moment du clic : les colonnes effacées ici sont recréées, les lignes
// effacées reviennent, les cellules retouchées reprennent leur valeur. La carte suit aussitôt.
export async function restoreSource(journal, table) {
  const key = tableKey(journal, table);
  const result = state.results.get(key);
  if (!result || !result.copyCols) return;
  const { dest, labelCol, types = {}, droppedCols = [], links = [] } = result;
  const copyCols = [...result.copyCols, ...droppedCols];
  await withLock('gristsync-consolidation', async () => {
    if (droppedCols.length) {
      const columns = droppedCols.map(([from]) => ({ id: from, type: types[from] || 'Any', label: from }));
      await apply(addDestColumnsActions(await readSchema(), dest, columns, Object.fromEntries(droppedCols)));
      await updateJournalNote(journal, n => ({ ...n, tables: n.tables.map(tb => (tb.table === table ? { ...tb, dropped: undefined } : tb)) }));
    }
    const schema = await readSchema();
    const journalRows = await readJournalTable(schema, journal, table, { copyCols, types, links });
    await apply(restoreActions(manualEdits({ journalRows, destRows: await fetchRows(dest), copyCols }), dest, copyCols));
    const after = await fetchRows(dest);
    const drift = manualEdits({ journalRows, destRows: after, copyCols });
    lastRead.set(key, { numbers: rowNumbers(after), drift });
    state.results.set(key, { ...state.results.get(key), copyCols, ...driftResult(drift, labelCol, []) });
  });
}

// « Fusionner les doublons » (voir match-report.js) : chaque ligne d'ici sans clé qui se lit comme une ligne reçue reprend la clé et les
// valeurs de celle-ci, qui est supprimée. Relu au moment du clic ; rend le nombre de couples fusionnés. Un passage est lancé aussitôt.
export async function mergeDuplicates(journal, table) {
  const result = state.results.get(tableKey(journal, table));
  if (!result || !result.copyCols) return 0;
  const { copyCols, types = {}, links = [] } = result;
  let merged = 0;
  await withLock('gristsync-consolidation', async () => {
    const schema = await readSchema();
    const { note } = receivedJournals(schema).find(r => r.journal === journal);
    const entry = followRenames(note.tables.find(tb => tb.table === table), schema);
    const journalRows = await readJournalTable(schema, journal, table, { copyCols, types, links });
    const { count, actions } = mergeActions({ journalRows, destRows: await fetchRows(entry.dest), copyCols, matchCol: entry.match || '', destTable: entry.dest });
    if (count) await apply(actions);
    merged = count;
  });
  while ((await consolidateAll({ reread: true })) === null) await sleep(DECIDE_RETRY_MS);
  return merged;
}

// Recopie de chaque table rangée (`changed` : son entrée de la note a changé). Une table dont une
// colonne garde un lien vers une autre (voir linkColumns) passe après celle-ci, qui lui donne les
// numéros des lignes visées ; rendues dans l'ordre de la note.
async function copyTables(ctx, note, owner) {
  const done = new Map();
  const locked = Boolean(note.verrou) && !ctx.exchange && !owner;
  const linking = tb => !ctx.exchange && sentColumns(ctx.groups.get(tb.table) || [], tb.columns || []).some(c => c.link);
  for (const noted of [...note.tables].sort((a, b) => linking(a) - linking(b))) {
    const copied = locked ? { entry: noted, locked: true, stats: { added: 0, updated: 0, removed: 0 } } : await copyTable(ctx, noted);
    ctx.dests.set(noted.table, copied.entry);
    done.set(noted.table, { ...copied, changed: !copied.error && JSON.stringify(copied.entry) !== JSON.stringify(noted) });
  }
  return note.tables.map(noted => done.get(noted.table));
}

// Manques signalés par table (voir tally.js) : { table: { expected, got, gap } } ou { table: { late, keys } }. Les comptes se lisent
// dans les versions du journal ; un manque n'est dit qu'après avoir duré (`tallySeen`, en mémoire de
// la page). Rien quand des envois bruts attendent encore leur dépliage, en Échange, par lien public,
// en archive, ni pour une table dont l'écart est déjà expliqué (lignes à venir, trop grosses).
const tallySeen = new Map();
function tallyReport(journal, note, groups, pending) {
  const out = {};
  const off = pending || note.mode === 'echange' || note.mode === 'public' || note.archive;
  for (const tb of note.tables) {
    const explained = (note.missing || {})[tb.table] > 0 || ((note.big || {})[tb.table] || []).length > 0 || ((note.absent || {})[tb.table] || []).length > 0;
    const gap = off ? null : tallyGap((note.tally || {})[tb.table], groups.get(tb.table) || [], explained);
    if (tallyDue(tallySeen, tableKey(journal, tb.table), gap, nowS())) out[tb.table] = gap;
  }
  return out;
}

// Un passage sur un journal : déplier, recopier chaque table rangée, noter les tables proposées,
// nettoyer. Chaque étape est un seul lot d'écritures, donc tout ou rien. Tables reçues en lecture
// seule (`verrou`, voir acl.js) : seul un propriétaire (`owner`) les recopie ; pour les autres,
// le journal est déplié et les versions attendent.
async function consolidate(schema, { journal, note: noteBefore }, owner) {
  const writesBefore = applyCount();
  plainWrites = 0;
  if (noteBefore.mode === 'public' && await pull(noteBefore, journal)) lastArrival = Date.now();
  const trust = await sealing(schema, journal, noteBefore);
  const unpacked = await unpack(journal, trust);
  let { note } = unpacked;
  if (note.ended && note.mode === 'echange' && !note.retour && !stopped.has(note.export)) {
    await stopReturn(note.export).then(() => stopped.add(note.export), () => {});
  }
  // Fichiers du document, lus une fois par passage et seulement s'il en faut.
  let present = null;
  const files = async () => (present ||= await attachments());
  const cited = citedFiles(unpacked.rows, note.tables.flatMap(tb => tb.waiting || []));
  // Échange : ce que le partenaire cite, il l'a (voir noteHeldFiles).
  await noteHeldFiles(journal, note, cited);
  const { rows, rejected } = await receiveFiles(journal, note.export, unpacked.rows, files, cited, !unpacked.left);
  if (rejected) {
    const suspect = nextSuspect(note.suspect, rejected, false, nowS());
    note = { ...note, suspect };
    await updateJournalNote(journal, n => ({ ...n, suspect }), PASS_NOTE);
  }
  const groups = rowsByTable(expandRows(rows));
  const { pending, offers } = offersOf(groups, note);
  state.offers.set(journal, offers);
  const ctx = { ...await copyContext(schema, journal, note, groups), files, restyle: restyles.get(journal), approve: approvals.has(journal) };
  if (ctx.exchange && !ctx.review) await followExchange(note, ctx.rows);
  const tables = await copyTables(ctx, note, owner);
  await saveEntries(journal, new Map(tables.filter(tb => tb.changed).map(tb => [tb.entry.table, tb.entry])));
  // Le journal n'est pas relu : ses lignes sont celles du dépliage, avec les marques que la recopie vient d'y écrire (relu seulement
  // si elle y a écrit autre chose) ; une ligne arrivée depuis attend le passage suivant, que le coup d'œil suivant demandera.
  const marks = tables.flatMap(tb => tb.marks || []);
  const after = (marks.length ? markedRows(rows, journal, marks) : rows) || (await trusted(journal, note, await fetchRows(journal), trust.seal)).rows;
  const purge = planPurge(after, journal, { keep: pending, drop: note.refused });
  await plainly(() => apply(purge));
  // Lignes reçues laissées pour le passage suivant : il vient sans attendre la minute.
  if (unpacked.left) lastArrival = Date.now();
  // Ce passage a écrit autre chose que l'ordinaire, ou n'a pas tout déplié : le suivant vient au prochain coup d'œil (voir plainly).
  if (unpacked.left || applyCount() - writesBefore > plainWrites) looks.again = true;
  const purged = new Set(removedIds(purge, journal));
  const left = after.filter(r => !purged.has(r.id));
  // Durée de conservation de la réception : ce qui a dépassé l'âge est vidé (une ligne vidée porte un sceau neuf, vérifié au passage suivant).
  await forgetOld(journal, note, left, trust.seal, actions => plainly(() => apply(actions)));
  looks.known.set(journal, journalMarks(left, unpacked.firstRaw));
  // Tout ce qui est ouvert est maintenant connu de cette page : elle n'attend plus aucune ligne d'un autre poste.
  looks.waited.delete(journal);
  const afterGroups = rowsByTable(expandRows(after));
  return {
    rows: after.length, note, tables: tables.map(tb => tableResult(tb, afterGroups, Math.max(state.lastVisit || 0, note.histo || 0, retainCutoff(note, nowS())))),
    tally: tallyReport(journal, note, rowsByTable(after), unpacked.left > 0 || Boolean(unpacked.clock?.held)),
    clock: unpacked.clock,
  };
}

// ---------------------------------------------------------------------------------------------
// Un passage sur tous les journaux

const summary = s => (s.added || s.updated || s.removed ? t('recv.result', s) : t('recv.result.none'));

// Horloge de ce poste, vue par les passages d'un journal (voir clockNotice) ; en mémoire de la page seulement.
const clocks = new Map();
function clockReport(journal, seen, at) {
  const next = clockNotice(clocks.get(journal), seen, at);
  if (next) clocks.set(journal, next);
  else clocks.delete(journal);
  return next ? { late: next.late, held: next.held } : undefined;
}

// Résultat d'un passage noté pour l'onglet ; rend vrai si la carte change.
function notePass(journal, pass, before, offersBefore, at) {
  // Ce que la carte montre du journal : lignes manquantes, trop grosses, arrivées suspectes, fin.
  const clock = clockReport(journal, pass.clock, at);
  const gaps = JSON.stringify([pass.note.missing, pass.note.big, pass.note.suspect, pass.note.ended, pass.tally, clock, pass.note.absent]);
  state.results.set(journal, { at, rows: pass.rows, gaps, tally: pass.tally, clock });
  const tablesChanged = pass.tables.map(tb => noteTable(journal, tb, at)).some(Boolean);
  return tablesChanged || !before || Boolean(before.error) || !before.rows !== !pass.rows || before.gaps !== gaps
    || offersBefore !== JSON.stringify(state.offers.get(journal) || []);
}

// Résultat d'une table noté pour l'onglet ; rend vrai si sa carte change.
function noteTable(journal, tb, at) {
  const key = tableKey(journal, tb.table);
  const was = state.results.get(key);
  state.results.set(key, tb.error ? { at, error: true, text: errorText(tb.error) } : { at, text: tb.locked ? t('recv.lock.waiting') : summary(tb.stats), ...tb });
  return Boolean(tb.error) !== Boolean(was?.error) || wrote(tb.stats) || cardShape(was) !== cardShape(tb) || historyShape(was) !== historyShape(tb);
}

async function passAll() {
  let changed = false;
  lastPass = Date.now();
  const writesBefore = applyCount();
  Object.assign(looks, { again: false, refreshAt: 0, behind: false });
  watch.owed = [];
  choices = new Map(decided);
  let schema = await readSchema();
  let upgraded = false;
  for (const { journal } of receivedJournals(schema)) upgraded = (await upgradeJournal(schema, journal)) || upgraded;
  if (!state.readOnly) upgraded = (await moveNotes(schema)) || upgraded;
  if (upgraded) schema = await readSchema();
  // Journaux mis à niveau, notes déplacées : le passage suivant vient sans attendre.
  if (upgraded) looks.again = true;
  watch.tables = new Set(receivedJournals(schema).flatMap(r => [r.journal, ...r.note.tables.map(tb => tb.dest)]));
  watch.pull = receivedJournals(schema).some(r => r.note.mode === 'public');
  watch.journals = receivedJournals(schema).filter(r => !awaitingPartner(r.note)).map(r => r.journal);
  const owner = await isOwner().catch(() => false);
  looks.seats = new Map(receivedJournals(schema).filter(r => r.note.verrou).map(r => [r.journal, owner ? 'front' : 'back']));
  for (const received of receivedJournals(schema).filter(r => !awaitingPartner(r.note))) {
    const { journal } = received;
    const before = state.results.get(journal);
    const offersBefore = JSON.stringify(state.offers.get(journal) || []);
    const at = nowS();
    try {
      changed = notePass(journal, await consolidate(schema, received, owner), before, offersBefore, at) || changed;
      state.readOnly = state.viewer;
      schema = await readSchema();
    } catch (e) {
      if (e === RACED) {
        // Un autre poste déplie ce journal : il le recopie aussi. Cette page lui laisse le pas (voir YIELD_MS) et sa carte ne change
        // pas ; le coup d'œil suivant dit s'il reste une ligne pour elle, ou seulement un écran à mettre à jour.
        looks.yields.set(journal, Date.now() + YIELD_MS);
        roleOf(journal).held = false;
        looks.behind = true;
        continue;
      }
      if (e === OVERTAKEN) {
        // Un autre poste a recopié ces versions pendant ce passage : rien n'est écrit, rien n'est en erreur, la carte ne change pas.
        // Qui travaille ne change pas non plus : le passage suivant relit, au prochain coup d'œil.
        Object.assign(looks, { again: true, behind: true });
        continue;
      }
      state.readOnly = state.viewer || isAccessError(e);
      state.results.set(journal, { ...before, at, text: errorText(e), error: true });
      changed ||= !(before && before.error);
      // Un journal en erreur est réessayé dans la minute, même si rien n'y arrive.
      looks.refreshAt ||= Date.now() + IDLE_MS;
    }
  }
  for (const k of choices.keys()) decided.delete(k);
  choices = new Map();
  await markOwnWrites(applyCount() > writesBefore);
  return changed;
}

// Décision prise sur la carte pour des changements à valider (versions du journal `journal`) :
// appliquée par un passage lancé aussitôt, ou par le suivant si un passage est déjà en cours.
export const decide = (journal, ids, choice) => applyDecisions(ids.map(id => `${journal}|${id}`), choice);

// « Reprendre depuis la SOURCE » : la prochaine recopie de ce journal remet sur ceux de la SOURCE les éléments
// demandés (`elements` : `style` = style des colonnes reçues et règles conditionnelles, voir replaceOptions et
// planRules ; `notes` = descriptions des colonnes ; `table` = description de la table, voir planNotes ; `layout` = ordre et
// colonnes cachées de la page de la table, voir planLayout ; `formulas` =
// formules de colonne, voir formulaColumns : l'écran ne le propose qu'à un propriétaire, après lecture).
// Un passage est lancé aussitôt ; le journal n'est refait qu'une fois.
const restyles = new Map();
// « Refaire les références » : les colonnes que la SOURCE envoie avec leur lien et qui sont restées du texte (déjà remplies
// quand le lien est arrivé) deviennent des Références, leurs cellules reprennent le lien envoyé (voir linkColumns).
export const relink = journal => restyle(journal, { links: true });
export async function restyle(journal, elements = { style: true, notes: true, table: true }) {
  restyles.set(journal, elements);
  try {
    while ((await consolidateAll({ reread: true })) === null) await sleep(DECIDE_RETRY_MS);
  } finally {
    restyles.delete(journal);
  }
}

// « Appliquer » sur la carte d'une réception qui demande l'accord (voir structure.js) : la prochaine recopie de ce journal crée les colonnes
// que la SOURCE a ajoutées et les remplit. `auto` : la réception les applique désormais toute seule (elle ne demande plus). Un passage est
// lancé aussitôt.
const approvals = new Set();
export async function approveStructure(journal, { auto = false } = {}) {
  if (auto) await updateJournalNote(journal, ({ ask, ...rest }) => rest);
  approvals.add(journal);
  try {
    while ((await consolidateAll({ reread: true })) === null) await sleep(DECIDE_RETRY_MS);
  } finally {
    approvals.delete(journal);
  }
}

// Décisions notées, puis un passage, dès que celui en cours est fini.
async function applyDecisions(keys, choice) {
  for (const key of keys) decided.set(key, choice);
  while ((await consolidateAll({ reread: true })) === null) await sleep(DECIDE_RETRY_MS);
}

// Un passage sur tous les journaux. Deux onglets du même navigateur ne recopient pas en même
// temps (verrou du navigateur) ; entre deux navigateurs, les écritures sont idempotentes.
// L'onglet n'est redessiné que si un passage a changé quelque chose. Rend vrai si c'est le cas,
// null si un passage était déjà en cours. `reread` : relire toutes les destinations.
export async function consolidateAll({ reread = false } = {}) {
  if (busy) return null;
  busy = true;
  if (reread) settled.clear();
  // Un passage que la personne a demandé (bouton, retour sur la page, décision) fait le travail, quel que soit le poste qui le
  // faisait jusque-là.
  looks.forcedAll = reread;
  let changed = false;
  const shown = failureShown();
  try {
    await readLastVisit();
    changed = await withLock('gristsync-consolidation', passAll);
    state.failure = null;
  } catch (e) {
    // Document illisible (droits, réseau) : la boucle continue, le prochain passage réessaie. L'écran le dit au deuxième échec de suite.
    if (isAccessError(e)) state.readOnly = true;
    state.failure = { n: (state.failure ? state.failure.n : 0) + 1, text: errorText(e), at: nowS() };
    retryAt = Date.now() + retryDelay(state.failure.n);
    console.warn(e);
    noteError(e);
  } finally {
    busy = false;
  }
  // Le redessin de l'onglet ne doit pas faire échouer le passage : la recopie a eu lieu, seul l'écran est en retard.
  if (changed || failureShown() !== shown) await Promise.resolve().then(onChange).catch((e) => { console.warn(e); noteError(e); });
  return changed;
}
