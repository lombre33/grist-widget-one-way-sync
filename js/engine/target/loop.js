// CIBLE : la recopie, tant qu'un éditeur a la page du widget ouverte. Toutes les 10 secondes, le
// widget regarde si quelque chose attend (voir due.js : les tables que Grist dit changées, ou un coup
// d'œil sur la dernière ligne de chaque journal) ; alors, et au moins toutes les 5 minutes, chaque
// journal est déplié (unpack.js), recopié dans ses destinations (ici ; leurs colonnes : columns.js), puis
// nettoyé (un « passage », qui lit le journal en entier, une fois). Ce que ces modules gardent en mémoire
// de la page, dont le résultat de chaque passage pour l'onglet, est dans pass-state.js.
import {
  APPLIED_COL, DELETE_COL, EXPORT_COL, HUB, KEY_COL, KIND, LOT_COL, RESEND_COL,
  SCHEMA_COL, SYNC_TABLE, TABLE_COL, TYPE_COL, isTrue, nowS, randomHex, sleep,
} from '../logic/common.js';
import { exportTables, returnExportTables } from '../logic/exports.js';
import { awaitingPartner, clockNotice, expandRows, planPurge, rowsByTable, sentColumns } from '../logic/journal.js';
import {
  exchangeRules, followRenames, keepTimes, manualEdits, planConsolidation, refusedGaps,
  restoreActions, rowNumbers, writtenKeys, changedMeanwhile, unchangedGuard,
} from '../logic/consolidation.js';
import { WINDOW_S } from '../logic/formulas.js';
import { resendValue } from '../logic/resend.js';
import { journalMarks, markedRows, removedIds } from '../logic/rhythm.js';
import { tallyDue, tallyGap } from '../logic/tally.js';
import { citedFiles, fillActions, resolveRows, short, waitingVersions } from '../logic/files.js';
import { fillLinks, resolveLinks, targetRows } from '../logic/links.js';
import { backfillActions } from '../logic/structure.js';
import { adoptionPreview, adoptionStep } from '../logic/adopt.js';
import { matchReport, mergeActions } from '../logic/match-report.js';
import { columnAliases } from '../logic/renamed.js';
import { cardShape, driftResult, exportShape, filesSummary, historyShape, nextSuspect, offersOf, tableResult, wrote } from '../logic/report.js';
import { apply, applyCount, docIdentity, fetchRows, isOwner, page, prefs, readSchema, t, withLock } from '../port.js';
import { retainCutoff } from '../logic/clean.js';
import { forgetOld } from './forget.js';
import { updateJournalNote, upgradeJournal } from './journals.js';
import { moveNotes } from '../note-move.js';
import { addDestColumnsActions, receivedJournals } from '../logic/received.js';
import { noteHeldFiles } from '../source/files.js';
import { attachments, receiveFiles } from './files.js';
import { ensureSyncTable, readSourceNote, syncRows } from '../source/synchro.js';
import { stopReturn, wireExchange } from '../exchange.js';
import { errorText, failure, noteError } from '../errors.js';
import { harmless } from '../harmless.js';
import { prepareColumns } from './columns.js';
import { due, dueHidden, markOwnWrites } from './due.js';
import { IDLE_MS, PASS_NOTE, POLL_MS, YIELD_MS, blocked, lastRead, looks, run, settled, state, watch } from './pass-state.js';
import { OVERTAKEN, RACED, marksGone, plainly, pull, roleOf, sealing, trusted, unpack } from './unpack.js';

export { comparing, looking } from './due.js';
export { state } from './pass-state.js';

// Décision prise pendant un passage : le suivant est relancé dès que celui-ci finit.
const DECIDE_RETRY_MS = 300;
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

// Nombre d'échecs de suite à partir duquel l'onglet le dit (un seul : le document qui se recharge, un réseau qui tousse une seconde).
export const FAILURE_SHOWN = 2;
const failureShown = () => Boolean(state.failure && state.failure.n >= FAILURE_SHOWN);
// Après un échec, le passage suivant n'attend pas un changement que Grist signalerait (il a déjà été vu et consommé) ni les 5 minutes
// du repos : il revient à intervalles croissants (10 s, 20 s, 40 s… au plus 2 minutes).
const RETRY_MIN_MS = 10000;
const RETRY_MAX_MS = 120000;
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

