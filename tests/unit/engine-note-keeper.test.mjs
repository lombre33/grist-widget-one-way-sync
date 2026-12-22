// Deux postes écrivent la même note au même instant : la seconde écriture, partie d'une note lue avant la première, l'efface
// (Grist n'a pas d'écriture conditionnelle sur une note). Une écriture qui compte laisse sa marque, la page relit un peu plus
// tard et refait son changement s'il a été effacé (js/engine/note-keeper.js). L'« autre poste » est ici une écriture faite
// directement dans le document en mémoire, à partir d'une note lue avant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import { noteChecks, setNoteChecks } from '../../js/engine/note-keeper.js';
import { WRITES_KEY } from '../../js/engine/logic/note-guard.js';
import { readSourceNote, updateSourceNote } from '../../js/engine/source/synchro.js';
import { createReception } from '../../js/engine/target/receive.js';
import { updateJournalNote } from '../../js/engine/target/journals.js';
import { readSchema } from '../../js/engine/port.js';
import { fakePair } from './engine-fake.mjs';
import { exportAnnuaire, invite } from './engine-wire.mjs';

const JOURNAL = 'Journal_Annuaire';

// Une SOURCE et une CIBLE branchées ; `on(doc)` met le moteur sur ce document et compte ses écritures de notes (`writes`).
async function reception(tag) {
  const { world, source, target } = fakePair(tag);
  const exp = await exportAnnuaire(world, source);
  const { invitation } = await invite({ world, target, exp });
  await createReception(invitation, invitation.tables.map(tb => ({ tb, dest: 'Annuaire_recu' })), { reserve: false, options: {} });
  const counts = { writes: 0, after: null };
  const on = (doc) => {
    const port = world.port(doc);
    startEngine({
      port: {
        ...port,
        apply: async (actions) => {
          const answer = await port.apply(actions);
          if (actions.some(a => a[1] === '_grist_Tables_column' && 'widgetOptions' in (a[3] || {}))) {
            counts.writes += 1;
            if (counts.after) counts.after();
          }
          return answer;
        },
      },
      version: '9.9.9',
    });
    setNoteChecks([0, 0]);
  };
  return { source, target, on, counts };
}

const columnOf = (doc, tableId, colId) => {
  const table = doc.fetchRows('_grist_Tables').find(tb => tb.tableId === tableId);
  return doc.fetchRows('_grist_Tables_column').find(c => c.parentId === table.id && c.colId === colId);
};
const noteOf = (doc, tableId, colId) => JSON.parse(columnOf(doc, tableId, colId).widgetOptions || '{}').syncNote;
// L'autre poste écrit `change(note lue avant)` : toute la note, comme le fait le widget.
const otherPc = (doc, tableId, colId, read, change) => doc.apply([['UpdateRecord', '_grist_Tables_column', columnOf(doc, tableId, colId).id,
  { widgetOptions: JSON.stringify({ syncNote: change(read) }) }]]);
const journalRead = doc => noteOf(doc, JOURNAL, 'Synchro_Ids');
const sourceRead = doc => noteOf(doc, 'Synchro', 'Synchro_Export');

test('un choix de la personne effacé par l\'écriture d\'un autre poste est refait, et l\'écriture de l\'autre poste reste', async () => {
  const { target, on, counts } = await reception('31');
  on(target);
  const before = journalRead(target); // ce que l'autre poste a lu, juste avant
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true }));
  assert.equal(journalRead(target).archive, true);
  assert.equal(journalRead(target)[WRITES_KEY].length, 1, 'l\'écriture a laissé sa marque');
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => ({ ...n, refused: ['Autre'] }));
  assert.equal(journalRead(target).archive, undefined, 'le choix est effacé par l\'autre poste');
  await noteChecks();
  const note = journalRead(target);
  assert.equal(note.archive, true, 'le choix est revenu');
  assert.deepEqual(note.refused, ['Autre'], 'ce que l\'autre poste a écrit est gardé');
  assert.equal(counts.writes, 2, 'une écriture, puis une seule de plus pour refaire');
});

test('rien n\'est récrit quand la note a tenu, ni quand un autre poste a écrit après l\'avoir lue', async () => {
  const { target, on, counts } = await reception('32');
  on(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true }));
  await noteChecks();
  assert.equal(counts.writes, 1, 'personne d\'autre n\'a écrit : une seule écriture');
  await updateJournalNote(JOURNAL, n => ({ ...n, ask: true }));
  otherPc(target, JOURNAL, 'Synchro_Ids', journalRead(target), n => ({ ...n, tally: { T: { n: 3, t: 1 } } })); // parti de la note d'après
  await noteChecks();
  assert.equal(counts.writes, 2);
  assert.equal(journalRead(target).ask, true);
  assert.deepEqual(journalRead(target).tally, { T: { n: 3, t: 1 } });
});

test('l\'écriture de l\'autre poste arrive après la première relecture : la seconde la voit', async () => {
  const { target, on } = await reception('33');
  on(target);
  setNoteChecks([0, 40]);
  const before = journalRead(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true }));
  await new Promise((resolve) => { setTimeout(resolve, 10); }); // la première relecture est passée, la note tenait
  assert.equal(journalRead(target).archive, true);
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => ({ ...n, refused: ['Tard'] }));
  await noteChecks();
  assert.equal(journalRead(target).archive, true);
  assert.deepEqual(journalRead(target).refused, ['Tard']);
});

