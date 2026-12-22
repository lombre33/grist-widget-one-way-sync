// Recopie de la CIBLE à plusieurs postes, vue d'un éditeur (Grist lui refuse de dire ce qui a changé dans le document) : la page ne
// relit plus le journal entier pour savoir si quelque chose attend, elle en demande une ligne ; un passage ne lit le journal qu'une
// fois ; deux postes ne déplient pas le même envoi ; l'écran suit le travail d'un autre poste sans se presser.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import { APPLIED_COL, EXPORT_COL, KEY_COL, KIND, LOT_COL, RECEIVED_COL, SCHEMA_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { claimActions, planUnpack } from '../../js/engine/logic/journal.js';
import { addedIds, journalMarks, markedRows, openVerdict, removedIds, rowMark } from '../../js/engine/logic/rhythm.js';
import { readSchema } from '../../js/engine/port.js';
import { createJournal, prepareDest } from '../../js/engine/target/journals.js';
import { forgetJournal, startAutoConsolidation, state } from '../../js/engine/target/loop.js';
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
  assert.equal(openVerdict(known, version(7, false)), 'wait', 'version dépliée par un autre poste : on lui laisse un coup d\'œil');
  assert.equal(openVerdict(known, version(7, false), '7:10'), 'work', 'toujours là au coup d\'œil suivant : ce poste s\'en charge');
  assert.equal(openVerdict(known, raw(4), '', true), 'wait', 'un autre poste recopie ce journal : la ligne reçue lui est laissée un coup d\'œil');
  assert.equal(openVerdict(known, raw(4), '4:20', true), 'work', 'il ne l\'a pas prise : ce poste s\'en charge');
  assert.equal(openVerdict(known, version(2, false)), 'changed', 'la plus récente des lignes ouvertes n\'est plus celle qu\'on a laissée');
  assert.equal(openVerdict(known, null), 'changed', 'plus rien d\'ouvert : un autre poste a tout traité');
  assert.equal(openVerdict(journalMarks([version(1, true)]), null), 'same', 'rien d\'ouvert avant, rien après');
  // Une case ni vraie ni fausse n'est pas « ouverte » : le filtre de Grist ne la rendrait pas non plus.
  assert.deepEqual([...journalMarks([{ id: 1, [APPLIED_COL]: null }]).open], []);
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

test('un autre poste a déplié sans recopier encore : cette page lui laisse un coup d\'œil, puis s\'en charge s\'il n\'a pas fini', async () => {
  const { doc } = await openPage();
  try {
    doc.tick(100);
    dropLot(doc, alice('Nice'));
    otherPage(doc).unpack(); // l'autre poste a déplié, puis sa page s'est fermée
    const reads = journalReads(doc);
    await ticks(1);
    assert.equal(journalReads(doc), reads, 'au premier coup d\'œil, la page attend');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon']);
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Nice'], 'au suivant, elle recopie');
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

test('l\'autre poste ne fait plus rien : la page qui lui laissait le pas prend l\'envoi un coup d\'œil plus tard, puis ne tarde plus', async () => {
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
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon', 'k2:Bob:Nice'], 'un coup d\'œil de patience');
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris', 'k2:Bob:Nice'], 'puis elle s\'en charge');
    doc.tick(100);
    dropLot(doc, alice('Brest'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Brest', 'k2:Bob:Nice'], 'elle a déplié : c\'est elle qui travaille, sans attendre');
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