let onChange = async () => {}; // l'onglet, redessiné quand un passage a changé quelque chose
const stopped = new Set(); // Échanges coupés par l'autre document dont l'envoi de retour est arrêté
const decided = new Map(); // `journal|version` -> 'accepter' ou 'refuser', jusqu'au passage qui l'applique
let choices = new Map(); // les décisions prises en compte par le passage en cours

export function startAutoConsolidation(render) {
  onChange = render;
  // Le coup d'œil suivant est armé quoi qu'il arrive : un échec isolé (réponse de Grist perdue, dessin raté) ne doit jamais
  // arrêter la recopie jusqu'à ce que la page soit rouverte.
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
    run.lastArrival = Date.now();
    consolidateAll({ reread: true });
  });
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

// Recopie d'une table dans sa destination (voir prepareColumns pour ses colonnes). Rend l'entrée à
// jour (destination renommée, correspondance, colonnes effacées), les compteurs, les colonnes
// recopiées et leurs types, les numéros de ligne et les retouches faites à la main (lus après la
// recopie).
async function copyTable(ctx, noted) {
  const renamed = followRenames(noted, ctx.schema);
  if (!ctx.schema.has(renamed.dest)) return { entry: renamed, error: failure('destMissing', { dest: renamed.dest }) };
  const tableRows = ctx.groups.get(renamed.table) || [];
  const prep = await prepareColumns(ctx, renamed, tableRows);
  const job = { ctx, prep, tableRows, ...await copyInputs(ctx, prep, tableRows) };
  if (unchanged(job.key, job.signature)) return { ...carried(prep), stats: noStats(), wrote: false, ...lastRead.get(job.key) };
  return copyChanged(job);
}

const noStats = () => ({ added: 0, updated: 0, removed: 0 });
// Ce que toute réponse d'un passage sur une table garde de la préparation de ses colonnes.
const carried = ({ entry, copyCols, types, dropped, links, relinkable, formulas, structure }) => ({ entry, copyCols, types, dropped, links, relinkable, formulas, structure });

// Les fichiers du document que la table cite, les versions qui attendent un fichier, et la signature de ce qui sera recopié (voir `unchanged`).
async function copyInputs(ctx, { entry, copyCols, fileCols, links }, tableRows) {
  const present = fileCols.length ? await ctx.files() : new Map();
  // Échange : une version dont un fichier n'est pas encore arrivé attend (voir waitingVersions).
  const waiting = ctx.exchange ? waitingVersions(tableRows, fileCols.map(([from]) => from), present) : new Map();
  const key = tableKey(ctx.journal, entry.table);
  const signature = JSON.stringify([tableRows.map(r => r.id), copyCols, entry.match || '', entry.dest, present.size, links.map(s => [s.to, s.target])]);
  return { present, waiting, key, signature };
}

// La table a changé depuis son dernier passage : la destination est lue, le plan fait, puis écrit (ou retenu, ou différé).
async function copyChanged(job) {
  const { ctx, prep, tableRows, present, waiting, key } = job;
  const { entry, copyCols, fileCols, links, created } = prep;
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
  if (adopting === 'hold' && plan.stats.added + plan.stats.updated > 0) return heldForAdoption(ctx, prep, { plan, rows, destRows });
  const fill = fillWrites(ctx, entry, { tableRows, rows, destRows, fileCols, present, links, lookups, created });
  const written = await writeOrDefer(ctx, entry, key, { plan, fill, destRows });
  if (!written) return { ...carried(prep), stats: noStats(), wrote: false, numbers: rowNumbers(destRows), drift: [], pending: [], gaps: [], files: null, matching: null, ...lastRead.get(key) };
  return afterWrite(job, { plan, rows, destRows, destChanged: written.destChanged, adopting });
}