test('ce qu\'un passage recalcule s\'écrit sans marque et ne se rejoue pas (une valeur périmée ne revient pas)', async () => {
  const { target, on, counts } = await reception('34');
  on(target);
  const before = journalRead(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, tooBig: ['Gros'] }), { light: true });
  assert.equal(journalRead(target)[WRITES_KEY], undefined, 'pas de marque');
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => ({ ...n, tooBig: ['Plus récent'] }));
  await noteChecks();
  assert.deepEqual(journalRead(target).tooBig, ['Plus récent']);
  assert.equal(counts.writes, 1);
});

test('un autre poste qui efface à chaque fois : le changement est refait trois fois, pas plus', async (t) => {
  const { target, on, counts } = await reception('35');
  on(target);
  const before = journalRead(target);
  const warned = t.mock.method(console, 'warn', () => {});
  counts.after = () => otherPc(target, JOURNAL, 'Synchro_Ids', before, n => ({ ...n, refused: ['Têtu'] }));
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true }));
  await noteChecks();
  counts.after = null;
  assert.equal(counts.writes, 4, 'l\'écriture et trois reprises');
  assert.equal(journalRead(target).archive, undefined);
  assert.equal(warned.mock.calls.length, 1, 'l\'abandon est noté dans la console');
});

test('un changement rendu tel quel n\'écrit rien ; un journal absent est une erreur', async () => {
  const { target, on, counts } = await reception('36');
  on(target);
  const note = await updateJournalNote(JOURNAL, n => n);
  assert.equal(note.export.length > 0, true, 'la note lue est rendue');
  assert.equal(counts.writes, 0);
  await assert.rejects(updateJournalNote('Journal_Inconnu', n => ({ ...n, archive: true })), /journal introuvable/);
});

test('note de la SOURCE : une pause effacée par un autre poste revient, une observation ne se rejoue pas', async () => {
  const { source, on, counts } = await reception('37');
  on(source);
  const before = sourceRead(source);
  await updateSourceNote(n => ({ ...n, nomDoc: 'Annuaire central' }));
  otherPc(source, 'Synchro', 'Synchro_Export', before, n => ({ ...n, publicCoupe: true }));
  await noteChecks();
  const note = readSourceNote(await readSchema());
  assert.equal(note.nomDoc, 'Annuaire central');
  assert.equal(note.publicCoupe, true);
  assert.equal(note.exports.length, 1, 'le reste de la note est là');
  const writes = counts.writes;
  const stale = sourceRead(source);
  await updateSourceNote(n => ({ ...n, lignes: { x: { at: 1, n: {} } } }), { light: true });
  otherPc(source, 'Synchro', 'Synchro_Export', stale, n => ({ ...n, lignes: { x: { at: 2, n: {} } } }));
  await noteChecks();
  assert.equal(sourceRead(source).lignes.x.at, 2);
  assert.equal(counts.writes, writes + 1);
});

test('le moteur est passé à un autre document avant la relecture : elle est laissée', async () => {
  const { source, target, on, counts } = await reception('38');
  on(target);
  const before = journalRead(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true }));
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => n);
  on(source); // un autre port : la relecture ne lit ni n'écrit dans un document qui n'est pas le sien
  await noteChecks();
  assert.equal(counts.writes, 1);
  assert.equal(journalRead(target).archive, undefined);
});

test('deux choix de suite effacés ensemble sont refaits dans leur ordre : le dernier choix reste le dernier', async () => {
  const { target, on, counts } = await reception('39');
  on(target);
  setNoteChecks([20, 60]);
  const before = journalRead(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true })); // coché...
  await updateJournalNote(JOURNAL, ({ archive, ...rest }) => rest); // ... puis décoché
  assert.equal(journalRead(target).archive, undefined);
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => ({ ...n, refused: ['Entre deux'] }));
  await noteChecks();
  assert.equal(journalRead(target).archive, undefined, 'le premier choix, plus ancien, n\'est pas remis par-dessus le second');
  assert.deepEqual(journalRead(target).refused, ['Entre deux']);
  assert.equal(counts.writes, 3, 'deux écritures, puis une seule pour refaire les deux');
});

test('un choix plus ancien effacé n\'est pas refait par-dessus un choix plus récent du même réglage', async () => {
  const { target, on } = await reception('40');
  on(target);
  setNoteChecks([15, 80]);
  const before = journalRead(target);
  await updateJournalNote(JOURNAL, n => ({ ...n, archive: true })); // coché
  await new Promise((resolve) => { setTimeout(resolve, 30); }); // sa première relecture est passée
  otherPc(target, JOURNAL, 'Synchro_Ids', before, n => n); // l'autre poste efface le choix...
  await updateJournalNote(JOURNAL, ({ archive, ...rest }) => ({ ...rest, ask: true })); // ... et la personne décoche (note déjà sans la coche)
  await noteChecks();
  assert.equal(journalRead(target).archive, undefined, 'la coche, plus ancienne, ne revient pas');
  assert.equal(journalRead(target).ask, true);
});
