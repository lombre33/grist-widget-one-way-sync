// Recopie de la CIBLE à plusieurs postes, vue d'un éditeur (Grist lui refuse de dire ce qui a changé dans le document) : la page ne
// relit plus le journal entier pour savoir si quelque chose attend, elle en demande une ligne ; un passage ne lit le journal qu'une
// fois ; deux postes ne déplient pas le même envoi ; l'écran suit le travail d'un autre poste sans se presser.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import { APPLIED_COL, EXPORT_COL, KEY_COL, KIND, LOT_COL, RECEIVED_COL, SCHEMA_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { claimActions, planUnpack } from '../../js/engine/logic/journal.js';
import { PROBE_IDS, TAKEOVER_MS, WAIT_MS, YIELD_STRIKES, addedIds, idsBeyond, journalMarks, markedRows, openVerdict, removedIds, rowMark, yieldStep } from '../../js/engine/logic/rhythm.js';
import { readSchema } from '../../js/engine/port.js';
import { createJournal, prepareDest, updateJournalNote } from '../../js/engine/target/journals.js';
import { consolidateAll, forgetJournal, startAutoConsolidation, state } from '../../js/engine/target/loop.js';
import { fakeDoc, fakePort } from './engine-fake.mjs';
import { receivedNames } from './engine-wire.mjs';

const EXPORT = 'fedcba9876543210';
const COLUMNS = [{ id: 'Nom', type: 'Text', label: 'Nom' }, { id: 'Ville', type: 'Text', label: 'Ville' }];
const JOURNAL = 'Journal_Annuaire';

async function receive() {
  const entry = { table: 'Contacts', dest: 'Contacts', columns: COLUMNS, own: ['Nom', 'Ville'] };
  await createJournal(JOURNAL, {
    id: '0123456789abcdef', export: EXPORT, name: 'Annuaire', secret: '', from: { email: 'source@fake.local', docId: 'zyxwvutsrqpo', docName: 'Source' }, tables: [entry], refused: [], missing: {},
  });
  await prepareDest({ dest: 'Contacts', columns: COLUMNS });
}
// Ce que le webhook de la SOURCE dépose : une ligne reçue, pas encore dépliée.
const dropLot = (doc, lines) => doc.addRow(JOURNAL, {
  [EXPORT_COL]: EXPORT, [TABLE_COL]: 'Contacts', [TYPE_COL]: KIND.lot, [SCHEMA_COL]: JSON.stringify(COLUMNS), [LOT_COL]: JSON.stringify({ lignes: lines, total: lines.length }), [RECEIVED_COL]: doc.now(),
});
const alice = city => [['k1', city.length * 100, false, { Nom: 'Alice', Ville: city }]];
// Le moteur garde son rythme d'un essai à l'autre : chaque essai repart d'une heure plus tardive, et oublie ce qu'il sait du journal.
let clockBase = 0;
const flush = () => new Promise(resolve => setImmediate(resolve));
async function ticks(n, ms = 10000) {
  for (let i = 0; i < n; i++) {
    mock.timers.tick(ms);
    for (let j = 0; j < 40; j++) await flush();
  }
}
const journalReads = doc => doc.reads.get(JOURNAL) || 0;

// Une page d'éditeur ouverte sur un document qui reçoit, après un premier envoi recopié ; `port` : ce qu'on change au port.
async function openPage({ port: adjust = p => p, ...options } = {}) {
  const doc = fakeDoc();
  startEngine({ port: adjust(fakePort(doc, options), doc) });
  await readSchema();
  await receive();
  forgetJournal(JOURNAL);
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: (clockBase += 1e7) });
  const page = { doc, draws: 0 };
  startAutoConsolidation(async () => { page.draws++; });
  dropLot(doc, alice('Lyon'));
  await ticks(3);
  assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'le premier envoi est recopié');
  return page;
}
// Ce que fait un autre poste, joué à la main sur le document : il déplie ce qui attend (`unpack`), puis recopie la version de `key`
// et la marque (`copy`).
function otherPage(doc) {
  const unpack = () => doc.apply(planUnpack(doc.rows(JOURNAL), JOURNAL, { exportId: EXPORT }).actions);
  const copy = (key, fields) => {
    const version = doc.rows(JOURNAL).filter(r => r[KEY_COL] === key).at(-1);
    doc.apply([
      ['BulkAddOrUpdateRecord', 'Contacts', { [KEY_COL]: [key] }, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, [v]])), { on_many: 'all' }],
      ['BulkUpdateRecord', JOURNAL, [version.id], { [APPLIED_COL]: [true], Sync_Etat: ['modif'] }],
    ]);
  };
  return { unpack, copy };
}