// Rien n'est écrit : la personne doit d'abord voir ce que l'adoption ferait de la table qui existait.
function heldForAdoption(ctx, { entry, copyCols, types, dropped, links, formulas, structure }, { plan, rows, destRows }) {
  const adoption = adoptionPreview(plan, { copyCols, destRows, match: entry.match || '' });
  return { entry, stats: noStats(), copyCols, types, dropped, links, formulas, structure: { held: [], gone: [], retyped: [], ...structure, adoption },
    numbers: rowNumbers(destRows), drift: [], pending: [], gaps: [], files: null, matching: matchingOf(ctx, { journalRows: rows, destRows, copyCols, match: entry.match }), wrote: false };
}

// Écrit le plan. Rend `{ destChanged }`, ou `null` quand quelqu'un a écrit ici entre la lecture et l'écriture : rien n'est écrit, le passage
// suivant relit (voir unchangedGuard).
async function writeOrDefer(ctx, entry, key, { plan, fill, destRows }) {
  // Un verrou qui échoue deux fois sur les mêmes heures ne vient pas d'une saisie (qui les changerait) : Grist ne retrouve pas ce
  // qu'on a lu, et mieux vaut écrire sans verrou que bloquer la recopie sans le dire.
  const held = JSON.stringify(ctx.exchange ? unchangedGuard(entry.dest, destRows, plan.touched) : []);
  try {
    const destChanged = await writeTable(ctx, entry, plan, fill, blocked.get(key) === held ? [] : destRows);
    blocked.delete(key);
    return { destChanged };
  } catch (e) {
    if (!changedMeanwhile(e)) throw (await marksGone(ctx.journal, plan.actions)) ? OVERTAKEN : e;
    blocked.set(key, held);
    settled.delete(key);
    run.lastArrival = Date.now();
    looks.again = true;
    return null;
  }
}

