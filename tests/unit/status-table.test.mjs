// Table d'état des réceptions : formules, lignes tenues d'accord avec les réceptions, création et retrait sur un Grist en mémoire.
// Le calcul lui-même (Grist recalcule à chaque arrivée, page fermée) est essayé dans un vrai Grist : `ONLY_STATUS=1` de l'e2e.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import {
  STATUS, STATUS_HIDDEN, TRACK_FORMULA, formulaActions, ownsStatus, rawFormula, rowActions, settleActions, stateFormula, statusColumns,
  statusReceptions, statusTableId, waitingFormula,
} from '../../js/engine/logic/status-table.js';
import { readSchema } from '../../js/engine/port.js';
import { createJournal } from '../../js/engine/target/journals.js';
import { createStatusTable, removeStatusTable, statusKind, syncStatusTable } from '../../js/engine/target/status-table.js';
import { fakeDoc, fakePort } from './engine-fake.mjs';

const TEXTS = { name: 'Réception', tables: 'Tables', state: 'État', count: 'En attente', arrival: 'Arrivée', copy: 'Recopie', ok: 'À jour', waiting: 'En attente', lost: 'Perdu' };

test('formules : chaque journal est nommé dans une fonction, un journal supprimé ne met en erreur que sa ligne', () => {
  const text = waitingFormula(['Journal_A', 'Journal_B']);
  assert.match(text, /^tables = \{"Journal_A": lambda: Journal_A, "Journal_B": lambda: Journal_B\}$/m);
  assert.match(text, /except NameError:\n {2}journal = None/);
  assert.match(text, /return len\(journal\.lookupRecords\(Sync_Applique=False\)\)$/);
  assert.match(rawFormula(['Journal_A']), /- len\(journal\.lookupRecords\(Sync_Applique=False, Synchro_Type=""\)\)$/);
  assert.match(waitingFormula([]), /^tables = \{\}$/m, 'sans réception, la formule reste valide');
  assert.doesNotMatch(waitingFormula(['Journal_A', 'x"); import os']), /import os/, 'un nom qui n\'est pas un identifiant est écarté');
});