test('marques d\'un journal : lignes ouvertes, la plus récente, et ce qu\'un coup d\'œil en conclut', () => {
  const version = (id, applied, at = 10) => ({ id, [KEY_COL]: `k${id}`, [APPLIED_COL]: applied, [RECEIVED_COL]: at });
  const raw = (id, at = 20) => ({ id, [TYPE_COL]: KIND.lot, [APPLIED_COL]: false, [RECEIVED_COL]: at });
  const known = journalMarks([version(1, true), version(2, false), raw(3), raw(4)], new Set([3]));
  assert.deepEqual([...known.open], ['2:10', '3:20'], 'la ligne reçue arrivée pendant le passage (4) n\'est pas connue');
  assert.deepEqual([known.openTop, known.top], ['3:20', '4:20']);
  assert.equal(rowMark(null), '');
  assert.equal(openVerdict(undefined, null), 'work', 'aucun passage abouti : il en faut un');
  assert.equal(openVerdict(known, raw(3)), 'same', 'la même ligne attend toujours');
  assert.equal(openVerdict(known, raw(4)), 'work', 'une ligne reçue que ce poste n\'a pas lue');
  assert.equal(openVerdict(known, raw(3, 99)), 'work', 'un numéro rendu à une autre ligne : l\'heure d\'arrivée le dit');
  assert.equal(known.topId, 4, 'numéro de la dernière ligne connue : les suivantes diront que le journal a grandi');
  assert.equal(openVerdict(known, version(7, false)), 'wait', 'version dépliée par un autre poste : on lui laisse un coup d\'œil');
  // La ligne attendue décide, pas la plus récente : en flux continu il y en a toujours une plus récente.
  const waited = { mark: '7:10', id: 7, since: 1000 };
  assert.equal(openVerdict(known, raw(9), { waited, now: 1000 + WAIT_MS - 1 }), 'wait', 'elle est encore ouverte : on attend encore');
  assert.equal(openVerdict(known, raw(9), { waited, now: 1000 + WAIT_MS }), 'work', 'toujours là passé le délai : ce poste s\'en charge');
  assert.equal(openVerdict(known, raw(4), { patient: true }), 'wait', 'un autre poste recopie ce journal : la ligne reçue lui est laissée');
  const waitedRaw = { mark: '8:20', id: 8, since: 1000, raw: true };
  assert.equal(openVerdict(known, raw(9), { waited: waitedRaw, patient: true, now: 1000 + TAKEOVER_MS - 1 }), 'wait', 'une ligne reçue : il a le temps d\'un passage');
  assert.equal(openVerdict(known, raw(9), { waited: waitedRaw, patient: true, now: 1000 + TAKEOVER_MS }), 'work', 'il ne l\'a pas prise : ce poste prend la suite');
  assert.equal(openVerdict(known, raw(9), { waited, patient: true, now: 1000 + WAIT_MS }), 'work', 'une version dépliée et pas recopiée : il est au milieu de son passage, le délai court suffit');
  assert.equal(openVerdict(known, raw(9), { waited: waitedRaw, now: 1000 + WAIT_MS }), 'work', 'sans autre poste connu, une ligne reçue n\'attend pas plus');
  assert.equal(openVerdict(known, version(2, false)), 'changed', 'la plus récente des lignes ouvertes n\'est plus celle qu\'on a laissée');
  assert.equal(openVerdict(known, null), 'changed', 'plus rien d\'ouvert : un autre poste a tout traité');
  assert.equal(openVerdict(journalMarks([version(1, true)]), null), 'same', 'rien d\'ouvert avant, rien après');
  // Une case ni vraie ni fausse n'est pas « ouverte » : le filtre de Grist ne la rendrait pas non plus.
  assert.deepEqual([...journalMarks([{ id: 1, [APPLIED_COL]: null }]).open], []);
  assert.equal(journalMarks([]).topId, 0, 'journal vide');
});

