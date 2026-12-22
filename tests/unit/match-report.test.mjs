// Ce que la colonne de rattachement laisse en double, et la fusion sur clic (voir logic/match-report.js). Les deux causes d'Antoine
// (14 décembre) : une valeur qui se répète dans la SOURCE, et une ligne arrivée avec une autre valeur (colonne de formule recalculée
// ensuite) que plus rien ne rattache à la ligne d'ici qui a maintenant la même.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planConsolidation } from '../../js/engine/logic/consolidation.js';
import { duplicatePairs, matchReport, mergeActions } from '../../js/engine/logic/match-report.js';
import { j } from './fixtures.mjs';

const copyCols = [['Nom', 'Nom'], ['Tel', 'Tel']];
const v = (id, key, majle, extra = {}) => j(id, key, majle, { Tel: `t${id}`, ...extra });
const here = (id, nom, key = '', extra = {}) => ({ id, manualSort: id, id_sync: key, Nom: nom, ...extra });
const report = (journalRows, destRows) => matchReport({ journalRows, destRows, copyCols, matchCol: 'Nom' });

test('matchReport : rien à dire sans colonne de rattachement, ni quand tout est rattaché', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'BMC' }), v(2, 'b', 10, { Nom: 'Alpha' })];
  const destRows = [here(1, 'BMC', 'a'), here(2, 'Alpha', 'b'), here(3, 'Autre')];
  assert.equal(matchReport({ journalRows, destRows, copyCols, matchCol: '' }), null);
  assert.equal(matchReport({ journalRows, destRows, copyCols, matchCol: 'Ville' }), null, 'colonne qui ne reçoit rien');
  assert.equal(report(journalRows, destRows), null);
});

test('matchReport : des valeurs qui se répètent dans la SOURCE', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'BMC' }), v(2, 'b', 10, { Nom: 'bmc ' }), v(3, 'c', 10, { Nom: 'BMC' }), v(4, 'd', 10, { Nom: 'Alpha' }),
    v(5, 'e', 10, { Nom: 'Zed' }), v(6, 'f', 10, { Nom: 'Zed' }), v(7, 'g', 10, { Nom: null }), v(8, 'h', 10, { Nom: null })];
  const { repeated, duplicates, col } = report(journalRows, []);
  assert.equal(col, 'Nom');
  assert.deepEqual(repeated, { count: 2, rows: 5, samples: [{ value: 'BMC', n: 3 }, { value: 'Zed', n: 2 }] }, 'les cellules vides ne comptent pas comme une valeur');
  assert.equal(duplicates.count, 0);
});

test('matchReport : une ligne supprimée à la SOURCE ne compte plus', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'BMC' }), v(2, 'b', 10, { Nom: 'BMC', Supprime: true }), v(3, 'c', 10, { Nom: 'BMC', Sync_Etat: 'suppression' })];
  assert.equal(report(journalRows, []), null);
});

test('le cas d\'Antoine : la valeur de la colonne de formule arrive après la ligne, la ligne d\'ici n\'est plus rattachée', () => {
  const base = { copyCols, destTable: 'Dest', journalTable: 'J', matchCol: 'Nom' };
  const first = v(1, 'k1', 10, { Nom: null }); // la formule de la SOURCE ne trouve rien encore
  const mine = here(100, 'ALPhANOV', '', { Tel: 'à moi' });
  const added = planConsolidation({ ...base, journalRows: [first], destRows: [mine] });
  assert.deepEqual(added.stats, { added: 1, updated: 0, removed: 0 }, 'sans valeur, la ligne est ajoutée : rien à rattacher');
  // Passage suivant : la formule vaut maintenant « ALPhANOV », comme la ligne d'ici.
  const twin = here(101, null, 'k1', { Tel: 't1' });
  const second = [{ ...first, Sync_Applique: true }, v(2, 'k1', 20, { Nom: 'ALPhANOV' })];
  const later = planConsolidation({ ...base, journalRows: second, destRows: [mine, twin] });
  assert.deepEqual(later.stats, { added: 0, updated: 1, removed: 0 }, 'la ligne reçue est mise à jour, celle d\'ici reste à part : un doublon qui se lit pareil');
  const after = [mine, { ...twin, Nom: 'ALPhANOV', Tel: 't2' }];
  assert.deepEqual(report(second, after).duplicates, { count: 1, samples: [{ value: 'ALPhANOV', here: 1, received: 2 }] });
  // La fusion : la ligne d'ici reprend la clé et les valeurs, la ligne reçue est supprimée d'abord.
  const merge = mergeActions({ journalRows: second, destRows: after, copyCols, matchCol: 'Nom', destTable: 'Dest' });
  assert.equal(merge.count, 1);
  assert.deepEqual(merge.actions, [
    ['BulkRemoveRecord', 'Dest', [101]],
    ['BulkUpdateRecord', 'Dest', [100], { id_sync: ['k1'], Nom: ['ALPhANOV'], Tel: ['t2'] }],
  ]);
});