// Après l'écriture : la table est tenue pour réglée si rien n'a changé, et ce qu'elle montre maintenant est retenu.
async function afterWrite({ ctx, prep, tableRows, present, key, signature }, { plan, rows, destRows, destChanged, adopting }) {
  const { entry, copyCols, fileCols, links } = prep;
  if (plan.actions.length || destChanged) settled.delete(key);
  else settled.set(key, { signature, at: Date.now(), dest: entry.dest, deps: links.map(s => s.target) });
  const after = destChanged ? await fetchRows(entry.dest) : destRows;
  const files = filesSummary(tableRows, fileCols, present, ctx.mode === 'public', plan.waiting);
  rememberRead(ctx, key, { rows, after, copyCols, plan, files, match: entry.match });
  // Ce que la recopie vient d'écrire dans le journal (les marques des versions) : le passage s'en sert pour ne pas le relire.
  const marks = plan.actions.filter(([, table]) => table === ctx.journal);
  return {
    ...carried(prep), entry: { ...entry, waiting: files.waiting, ...(adopting === 'mark' ? { adopted: true } : {}) },
    stats: plan.stats, wrote: plan.actions.length > 0, marks, ...lastRead.get(key),
  };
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
  const read = async target => /** @type {[string, any]} */ ([target, targetRows(await fetchRows(target))]);
  return new Map(await Promise.all(targets.map(read)));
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
  const noted = ({
    dest, map, match, refs, dropped, addedCols, waiting, own, linked, styled, sourceDoc, sends, described, laid, tabled, ack, adopted, columns, renamedCols,
  }) => JSON.parse(JSON.stringify({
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
const tallyOff = (note, pending) => pending || note.mode === 'echange' || note.mode === 'public' || note.archive;
// Un écart déjà expliqué par la note : lignes à venir, lignes trop grosses, ou colonnes absentes à la SOURCE.
const tallyExplained = (note, table) => (note.missing || {})[table] > 0 || ((note.big || {})[table] || []).length > 0 || ((note.absent || {})[table] || []).length > 0;
function tallyReport(journal, note, groups, pending) {
  const out = {};
  const off = tallyOff(note, pending);
  for (const tb of note.tables) {
    const gap = off ? null : tallyGap((note.tally || {})[tb.table], groups.get(tb.table) || [], tallyExplained(note, tb.table));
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
  run.plainWrites = 0;
  if (noteBefore.mode === 'public' && await pull(noteBefore, journal)) run.lastArrival = Date.now();
  const trust = await sealing(schema, journal, noteBefore);
  const unpacked = await unpack(journal, trust);
  await stopEndedReturn(unpacked.note);
  const { note, rows, files } = await receivedRows(journal, unpacked);
  const groups = rowsByTable(expandRows(rows));
  const { pending, offers } = offersOf(groups, note);
  state.offers.set(journal, offers);
  const ctx = { ...await copyContext(schema, journal, note, groups), files, restyle: restyles.get(journal), approve: approvals.has(journal) };
  if (ctx.exchange && !ctx.review) await followExchange(note, ctx.rows);
  const tables = await copyTables(ctx, note, owner);
  await saveEntries(journal, new Map(tables.filter(tb => tb.changed).map(tb => [tb.entry.table, tb.entry])));
  const after = await purgeCopied({ journal, note, trust, unpacked, writesBefore }, { rows, tables, pending });
  const afterGroups = rowsByTable(expandRows(after));
  return {
    rows: after.length, note, tables: tables.map(tb => tableResult(tb, afterGroups, Math.max(state.lastVisit || 0, note.histo || 0, retainCutoff(note, nowS())))),
    tally: tallyReport(journal, note, rowsByTable(after), unpacked.left > 0 || Boolean(unpacked.clock?.held)),
    clock: unpacked.clock,
  };
}

// Échange que le partenaire a terminé : le retour de cette page s'arrête, une seule fois (un échec est retenté au passage suivant).
async function stopEndedReturn(note) {
  if (note.ended && note.mode === 'echange' && !note.retour && !stopped.has(note.export)) {
    await stopReturn(note.export).then(() => stopped.add(note.export), harmless('l\'arrêt du retour est retenté au passage suivant'));
  }
}

// Les lignes du journal après le dépliage, avec les fichiers que la personne a reçus (déposés dans le document, voir receiveFiles) ; une
// réception refusée est notée suspecte. `files` : les fichiers du document, lus une fois par passage et seulement s'il en faut.
async function receivedRows(journal, unpacked) {
  let { note } = unpacked;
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
  return { note, rows, files };
}

// Le journal est purgé de ce que la recopie a pris, et la page retient ce qui reste pour le coup d'œil suivant. Rend les lignes du journal
// avant la purge. Le journal n'est pas relu : ses lignes sont celles du dépliage, avec les marques que la recopie vient d'y écrire (relu
// seulement si elle y a écrit autre chose) ; une ligne arrivée depuis attend le passage suivant, que le coup d'œil suivant demandera.
async function purgeCopied({ journal, note, trust, unpacked, writesBefore }, { rows, tables, pending }) {
  const marks = tables.flatMap(tb => tb.marks || []);
  const after = (marks.length ? markedRows(rows, journal, marks) : rows) || (await trusted(journal, note, await fetchRows(journal), trust.seal)).rows;
  const purge = planPurge(after, journal, { keep: pending, drop: note.refused });
  await plainly(() => apply(purge));
  // Lignes reçues laissées pour le passage suivant : il vient sans attendre la minute.
  if (unpacked.left) run.lastArrival = Date.now();
  // Ce passage a écrit autre chose que l'ordinaire, ou n'a pas tout déplié : le suivant vient au prochain coup d'œil (voir plainly).
  if (unpacked.left || applyCount() - writesBefore > run.plainWrites) looks.again = true;
  const purged = new Set(removedIds(purge, journal));
  const left = after.filter(r => !purged.has(r.id));
  // Durée de conservation de la réception : ce qui a dépassé l'âge est vidé (une ligne vidée porte un sceau neuf, vérifié au passage suivant).
  await forgetOld(journal, note, left, trust.seal, actions => plainly(() => apply(actions)));
  looks.known.set(journal, journalMarks(left, unpacked.firstRaw));
  // Tout ce qui est ouvert est maintenant connu de cette page : elle n'attend plus aucune ligne d'un autre poste.
  looks.waited.delete(journal);
  return after;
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
  run.lastPass = Date.now();
  const writesBefore = applyCount();
  Object.assign(looks, { again: false, refreshAt: 0, behind: false });
  watch.owed = [];
  choices = new Map(decided);
  const pass = { schema: await upgradedSchema(), owner: false };
  pass.owner = await watchReceived(pass.schema);
  for (const received of receivedJournals(pass.schema).filter(r => !awaitingPartner(r.note))) changed = (await passJournal(pass, received)) || changed;
  for (const k of choices.keys()) decided.delete(k);
  choices = new Map();
  await markOwnWrites(applyCount() > writesBefore);
  return changed;
}

// Le schéma, après avoir mis à niveau les journaux et déplacé les notes (relu s'il a fallu).
async function upgradedSchema() {
  const schema = await readSchema();
  let upgraded = false;
  for (const { journal } of receivedJournals(schema)) upgraded = (await upgradeJournal(schema, journal)) || upgraded;
  if (!state.readOnly) upgraded = (await moveNotes(schema)) || upgraded;
  if (!upgraded) return schema;
  const fresh = await readSchema();
  // Journaux mis à niveau, notes déplacées : le passage suivant vient sans attendre.
  looks.again = true;
  return fresh;
}

// Ce que le coup d'œil suivant surveillera (destinations, journaux, lien public) et la place de cette page auprès des autres postes ;
// rend vrai si la personne est propriétaire.
async function watchReceived(schema) {
  watch.tables = new Set(receivedJournals(schema).flatMap(r => [r.journal, ...r.note.tables.map(tb => tb.dest)]));
  watch.pull = receivedJournals(schema).some(r => r.note.mode === 'public');
  watch.journals = receivedJournals(schema).filter(r => !awaitingPartner(r.note)).map(r => r.journal);
  const owner = await isOwner().catch(() => false);
  looks.seats = new Map(receivedJournals(schema).filter(r => r.note.verrou).map(r => [r.journal, owner ? 'front' : 'back']));
  return owner;
}

// Un passage sur un journal, noté pour l'onglet ; rend vrai si sa carte change. `pass.schema` est relu après un passage abouti.
async function passJournal(pass, received) {
  const { journal } = received;
  const before = state.results.get(journal);
  const offersBefore = JSON.stringify(state.offers.get(journal) || []);
  const at = nowS();
  try {
    const changed = notePass(journal, await consolidate(pass.schema, received, pass.owner), before, offersBefore, at);
    state.readOnly = state.viewer;
    pass.schema = await readSchema();
    return changed;
  } catch (e) {
    if (e === RACED || e === OVERTAKEN) return passLost(journal, e);
    state.readOnly = state.viewer || isAccessError(e);
    state.results.set(journal, { ...before, at, text: errorText(e), error: true });
    // Un journal en erreur est réessayé dans la minute, même si rien n'y arrive.
    looks.refreshAt ||= Date.now() + IDLE_MS;
    return !(before && before.error);
  }
}

// Un autre poste a pris le passage : rien n'est écrit, rien n'est en erreur, la carte ne change pas (rend toujours faux).
function passLost(journal, e) {
  if (e === RACED) {
    // Un autre poste déplie ce journal : il le recopie aussi. Cette page lui laisse le pas (voir YIELD_MS) ; le coup d'œil suivant dit
    // s'il reste une ligne pour elle, ou seulement un écran à mettre à jour.
    looks.yields.set(journal, Date.now() + YIELD_MS);
    roleOf(journal).held = false;
    looks.behind = true;
  } else {
    // Un autre poste a recopié ces versions pendant ce passage. Qui travaille ne change pas non plus : le passage suivant relit, au
    // prochain coup d'œil.
    Object.assign(looks, { again: true, behind: true });
  }
  return false;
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
/** @param {string} journal @param {{ style?: boolean, notes?: boolean, table?: boolean, layout?: boolean, formulas?: boolean, links?: boolean }} [elements] */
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
  if (run.busy) return null;
  run.busy = true;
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
    run.retryAt = Date.now() + retryDelay(state.failure.n);
    console.warn(e);
    noteError(e);
  } finally {
    run.busy = false;
  }
  // Le redessin de l'onglet ne doit pas faire échouer le passage : la recopie a eu lieu, seul l'écran est en retard.
  if (changed || failureShown() !== shown) await Promise.resolve().then(onChange).catch((e) => { console.warn(e); noteError(e); });
  return changed;
}