test('qui laisse le pas quand deux postes déplient le même journal', () => {
  assert.deepEqual(yieldStep({ foreign: false, held: true, strikes: 1 }), { yields: false, strikes: 0 }, 'personne d\'autre : rien');
  assert.deepEqual(yieldStep({ foreign: true, held: false }), { yields: true, strikes: 0 }, 'ce poste ne dépliait pas : il laisse le pas');
  assert.deepEqual(yieldStep({ foreign: true, held: true }), { yields: false, strikes: 1 }, 'il dépliait : il continue une fois');
  assert.deepEqual(yieldStep({ foreign: true, held: true, strikes: YIELD_STRIKES - 1 }), { yields: true, strikes: 0 }, 'l\'autre ne s\'est pas retiré');
  assert.deepEqual(yieldStep({ foreign: true, held: false, forced: true }), { yields: false, strikes: 0 }, 'passage demandé ou reprise : jamais');
  assert.deepEqual(idsBeyond(7).slice(0, 2), [8, 9]);
  assert.equal(idsBeyond(7).length, PROBE_IDS);
});

test('marques de la recopie appliquées aux lignes déjà lues ; relecture dès que ce n\'est plus une simple mise à jour', () => {
  const rows = [{ id: 1, [APPLIED_COL]: false, Sync_Etat: '' }, { id: 2, [APPLIED_COL]: false, Sync_Etat: '' }];
  const marks = [
    ['BulkAddOrUpdateRecord', 'Contacts', { [KEY_COL]: ['k1'] }, { Nom: ['A'] }],
    ['BulkUpdateRecord', JOURNAL, [1, 2], { [APPLIED_COL]: [true, true], Sync_Etat: ['ajout', ''] }],
    ['UpdateRecord', JOURNAL, 2, { Sync_Avant: '{}' }],
  ];
  assert.deepEqual(markedRows(rows, JOURNAL, marks), [{ id: 1, [APPLIED_COL]: true, Sync_Etat: 'ajout' }, { id: 2, [APPLIED_COL]: true, Sync_Etat: '', Sync_Avant: '{}' }]);
  assert.equal(rows[0][APPLIED_COL], false, 'les lignes lues ne sont pas modifiées');
  assert.equal(markedRows(rows, JOURNAL, [['BulkUpdateRecord', JOURNAL, [3], { [APPLIED_COL]: [true] }]]), null, 'ligne inconnue : relire');
  assert.equal(markedRows(rows, JOURNAL, [['BulkRemoveRecord', JOURNAL, [1]]]), null, 'autre chose qu\'une mise à jour : relire');
  assert.deepEqual(removedIds([['BulkRemoveRecord', JOURNAL, [1, 2]], ['BulkRemoveRecord', 'Autre', [9]], ['BulkUpdateRecord', JOURNAL, [3], {}]], JOURNAL), [1, 2]);
  const actions = [['BulkUpdateRecord', JOURNAL, [5], {}], ['BulkAddRecord', JOURNAL, [null, null], {}], ['BulkRemoveRecord', JOURNAL, [5]]];
  assert.deepEqual(addedIds(actions, { retValues: [null, [8, 9], null] }), [8, 9]);
  assert.equal(addedIds(actions, { retValues: [null, [8, 9]] }), null, 'réponse d\'une autre forme : relire');
  assert.equal(addedIds(actions, null), null);
  assert.equal(addedIds(actions, { retValues: [null, [8, 'x'], null] }), null);
  // Le lot du dépliage commence par écrire dans les lignes qu'il efface, une valeur qui les change.
  assert.deepEqual(claimActions(JOURNAL, [{ id: 5, [APPLIED_COL]: false }, { id: 6, [APPLIED_COL]: true }], [5, 6]), [['BulkUpdateRecord', JOURNAL, [5, 6], { [APPLIED_COL]: [true, false] }]]);
});

test('au repos, la page ne relit pas le journal : elle en demande une ligne ; un passage toutes les cinq minutes', async () => {
  const { doc } = await openPage();
  try {
    await ticks(3);
    const reads = journalReads(doc);
    const picks = doc.picks.length;
    await ticks(12); // deux minutes sans rien
    assert.equal(journalReads(doc), reads, 'aucune lecture du journal entier');
    const looks = doc.picks.slice(picks);
    assert.ok(looks.length >= 4 && looks.length <= 8, `quelques coups d'œil (${looks.length})`);
    assert.ok(looks.every(p => p.tableId === JOURNAL && p.limit === 1), 'chacun ne demande qu\'une ligne du journal');
    await ticks(24); // quatre minutes de plus : le passage des cinq minutes a eu lieu, un seul
    assert.equal(journalReads(doc), reads + 1);
  } finally {
    mock.timers.reset();
  }
});