test('duplicatePairs : un couple par ligne, dans l\'ordre de la table ; une ligne sans valeur ou sans jumelle n\'en forme pas', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'BMC' }), v(2, 'b', 10, { Nom: 'BMC' }), v(3, 'c', 10, { Nom: 'Zed' })];
  const destRows = [here(1, 'bmc'), here(2, 'BMC '), here(3, 'BMC'), here(4, 'Seule'), here(5, null), here(6, 'BMC', 'a'), here(7, 'BMC', 'b'), here(8, 'Zed', 'c')];
  const pairs = duplicatePairs({ journalRows, destRows, matchCol: 'Nom' });
  assert.deepEqual(pairs.map(([row, twin]) => [row.id, twin.id]), [[1, 6], [2, 7]], 'deux jumelles reçues, donc deux couples ; la troisième ligne d\'ici reste');
});

test('duplicatePairs : une ligne d\'ici qui a sa propre clé, ou une clé qui n\'est plus à la SOURCE, n\'est pas une jumelle', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'BMC' }), v(2, 'gone', 10, { Nom: 'BMC', Supprime: true })];
  const destRows = [here(1, 'BMC', 'other-document-key'), here(2, 'BMC', 'gone'), here(3, 'BMC')];
  assert.deepEqual(duplicatePairs({ journalRows, destRows, matchCol: 'Nom' }), []);
});

test('mergeActions : plusieurs couples en un seul lot, valeurs de la dernière version de chaque clé', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'x' }), v(2, 'a', 20, { Nom: 'BMC', Tel: 'neuf-a' }), v(3, 'b', 10, { Nom: 'Zed', Tel: 'neuf-b' })];
  const destRows = [here(1, 'bmc'), here(2, 'ZED'), here(3, 'BMC', 'a', { Tel: 'ancien' }), here(4, 'Zed', 'b')];
  const { count, actions } = mergeActions({ journalRows, destRows, copyCols, matchCol: 'Nom', destTable: 'Dest' });
  assert.equal(count, 2);
  assert.deepEqual(actions, [
    ['BulkRemoveRecord', 'Dest', [3, 4]],
    ['BulkUpdateRecord', 'Dest', [1, 2], { id_sync: ['a', 'b'], Nom: ['BMC', 'Zed'], Tel: ['neuf-a', 'neuf-b'] }],
  ]);
  assert.deepEqual(mergeActions({ journalRows: [], destRows, copyCols, matchCol: 'Nom', destTable: 'Dest' }), { count: 0, actions: [] });
});

