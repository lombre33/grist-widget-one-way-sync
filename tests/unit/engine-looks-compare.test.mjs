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
// `onCompare` : appelé à chaque fois que la page demande à Grist ce qui a changé, avant la réponse.
async function openPage({ onCompare = () => {} } = {}) {
  const doc = fakeDoc();
  const port = fakePort(doc, { compare: true });
  const compare = port.docChanges;
  startEngine({ port: { ...port, docChanges: async (since) => { onCompare(doc); return compare(since); } } });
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

// La page prend son repère après ses propres écritures : ce que Grist dit changé ensuite n'est jamais d'elle.
test('une retouche à la main faite juste après une écriture de la page, dans la même table, est relue au coup d\'œil suivant', async () => {
  const { doc } = await openPage();
  try {
    await ticks(6);
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'la page vient d\'écrire dans la table');
    const row = doc.rows('Contacts')[0];
    doc.apply([['UpdateRecord', 'Contacts', row.id, { Ville: 'Marseille' }]]); // retouche, avant le coup d'œil suivant de la page
    await ticks(1);
    assert.equal(state.results.get(tableKey(JOURNAL, 'Contacts')).driftCount, 1, 'la carte signale la retouche');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Marseille'], 'et la retouche reste');
    // Même chose quand la page n'a écrit que dans le journal (un renvoi sans effet : seules les marques des versions changent).
    doc.apply([['UpdateRecord', 'Contacts', row.id, { Ville: 'Paris' }]]);
    await ticks(3);
    assert.equal(state.results.get(tableKey(JOURNAL, 'Contacts')).driftCount, 0, 'retouche défaite à la main : plus d\'écart');
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    await ticks(1);
    assert.ok(doc.rows(JOURNAL).filter(r => r[KEY_COL] === 'k1').every(r => r[APPLIED_COL]), 'le renvoi est marqué, sans rien changer à la table');
    doc.apply([['UpdateRecord', 'Contacts', row.id, { Ville: 'Nice' }]]);
    const reads = journalReads(doc);
    await ticks(1);
    assert.equal(state.results.get(tableKey(JOURNAL, 'Contacts')).driftCount, 1, 'la retouche qui suit est signalée aussi');
    await ticks(9);
    assert.equal(journalReads(doc) - reads, 1, 'un seul passage pour elle');
  } finally {
    mock.timers.reset();
  }
});

test('un envoi déposé pendant qu\'un passage écrit est pris au coup d\'œil suivant', async () => {
  let compares = 0;
  let during = null;
  const { doc } = await openPage({ onCompare: (grist) => { compares++; if (during && compares === during.at) during.drop(grist); } });
  try {
    await ticks(6);
    doc.tick(100);
    dropLot(doc, alice('Paris'));
    // La page demande ce qui a changé (elle voit l'envoi, passe et écrit), puis prend son repère : le second envoi se dépose juste avant.
    during = { at: compares + 2, drop: (grist) => { grist.tick(100); dropLot(grist, alice('Bordeaux')); } };
    await ticks(1);
    assert.equal(compares, during.at, 'le repère est pris après les écritures du passage');
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Paris'], 'le premier envoi est recopié, le second vient de se déposer');
    await ticks(1);
    assert.deepEqual(receivedNames(doc, 'Contacts'), ['k1:Alice:Bordeaux'], 'il est recopié au coup d\'œil suivant, pas cinq minutes plus tard');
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