test('une modification arrive : recopiée au coup d\'œil suivant, le journal lu une seule fois, pas de second passage', async () => {
  const { doc } = await openPage();
  try {
    await ticks(9); // le repos : un coup d'œil toutes les 30 s
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    const reads = journalReads(doc);
    await ticks(3);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'arrivée en 30 s au plus, sans attendre la minute');
    assert.equal(journalReads(doc) - reads, 1, 'un passage, une lecture du journal');
    await ticks(9);
    assert.equal(journalReads(doc) - reads, 1, 'les écritures de la page ne valent pas un passage de plus');
    assert.equal(doc.rows(JOURNAL).filter(r => r[KEY_COL] === 'k1').length, 1, 'le journal est nettoyé dans le même passage');
  } finally {
    mock.timers.reset();
  }
});

test('un autre poste a tout recopié : cette page ne recopie rien, son écran suit dans la minute', async () => {
  const page = await openPage();
  const { doc } = page;
  try {
    await ticks(9);
    doc.tick(100);
    dropLot(doc, alice('Brest'));
    const other = otherPage(doc);
    other.unpack();
    other.copy('k1', { Nom: 'Alice', Ville: 'Brest' });
    const reads = journalReads(doc);
    const draws = page.draws;
    await ticks(1);
    assert.equal(journalReads(doc), reads, 'rien n\'attend cette page : pas de passage tout de suite');
    await ticks(9);
    assert.equal(journalReads(doc), reads + 1, 'un passage pour l\'écran, dans la minute et demie');
    assert.ok(page.draws > draws, 'l\'onglet est redessiné');
    await ticks(12);
    assert.equal(journalReads(doc), reads + 1, 'et un seul');
  } finally {
    mock.timers.reset();
  }
});

test('un autre poste a déplié sans recopier encore : cette page lui laisse le temps de finir, puis s\'en charge', async () => {
  const { doc } = await openPage();
  try {
    doc.tick(100);
    dropLot(doc, alice('Nice'));
    otherPage(doc).unpack(); // l'autre poste a déplié, puis sa page s'est fermée
    const reads = journalReads(doc);
    await ticks(2);
    assert.equal(journalReads(doc), reads, 'la page lui laisse le temps de finir son passage (WAIT_MS)');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon']);
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Nice'], 'il n\'a pas fini : elle recopie');
  } finally {
    mock.timers.reset();
  }
});

// Une page dont le prochain dépliage croisera celui d'un autre poste (`race.on`) : il a lu le journal au même moment, et son
// dépliage, le même lot, arrive juste avant celui de cette page.
async function racingPage() {
  const race = { on: false };
  const page = await openPage({
    port: (port, fake) => ({
      ...port,
      apply: async (actions) => {
        if (race.on && actions.some(([kind, table]) => kind === 'BulkAddRecord' && table === JOURNAL)) {
          race.on = false;
          fake.apply(structuredClone(actions));
        }
        return port.apply(actions);
      },
    }),
  });
  return Object.assign(page, { race });
}

test('deux postes déplient le même envoi : un seul lot passe, l\'autre n\'écrit rien et ne dit pas d\'erreur', async () => {
  const { doc, race } = await racingPage();
  try {
    doc.tick(100);
    dropLot(doc, [['k2', 500, false, { Nom: 'Bob', Ville: 'Nice' }]]);
    race.on = true;
    await ticks(1);
    assert.equal(race.on, false, 'les deux dépliages ont eu lieu');
    assert.equal(doc.rows(JOURNAL).filter(r => r[KEY_COL] === 'k2').length, 1, 'une seule version dans le journal');
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 0, 'la ligne reçue est effacée');
    assert.ok(!state.results.get(JOURNAL).error, 'la carte ne dit pas d\'erreur');
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'cette page laisse l\'autre poste finir');
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'la version est dépliée : le temps de finir son passage (WAIT_MS)');
    await ticks(1); // il n'a pas recopié : elle s'en charge
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice']);
    assert.equal(doc.rows('Contacts').length, 2, 'aucun doublon dans la table');
  } finally {
    mock.timers.reset();
  }
});

test('la page qui a vu un autre poste déplier lui laisse le pas : l\'envoi suivant ne lui coûte qu\'une lecture, pour son écran', async () => {
  const page = await racingPage();
  const { doc, race } = page;
  const other = otherPage(doc);
  try {
    doc.tick(100);
    dropLot(doc, [['k2', 500, false, { Nom: 'Bob', Ville: 'Nice' }]]);
    race.on = true;
    await ticks(1);
    other.copy('k2', { Nom: 'Bob', Ville: 'Nice' }); // l'autre poste, qui a gagné, finit son travail
    await ticks(8);
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    const reads = journalReads(doc);
    const draws = page.draws;
    await ticks(1);
    assert.equal(journalReads(doc), reads, 'une ligne reçue attend : la page la laisse à l\'autre poste un coup d\'œil');
    other.unpack();
    other.copy('k1', { Nom: 'Alice', Ville: 'Paris' });
    await ticks(1);
    assert.equal(journalReads(doc), reads, 'il l\'a traitée : rien à relire tout de suite');
    await ticks(6);
    assert.equal(journalReads(doc), reads + 1, 'une lecture, dans la minute, pour l\'écran');
    assert.ok(page.draws > draws, 'l\'onglet est redessiné');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris', 'k2:Bob:Nice']);
  } finally {
    mock.timers.reset();
  }
});