// Rattachement par plusieurs colonnes (voir logic/match-key.js) : la valeur montrée réunit les colonnes, et rien n'est dit
// d'une ligne qui ne partage qu'une partie de la clé.
test('plusieurs colonnes : une ligne d\'ici n\'est rattachée que si toutes se lisent pareil', () => {
  const cols = [['Nom', 'Nom'], ['Prenom', 'Prenom'], ['Tel', 'Tel']];
  const journalRows = [v(1, 'a', 10, { Nom: 'Durand', Prenom: 'Anne' }), v(2, 'b', 10, { Nom: 'Durand', Prenom: 'Paul' }), v(3, 'c', 10, { Nom: 'Martin', Prenom: '' })];
  const destRows = [here(1, 'durand', '', { Prenom: 'ANNE', Note: 'à moi' }), here(2, 'Durand', '', { Prenom: 'Luc' }), here(3, 'Martin', '', { Prenom: '' })];
  const plan = planConsolidation({ journalRows, destRows, copyCols: cols, destTable: 'Dest', journalTable: 'J', matchCol: ['Nom', 'Prenom'] });
  assert.deepEqual(plan.attached.map(([row, version]) => [row.id, version.row.id_sync]), [[1, 'a']], 'Anne seule : ni Luc (autre prénom), ni Martin (prénom vide)');
  assert.equal(plan.stats.added, 2, 'Paul et Martin arrivent en plus');
  // Par le nom seul, comme avant : Durand reprend la première ligne Durand, Martin la sienne.
  const byName = planConsolidation({ journalRows, destRows, copyCols: cols, destTable: 'Dest', journalTable: 'J', matchCol: 'Nom' });
  assert.deepEqual(byName.attached.map(([row]) => row.id).sort(), [1, 2, 3]);
});

test('plusieurs colonnes : une colonne de rattachement qui ne reçoit rien, et rien n\'est rattaché', () => {
  const journalRows = [v(1, 'a', 10, { Nom: 'Durand' })];
  const destRows = [here(1, 'Durand', '', { Prenom: 'Anne' })];
  const plan = planConsolidation({ journalRows, destRows, copyCols, destTable: 'Dest', journalTable: 'J', matchCol: ['Nom', 'Prenom'] });
  assert.equal(plan.attached.length, 0, 'jamais sur une partie de la clé');
  assert.equal(plan.stats.added, 1);
  assert.equal(matchReport({ journalRows, destRows, copyCols, matchCol: ['Nom', 'Prenom'] }), null);
});

test('plusieurs colonnes : ce qui se répète et ce qui est en double se disent avec toutes les valeurs', () => {
  const cols = [['Nom', 'Nom'], ['Prenom', 'Prenom']];
  const journalRows = [v(1, 'a', 10, { Nom: 'Durand', Prenom: 'Anne' }), v(2, 'b', 10, { Nom: 'Durand', Prenom: 'Anne' }), v(3, 'c', 10, { Nom: 'Durand', Prenom: 'Paul' })];
  const destRows = [here(1, 'Durand', 'a', { Prenom: 'Anne' }), here(2, 'Durand', 'b', { Prenom: 'Anne' }), here(3, 'Durand', 'c', { Prenom: 'Paul' }),
    here(4, 'DURAND', '', { Prenom: 'paul' }), here(5, 'Durand', '', { Prenom: 'Zoé' })];
  const got = matchReport({ journalRows, destRows, copyCols: cols, matchCol: ['Nom', 'Prenom'] });
  assert.equal(got.col, 'Nom + Prenom');
  assert.deepEqual(got.repeated, { count: 1, rows: 2, samples: [{ value: 'Durand · Anne', n: 2 }] }, '« Durand » seul ne se répète pas : Paul a sa ligne');
  assert.deepEqual(got.duplicates, { count: 1, samples: [{ value: 'DURAND · paul', here: 4, received: 3 }] });
  const { count, actions } = mergeActions({ journalRows, destRows, copyCols: cols, matchCol: ['Nom', 'Prenom'], destTable: 'Dest' });
  assert.equal(count, 1);
  assert.deepEqual(actions, [['BulkRemoveRecord', 'Dest', [3]], ['BulkUpdateRecord', 'Dest', [4], { id_sync: ['c'], Nom: ['Durand'], Prenom: ['Paul'] }]]);
});