test('suivi : l\'heure est lue par time.time(), jamais NOW() ; l\'état est écrit dans la langue de la personne', () => {
  assert.match(TRACK_FORMULA, /time\.time\(\)/);
  assert.doesNotMatch(TRACK_FORMULA, /NOW\(/);
  assert.equal(stateFormula({ ok: 'À jour', waiting: 'En attente', lost: 'L\'"x"' }).split('\n').at(-1), 'return "À jour" if not n else "En attente"');
  assert.match(stateFormula({ ok: 'a', waiting: 'b', lost: 'L\'"x"' }), /return "L'\\"x\\""/, 'un texte à guillemets reste un texte');
});

test('colonnes : dates dans le fuseau du document, colonnes techniques listées, formule de suivi en déclenchement', () => {
  const columns = statusColumns(['Journal_A'], { texts: TEXTS, zone: 'Europe/Paris', format: { date: 'DD/MM/YYYY', time: 'HH:mm' } });
  assert.deepEqual(columns.map(c => c.id), ['Reception', 'Tables', 'Etat', 'En_attente', 'Dernier_envoi', 'Derniere_recopie', 'Journal', 'Bruts', 'Suivi']);
  assert.equal(columns.find(c => c.id === STATUS.arrival).type, 'DateTime:Europe/Paris');
  assert.equal(JSON.parse(columns.find(c => c.id === STATUS.copy).widgetOptions).dateFormat, 'DD/MM/YYYY');
  const track = columns.find(c => c.id === STATUS.track);
  assert.deepEqual([track.isFormula, track.recalcWhen], [false, 0]);
  assert.deepEqual(STATUS_HIDDEN, ['Journal', 'Bruts', 'Suivi']);
});

test('réceptions qui ont leur ligne : pas un lien public ; nom et tables de destination', () => {
  const received = [
    { journal: 'Journal_A', note: { name: 'Annuaire', export: 'e1', tables: [{ table: 'Contacts', dest: 'Contacts' }, { table: 'Villes', dest: 'Communes' }] } },
    { journal: 'Journal_P', note: { name: 'Public', export: 'e2', base: 'https://x', tables: [{ table: 'T', dest: 'T' }] } },
  ];
  assert.deepEqual(statusReceptions(received), [{ journal: 'Journal_A', name: 'Annuaire', tables: 'Contacts, Communes' }]);
});

test('lignes : ajoutées, corrigées, retirées, doublon retiré ; rien à écrire quand tout est d\'accord', () => {
  const receptions = [{ journal: 'Journal_A', name: 'Annuaire', tables: 'Contacts' }, { journal: 'Journal_B', name: 'Budget', tables: 'Lignes' }];
  const rows = [
    { id: 1, Reception: 'Ancien nom', Tables: 'Contacts', Journal: 'Journal_A' },
    { id: 2, Reception: 'Annuaire', Tables: 'Contacts', Journal: 'Journal_A' },
    { id: 3, Reception: 'Parti', Tables: 'X', Journal: 'Journal_Z' },
  ];
  assert.deepEqual(rowActions('Synchro_Etat', rows, receptions), [
    ['BulkRemoveRecord', 'Synchro_Etat', [2, 3]],
    ['BulkAddRecord', 'Synchro_Etat', [null], { Reception: ['Budget'], Tables: ['Lignes'], Journal: ['Journal_B'] }],
    ['UpdateRecord', 'Synchro_Etat', 1, { Reception: 'Annuaire', Tables: 'Contacts' }],
  ]);
  const settled = [{ id: 1, Reception: 'Annuaire', Tables: 'Contacts', Journal: 'Journal_A' }, { id: 4, Reception: 'Budget', Tables: 'Lignes', Journal: 'Journal_B' }];
  assert.deepEqual(rowActions('Synchro_Etat', settled, receptions), []);
});

test('formules réécrites seulement quand les journaux changent ; suivi déclenché par les deux comptes', () => {
  const columns = [
    { id: 11, colId: 'En_attente', formula: waitingFormula(['Journal_A']) },
    { id: 12, colId: 'Bruts', formula: rawFormula(['Journal_A']) },
    { id: 13, colId: 'Suivi', formula: TRACK_FORMULA },
    { id: 14, colId: 'Journal', formula: '' },
  ];
  assert.deepEqual(formulaActions('Synchro_Etat', columns, ['Journal_A']), []);
  assert.deepEqual(formulaActions('Synchro_Etat', columns, ['Journal_A', 'Journal_B']).map(a => [a[0], a[2]]), [['ModifyColumn', 'En_attente'], ['ModifyColumn', 'Bruts']]);
  const settle = settleActions(columns);
  assert.deepEqual(settle.find(a => a[2] === 13)[3], { untieColIdFromLabel: true, recalcWhen: 0, recalcDeps: ['L', 11, 12] });
  assert.deepEqual(settle.find(a => a[2] === 14)[3], { untieColIdFromLabel: true });
  assert.equal(ownsStatus(columns), true);
  assert.equal(ownsStatus([{ colId: 'A' }, { colId: 'B' }]), false, 'une table de ce nom faite à la main n\'est pas celle du widget');
});

const note = (name, tables) => ({ id: '0123456789abcdef', export: `${name}0123456789abcdef`.slice(0, 16), name, secret: '', from: { email: 's@fake.local', docId: 'zyxwvutsrqpo' }, tables, refused: [], missing: {} });

test('moteur : créée sur demande, une ligne par réception, suit une réception de plus, retirée sur demande', async () => {
  const doc = fakeDoc();
  startEngine({ port: fakePort(doc) });
  await createJournal('Journal_Annuaire', note('Annuaire', [{ table: 'Contacts', dest: 'Contacts', columns: [] }]));
  assert.equal(statusKind(await readSchema()), 'none');
  assert.equal(await syncStatusTable(await readSchema()), false, 'sans la table, rien n\'est écrit');
  assert.deepEqual(await createStatusTable(), { created: true });
  const id = statusTableId();
  let schema = await readSchema();
  assert.equal(statusKind(schema), 'own');
  assert.deepEqual(doc.rows(id).map(r => [r.Reception, r.Tables, r.Journal]), [['Annuaire', 'Contacts', 'Journal_Annuaire']]);
  assert.match(schema.columns(id).find(c => c.colId === 'En_attente').formula, /"Journal_Annuaire": lambda: Journal_Annuaire/);
  const track = schema.columns(id).find(c => c.colId === 'Suivi');
  assert.equal(track.recalcDeps.length, 3, 'le suivi se recalcule avec les deux comptes');
  assert.deepEqual(await createStatusTable(), { created: false }, 'un second clic ne crée rien');
  assert.equal(doc.rows(id).length, 1);

  await createJournal('Journal_Budget', note('Budget', [{ table: 'Lignes', dest: 'Lignes', columns: [] }, { table: 'Postes', dest: 'Postes', columns: [] }]));
  assert.equal(await syncStatusTable(await readSchema()), true);
  schema = await readSchema();
  assert.deepEqual(doc.rows(id).map(r => [r.Reception, r.Tables]), [['Annuaire', 'Contacts'], ['Budget', 'Lignes, Postes']]);
  assert.match(schema.columns(id).find(c => c.colId === 'Bruts').formula, /"Journal_Budget": lambda: Journal_Budget/);
  assert.equal(await syncStatusTable(await readSchema()), false, 'd\'accord : plus rien à écrire');

  doc.apply([['RemoveTable', 'Journal_Annuaire']]);
  assert.equal(await syncStatusTable(await readSchema()), true);
  assert.deepEqual(doc.rows(id).map(r => r.Reception), ['Budget'], 'la ligne d\'une réception arrêtée part');

  assert.equal(await removeStatusTable(), true);
  assert.equal(statusKind(await readSchema()), 'none');
  assert.equal(await removeStatusTable(), false);
});

test('moteur : une table de ce nom faite à la main n\'est ni reprise, ni remplie, ni effacée', async () => {
  const doc = fakeDoc();
  startEngine({ port: fakePort(doc) });
  await createJournal('Journal_Annuaire', note('Annuaire', [{ table: 'Contacts', dest: 'Contacts', columns: [] }]));
  doc.addTable(statusTableId(), [{ id: 'A', type: 'Text' }], [{ A: 'à moi' }]);
  assert.equal(statusKind(await readSchema()), 'foreign');
  await assert.rejects(createStatusTable(), /statusTableForeign/);
  assert.equal(await syncStatusTable(await readSchema()), false);
  assert.equal(await removeStatusTable(), false);
  assert.deepEqual(doc.rows(statusTableId()).map(r => r.A), ['à moi']);
});