test('l\'autre poste ne fait plus rien : la page qui lui laissait le pas prend la suite après le délai, puis ne tarde plus', async () => {
  const { doc, race } = await racingPage();
  const other = otherPage(doc);
  try {
    doc.tick(100);
    dropLot(doc, [['k2', 500, false, { Nom: 'Bob', Ville: 'Nice' }]]);
    race.on = true;
    await ticks(1);
    other.copy('k2', { Nom: 'Bob', Ville: 'Nice' });
    await ticks(8);
    doc.tick(100);
    dropLot(doc, alice('Paris')); // l'autre poste a fermé sa page
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], 'la ligne est laissée à l\'autre poste');
    await ticks(TAKEOVER_MS / 10000 - 1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], 'le temps d\'un de ses passages (TAKEOVER_MS)');
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris', 'k2:Bob:Nice'], 'puis elle prend la suite');
    doc.tick(100);
    dropLot(doc, alice('Brest'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Brest', 'k2:Bob:Nice'], 'elle a déplié : c\'est elle qui travaille, sans attendre');
  } finally {
    mock.timers.reset();
  }
});

// Une page qui laisse le pas à un autre poste : elle a perdu la course du dépliage, l'autre poste a fini son travail.
async function yieldingPage() {
  const page = await racingPage();
  const other = otherPage(page.doc);
  page.doc.tick(100);
  dropLot(page.doc, [['k2', 500, false, { Nom: 'Bob', Ville: 'Nice' }]]);
  page.race.on = true;
  await ticks(1);
  other.copy('k2', { Nom: 'Bob', Ville: 'Nice' });
  await ticks(8);
  return Object.assign(page, { other });
}
const cities = ['Paris', 'Brest', 'Lille', 'Nancy', 'Tours', 'Dijon', 'Reims', 'Rouen', 'Niort', 'Arles', 'Agen', 'Albi'];

test('flux continu, un autre poste recopie : la page qui lui laisse le pas ne relit pas le journal, son écran suit à l\'accalmie', async () => {
  const page = await yieldingPage();
  const { doc, other } = page;
  try {
    const reads = journalReads(doc);
    const draws = page.draws;
    // Toutes les dix secondes : l'autre poste traite l'envoi précédent, un nouvel envoi est déjà là quand la page regarde.
    doc.tick(100);
    dropLot(doc, alice(cities[0]));
    for (const city of cities.slice(1)) {
      await ticks(1);
      other.unpack();
      other.copy('k1', { Nom: 'Alice', Ville: doc.rows('Contacts').find(r => r[KEY_COL] === 'k1').Ville });
      doc.tick(10);
      dropLot(doc, alice(city));
    }
    assert.equal(journalReads(doc), reads, 'deux minutes de flux : le journal n\'est pas relu une seule fois');
    assert.equal(page.draws, draws, 'et la carte attend');
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 1, 'cette page n\'a rien déplié : le dernier envoi attend l\'autre poste');
    other.unpack();
    other.copy('k1', { Nom: 'Alice', Ville: 'Albi' });
    await ticks(7);
    assert.equal(journalReads(doc), reads + 1, 'l\'accalmie : une lecture, dans la minute, pour l\'écran');
    assert.ok(page.draws > draws, 'l\'onglet est redessiné');
    assert.equal(doc.rows('Contacts').length, 2, 'aucun doublon');
  } finally {
    mock.timers.reset();
  }
});

test('flux continu, l\'autre poste a fermé sa page : la suite est prise après le délai, même si des envois continuent d\'arriver', async () => {
  const { doc } = await yieldingPage();
  try {
    // Il y a toujours un envoi plus récent que celui que la page attend : c'est le plus ancien qui décide.
    for (let i = 0; i < TAKEOVER_MS / 10000; i++) {
      doc.tick(10);
      dropLot(doc, alice(cities[i]));
      await ticks(1);
      assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], `à ${(i + 1) * 10} s, la page attend encore l'autre poste`);
    }
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), [`k1:Alice:${cities[TAKEOVER_MS / 10000 - 1]}`, 'k2:Bob:Nice'], 'délai passé : tout ce qui attendait est recopié');
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 0);
    doc.tick(10);
    dropLot(doc, alice('Valence'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Valence', 'k2:Bob:Nice'], 'c\'est elle qui travaille maintenant, sans attendre');
  } finally {
    mock.timers.reset();
  }
});

