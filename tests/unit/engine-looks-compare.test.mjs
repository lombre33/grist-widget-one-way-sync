// Recopie de la CIBLE à plusieurs postes, vue d'un propriétaire (Grist lui dit quelles tables ont changé) : les écritures de la page
// ne valent plus un second passage, le travail d'un autre poste ne fait pas relire le journal à chacun aussitôt, une retouche à la
// main dans une table reçue est toujours relue tout de suite.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import { APPLIED_COL, EXPORT_COL, KEY_COL, KIND, LOT_COL, RECEIVED_COL, SCHEMA_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { planUnpack } from '../../js/engine/logic/journal.js';
import { readSchema } from '../../js/engine/port.js';
import { createJournal, prepareDest } from '../../js/engine/target/journals.js';
import { comparing, forgetJournal, startAutoConsolidation, state, tableKey } from '../../js/engine/target/loop.js';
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
const dropLot = (doc, lines) => doc.addRow(JOURNAL, {
  [EXPORT_COL]: EXPORT, [TABLE_COL]: 'Contacts', [TYPE_COL]: KIND.lot, [SCHEMA_COL]: JSON.stringify(COLUMNS), [LOT_COL]: JSON.stringify({ lignes: lines, total: lines.length }), [RECEIVED_COL]: doc.now(),
});
const alice = city => [['k1', city.length * 100, false, { Nom: 'Alice', Ville: city }]];
let clockBase = 0;
const flush = () => new Promise(resolve => setImmediate(resolve));
async function ticks(n, ms = 10000) {
  for (let i = 0; i < n; i++) {
    mock.timers.tick(ms);
    for (let j = 0; j < 40; j++) await flush();
  }
}
const journalReads = doc => doc.reads.get(JOURNAL) || 0;

// Une page de propriétaire ouverte sur un document qui reçoit, après un premier envoi recopié.
async function openPage() {
  const doc = fakeDoc();
  startEngine({ port: fakePort(doc, { compare: true }) });
  await readSchema();
  await receive();
  forgetJournal(JOURNAL);
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: (clockBase += 1e7) });
  const page = { doc, draws: 0 };
  startAutoConsolidation(async () => { page.draws++; });
  dropLot(doc, alice('Lyon'));
  await ticks(3);
  assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Lyon'], 'le premier envoi est recopié');
  assert.equal(comparing(), true, 'Grist dit ce qui change');
  return page;
}

test('au repos : rien n\'est lu, pas même une ligne du journal ; un passage toutes les cinq minutes', async () => {
  const { doc } = await openPage();
  try {
    await ticks(3);
    const reads = journalReads(doc);
    const picks = doc.picks.length;
    await ticks(12);
    assert.equal(journalReads(doc), reads);
    assert.equal(doc.picks.length, picks, 'Grist dit que rien n\'a changé : aucun coup d\'œil sur le journal');
    await ticks(24);
    assert.equal(journalReads(doc), reads + 1);
  } finally {
    mock.timers.reset();
  }
});

test('une modification arrive : un passage, une lecture du journal, et les écritures de la page ne valent pas un second passage', async () => {
  const { doc } = await openPage();
  try {
    await ticks(6);
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    const reads = journalReads(doc);
    const picks = doc.picks.length;
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'recopiée au coup d\'œil suivant');
    assert.equal(journalReads(doc) - reads, 1);
    await ticks(9);
    assert.equal(journalReads(doc) - reads, 1, 'pas de second passage pour ses propres écritures');
    assert.ok(doc.picks.length > picks && doc.picks.slice(picks).every(p => p.limit === 1 || p.filter?.id), 'seulement des lectures de quelques lignes');
  } finally {
    mock.timers.reset();
  }
});

test('une retouche à la main dans la table reçue est relue au coup d\'œil suivant', async () => {
  const { doc } = await openPage();
  try {
    await ticks(6);
    const row = doc.rows('Contacts')[0];
    doc.apply([['UpdateRecord', 'Contacts', row.id, { Ville: 'Marseille' }]]); // quelqu'un corrige la ville à la main
    await ticks(1);
    const result = state.results.get(tableKey(JOURNAL, 'Contacts'));
    assert.equal(result.driftCount, 1, 'la carte signale la retouche');
  } finally {
    mock.timers.reset();
  }
});

test('un autre poste a déplié et recopié : pas de passage aussitôt, l\'écran suit dans la minute', async () => {
  const page = await openPage();
  const { doc } = page;
  try {
    await ticks(9);
    doc.tick(100);
    dropLot(doc, alice('Brest'));
    doc.apply(planUnpack(doc.rows(JOURNAL), JOURNAL, { exportId: EXPORT }).actions);
    const version = doc.rows(JOURNAL).filter(r => r[KEY_COL] === 'k1').at(-1);
    doc.apply([
      ['BulkAddOrUpdateRecord', 'Contacts', { [KEY_COL]: ['k1'] }, { Nom: ['Alice'], Ville: ['Brest'] }, { on_many: 'all' }],
      ['BulkUpdateRecord', JOURNAL, [version.id], { [APPLIED_COL]: [true], Sync_Etat: ['modif'] }],
    ]);
    const reads = journalReads(doc);
    const draws = page.draws;
    await ticks(1);
    assert.equal(journalReads(doc), reads, 'le journal et la table ont changé, mais rien n\'attend cette page');
    await ticks(2);
    assert.equal(journalReads(doc), reads + 1, 'un passage pour l\'écran, peu après');
    assert.ok(page.draws > draws, 'l\'onglet est redessiné');
    await ticks(12);
    assert.equal(journalReads(doc), reads + 1, 'et un seul');
  } finally {
    mock.timers.reset();
  }
});