test('un passage trouve le travail d\'un autre poste : la page qui ne dépliait pas lui laisse le pas, sans rien déplier', async () => {
  const { doc } = await openPage();
  const other = otherPage(doc);
  try {
    // Une page qui n'a encore rien déplié elle-même : elle vient d'ouvrir, tout était recopié.
    forgetJournal(JOURNAL);
    await ticks(1);
    doc.tick(100);
    dropLot(doc, [['k2', 500, false, { Nom: 'Bob', Ville: 'Nice' }]]);
    other.unpack(); // un autre poste déplie, sans avoir recopié encore
    doc.tick(1);
    dropLot(doc, alice('Paris')); // et un envoi de plus arrive, que cette page voit la première
    const reads = journalReads(doc);
    await ticks(1);
    assert.equal(journalReads(doc), reads + 1, 'elle lit le journal pour s\'en charger');
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 1, 'y voit le travail de l\'autre poste, et ne déplie rien');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'ni ne recopie');
    assert.ok(!state.results.get(JOURNAL).error, 'la carte ne dit pas d\'erreur');
    other.copy('k2', { Nom: 'Bob', Ville: 'Nice' });
    other.unpack();
    other.copy('k1', { Nom: 'Alice', Ville: 'Paris' });
    await ticks(1);
    assert.equal(journalReads(doc), reads + 1, 'l\'autre poste a fini : rien à relire tout de suite');
    await ticks(6);
    assert.equal(journalReads(doc), reads + 2, 'une lecture, dans la minute, pour l\'écran');
    assert.equal(doc.rows('Contacts').length, 2, 'aucun doublon');
  } finally {
    mock.timers.reset();
  }
});

test('la ligne d\'essai du lien n\'est pas le travail d\'un autre poste : le premier envoi est déplié sans attendre', async () => {
  const { doc } = await openPage();
  try {
    forgetJournal(JOURNAL);
    await ticks(1); // une page qui vient d'ouvrir, et n'a rien déplié elle-même
    // « Tester le lien » pose par le formulaire une ligne qui n'est ni reçue ni dépliée (voir form-link.js).
    doc.addRow(JOURNAL, { [KEY_COL]: '', Sync_Auteur: 'a1b2c3d4', [RECEIVED_COL]: doc.now() });
    doc.tick(1);
    dropLot(doc, alice('Paris'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'l\'envoi est recopié au premier coup d\'œil');
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 0, 'et déplié');
  } finally {
    mock.timers.reset();
  }
});

test('deux postes dépliaient chacun de leur côté : celui qui revoit le travail de l\'autre deux passages de suite se retire', async () => {
  const { doc } = await openPage(); // cette page vient de déplier : elle travaille
  const other = otherPage(doc);
  const lots = () => doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length;
  const round = async (key, city) => {
    doc.tick(10);
    dropLot(doc, [[key, 500 + doc.now(), false, { Nom: key, Ville: city }]]);
    other.unpack(); // l'autre poste a pris cet envoi
    doc.tick(1);
    dropLot(doc, alice(city)); // celui-ci est pour cette page
    await ticks(1);
  };
  try {
    await round('k2', 'Paris');
    assert.equal(lots(), 0, 'premier croisement : elle continue');
    await round('k3', 'Brest');
    assert.equal(lots(), 1, 'second croisement de suite : elle se retire, l\'envoi reste à l\'autre poste');
    assert.ok(!state.results.get(JOURNAL).error);
  } finally {
    mock.timers.reset();
  }
});

test('« Synchroniser » sur une page qui laisse le pas : le passage demandé fait le travail', async () => {
  const { doc } = await yieldingPage();
  try {
    doc.tick(10);
    dropLot(doc, alice('Paris'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], 'la page attend l\'autre poste');
    await consolidateAll({ reread: true });
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris', 'k2:Bob:Nice'], 'la personne a demandé : c\'est fait');
  } finally {
    mock.timers.reset();
  }
});

test('au repos, le coup d\'œil approfondi ne télécharge aucune ligne : il demande les numéros qui suivraient la dernière connue', async () => {
  const { doc } = await openPage();
  try {
    doc.picks.length = 0;
    await ticks(12);
    const deep = doc.picks.filter(p => p.filter && p.filter.id);
    assert.ok(deep.length >= 1, 'au moins un coup d\'œil approfondi en deux minutes');
    const top = Math.max(...doc.rows(JOURNAL).map(r => r.id));
    for (const pick of deep) assert.deepEqual([pick.filter.id[0], pick.filter.id.length, pick.limit], [top + 1, PROBE_IDS, 1]);
    assert.ok(doc.picks.every(p => p.filter), 'aucune lecture sans filtre : la dernière ligne du journal n\'est jamais téléchargée');
  } finally {
    mock.timers.reset();
  }
});

test('l\'autre poste déplie mais ne recopie jamais (il n\'a pas le droit d\'écrire dans la table) : cette page recopie, puis ne lui laisse plus le pas', async () => {
  const { doc, other } = await yieldingPage();
  try {
    doc.tick(10);
    dropLot(doc, alice('Paris'));
    await ticks(1);
    other.unpack(); // il déplie, sa recopie est refusée
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], 'la version est dépliée : le temps de finir (WAIT_MS)');
    await ticks(2);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris', 'k2:Bob:Nice'], 'il n\'a pas fini : cette page recopie');
    doc.tick(10);
    dropLot(doc, alice('Valence'));
    await ticks(3); // au repos, une page d'éditeur regarde toutes les trente secondes
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Valence', 'k2:Bob:Nice'], 'l\'envoi suivant, elle le prend à son premier coup d\'œil, sans la minute d\'attente');
  } finally {
    mock.timers.reset();
  }
});

test('un autre poste recopie et fait le ménage pendant ce passage : rien n\'est en erreur, le passage suivant relit', async () => {
  const hook = { on: false };
  const page = await openPage({
    port: (port, fake) => ({
      ...port,
      apply: async (actions) => {
        // Juste avant la recopie de cette page : l'autre poste a recopié ces versions, puis une plus récente encore, arrivée entre-temps,
        // et il a fait le ménage : les versions que cette page va marquer ne sont plus dans le journal.
        if (hook.on && actions.some(([kind, table]) => kind === 'BulkAddOrUpdateRecord' && table === 'Contacts')) {
          hook.on = false;
          const open = fake.rows(JOURNAL).filter(r => r[KEY_COL] === 'k1' && r[APPLIED_COL] === false);
          fake.apply([
            ['BulkAddOrUpdateRecord', 'Contacts', { [KEY_COL]: ['k1'] }, { Nom: ['Alice'], Ville: ['Bordeaux'] }, { on_many: 'all' }],
            ['AddRecord', JOURNAL, null, { ...open.at(-1), id: undefined, Ville: 'Bordeaux', [APPLIED_COL]: true, Sync_Etat: 'modif' }],
            ['BulkRemoveRecord', JOURNAL, open.map(r => r.id)],
          ]);
        }
        return port.apply(actions);
      },
    }),
  });
  const { doc } = page;
  try {
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    doc.tick(1);
    dropLot(doc, alice('Valence'));
    hook.on = true;
    const reads = journalReads(doc);
    await ticks(1);
    assert.equal(hook.on, false, 'les deux recopies se sont croisées');
    assert.ok(!state.results.get(JOURNAL).error, 'la carte ne dit pas d\'erreur');
    assert.equal(state.failure, null, 'ni le bandeau');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Bordeaux'], 'rien de cette page n\'est écrit : Grist refuse tout son lot');
    await ticks(1);
    assert.equal(journalReads(doc), reads + 2, 'le passage suivant relit, au coup d\'œil suivant');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Bordeaux']);
    assert.ok(!state.results.get(JOURNAL).error);
    assert.equal(doc.rows('Contacts').length, 1, 'aucun doublon');
  } finally {
    mock.timers.reset();
  }
});

test('réception en lecture seule : la page d\'un éditeur laisse une minute à celle d\'un propriétaire, qui ne laisse le pas à personne', async () => {
  const crossings = async (doc, other) => {
    for (const [key, city] of [['k2', 'Paris'], ['k3', 'Brest']]) {
      doc.tick(10);
      dropLot(doc, [[key, 500 + doc.now(), false, { Nom: key, Ville: city }]]);
      other.unpack();
      doc.tick(1);
      dropLot(doc, alice(city));
      await ticks(1);
    }
  };
  const lots = doc => doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length;
  const owner = await openPage();
  try {
    await updateJournalNote(JOURNAL, n => ({ ...n, verrou: true }));
    await consolidateAll({ reread: true });
    await crossings(owner.doc, otherPage(owner.doc));
    assert.equal(lots(owner.doc), 0, 'propriétaire : deux croisements de suite, et elle déplie toujours');
  } finally {
    mock.timers.reset();
  }
  const { doc } = await openPage({ owner: false });
  try {
    await updateJournalNote(JOURNAL, n => ({ ...n, verrou: true }));
    await consolidateAll({ reread: true });
    doc.tick(10);
    dropLot(doc, alice('Valence'));
    await ticks(TAKEOVER_MS / 10000);
    assert.equal(lots(doc), 1, 'éditeur : l\'envoi est laissé une minute à la page d\'un propriétaire');
    await ticks(1);
    assert.equal(lots(doc), 0, 'personne ne l\'a pris : elle le déplie, pour que sa carte dise ce qui attend');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'sans le recopier : seul un propriétaire écrit dans la table');
  } finally {
    mock.timers.reset();
  }
});

test('un port sans lecture partielle garde le rythme d\'avant : un passage par minute au repos', async () => {
  const { doc } = await openPage({ pick: false });
  try {
    await ticks(9);
    const reads = journalReads(doc);
    await ticks(18); // trois minutes
    assert.ok(journalReads(doc) - reads >= 3, 'le journal est relu chaque minute');
    assert.equal(doc.picks.length, 0);
    doc.tick(100);
    dropLot(doc, alice('Metz'));
    await ticks(7);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Metz'], 'et les envois arrivent comme avant');
  } finally {
    mock.timers.reset();
  }
});

test('un passage qui n\'a pas tout déplié revient au coup d\'œil suivant', async () => {
  const { doc } = await openPage();
  try {
    await ticks(9);
    doc.tick(100);
    // Plus de lignes reçues qu'un passage n'en déplie (500) : le reste attend le passage suivant.
    for (let n = 0; n < 501; n++) dropLot(doc, [[`m${n}`, 1000 + n, false, { Nom: `N${n}`, Ville: 'Pau' }]]);
    await ticks(3);
    assert.equal(doc.rows(JOURNAL).filter(r => r[TYPE_COL] === KIND.lot).length, 0, 'tout est déplié en deux passages');
    assert.equal(doc.rows('Contacts').length, 502);
  } finally {
    mock.timers.reset();
  }
});

// Onglet en arrière-plan : la page reste en secours (voir dueHidden).
const hideable = (shown) => port => ({ ...port, page: { ...port.page, visible: () => shown.now } });

test('onglet en arrière-plan : la page ne lit rien de lourd, et recopie en secours ce que personne n\'a pris au bout d\'une à deux minutes', async () => {
  const shown = { now: true };
  const { doc } = await openPage({ port: hideable(shown) });
  try {
    await ticks(3);
    shown.now = false;
    const reads = journalReads(doc);
    const picks = doc.picks.length;
    await ticks(30); // cinq minutes cachée, sans rien : ni passage de routine, ni lecture du journal
    assert.equal(journalReads(doc), reads, 'aucune lecture du journal entier');
    const looks = doc.picks.slice(picks);
    assert.ok(looks.length >= 4 && looks.length <= 6, `un coup d'œil par minute (${looks.length})`);
    assert.ok(looks.every(p => p.tableId === JOURNAL && p.limit === 1));
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    await ticks(5);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'pas encore : une page visible a d\'abord sa chance');
    await ticks(9);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'personne ne l\'a pris : la page cachée s\'en charge');
    assert.equal(journalReads(doc) - reads, 1, 'un seul passage');
  } finally {
    mock.timers.reset();
  }
});

test('onglet en arrière-plan : quand une page visible fait le travail, la page cachée ne lit jamais le journal', async () => {
  const shown = { now: true };
  const { doc } = await openPage({ port: hideable(shown) });
  try {
    await ticks(3);
    shown.now = false;
    const other = otherPage(doc);
    const reads = journalReads(doc);
    for (const city of ['Paris', 'Grenoble', 'Marseille-en-Beauvaisis']) {
      doc.tick(100);
      dropLot(doc, alice(city));
      await ticks(2);
      other.unpack();
      other.copy('k1', { Nom: 'Alice', Ville: city });
      await ticks(7);
    }
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Marseille-en-Beauvaisis']);
    assert.equal(journalReads(doc), reads, 'la page cachée n\'a rien lu ni écrit');
  } finally {
    mock.timers.reset();
  }
});
