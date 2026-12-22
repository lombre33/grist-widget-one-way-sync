// Colonne renommée ou supprimée dans la SOURCE : la logique pure (logic/renames.js pour la SOURCE, logic/renamed.js et
// logic/journal.js pour la CIBLE, logic/resend.js pour les marques d'un lot en attente). Le parcours sur deux documents est
// dans engine-renames.test.mjs, le gel des formules dans un vrai Grist (tests/e2e).
import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaFrom } from '../../js/engine/logic/schema.js';
import { LOT_COL, MISSING_COL } from '../../js/engine/logic/common.js';
import { columnRefs, notedRefs, renamePlan, renamedKnown, repairable, repairedKnown, repairedSelection, returnRenames, stuckTables, withWas } from '../../js/engine/logic/renames.js';
import { WAS_MAX, columnAliases, followSourceRenames, sourceRenames, wasOf } from '../../js/engine/logic/renamed.js';
import { expandRows, nextAbsent, parseLot, planUnpack } from '../../js/engine/logic/journal.js';
import { frozenLot, resendMark } from '../../js/engine/logic/resend.js';
import { newColumns } from '../../js/engine/logic/new-columns.js';
import { fakeDoc } from './engine-fake.mjs';

// Un document d'une table T (Nom, Ville, Note, MajLe) et, pour les Références, d'une table Villes (Libelle). MajLe suit `watched`.
function sample(watched = ['Nom', 'Ville']) {
  const doc = fakeDoc();
  doc.addTable('Villes', [{ id: 'Libelle', type: 'Text' }], []);
  doc.addTable('T', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }, { id: 'Note', type: 'Text' }, { id: 'MajLe', type: 'DateTime:UTC' }], []);
  const ref = id => doc.tables.get('T').columns.find(c => c.colId === id).id;
  doc.apply([['UpdateRecord', '_grist_Tables_column', ref('MajLe'), { recalcDeps: ['L', ...watched.map(ref)] }]]);
  const schema = () => schemaFrom(doc.fetchRows('_grist_Tables'), doc.fetchRows('_grist_Tables_column'));
  return { doc, schema, ref };
}
const sent = (...ids) => [{ table: 'T', columns: ids.map(id => ({ id })), filter: null }];
const inFilter = id => ({ mode: 'all', conds: [{ id, op: 'in', values: ['Lyon'] }] });

test('colonne envoyée renommée : reconnue à son numéro, tant que MajLe la suit', () => {
  const { doc, schema } = sample();
  const tables = sent('Nom', 'Ville');
  const refs = notedRefs(schema(), tables, { T: ['Nom', 'Ville', 'Note'] });
  assert.deepEqual(renamePlan(schema(), tables, refs), [], 'rien à suivre tant que rien ne change');
  doc.apply([['RenameColumn', 'T', 'Ville', 'Commune']]);
  const plan = renamePlan(schema(), tables, refs);
  assert.deepEqual(plan, [{ table: 'T', renamed: { Ville: 'Commune' }, dropped: [], lost: [], shown: [] }]);
  assert.equal(repairable(tables, plan), true);
  assert.deepEqual(stuckTables(tables, plan), []);
  assert.deepEqual(repairedSelection(schema(), tables, plan), {
    selection: [{ table: 'T', columns: ['Nom', 'Commune'], filter: null }], renames: { T: { Ville: 'Commune' } }, links: new Set(),
  });
  assert.deepEqual(renamePlan(schema(), tables, {}), [{ table: 'T', renamed: {}, dropped: ['Ville'], lost: [], shown: [] }],
    'sans numéro noté (export d\'avant), la colonne est tenue pour supprimée');
});

test('colonne supprimée : son numéro repris par une colonne neuve ne fait pas un renommage', () => {
  const { doc, schema, ref } = sample();
  doc.apply([['AddColumn', 'T', 'Tel', { type: 'Text' }]]);
  doc.apply([['UpdateRecord', '_grist_Tables_column', ref('MajLe'), { recalcDeps: ['L', ref('Nom'), ref('Ville'), ref('Tel')] }]]);
  const tables = sent('Nom', 'Tel');
  const refs = columnRefs(schema(), tables);
  const was = ref('Tel');
  doc.apply([['RemoveColumn', 'T', 'Tel']]);
  doc.apply([['AddColumn', 'T', 'Fax', { type: 'Text' }]]);
  assert.equal(ref('Fax'), was, 'comme Grist : la colonne neuve reprend le numéro de la colonne supprimée');
  const plan = renamePlan(schema(), tables, refs);
  assert.deepEqual(plan, [{ table: 'T', renamed: {}, dropped: ['Tel'], lost: [], shown: [] }]);
  assert.deepEqual(repairedSelection(schema(), tables, plan).selection, [{ table: 'T', columns: ['Nom'], filter: null }], 'la colonne quitte l\'export, « Fax » ne part pas à sa place');
  assert.deepEqual(repairedKnown(schema(), tables, plan, { T: ['Nom', 'Ville', 'Note', 'Tel'] }, refs), { T: ['Nom', 'Ville', 'Note'] }, '« Fax » redevient une colonne nouvelle');
});

test('colonne du filtre : renommée, le filtre la suit ; supprimée, la table attend et le filtre n\'est jamais desserré', () => {
  const { doc, schema } = sample();
  const tables = [{ table: 'T', columns: [{ id: 'Nom' }], filter: inFilter('Ville') }];
  const refs = columnRefs(schema(), tables);
  doc.apply([['RenameColumn', 'T', 'Ville', 'Commune']]);
  const plan = renamePlan(schema(), tables, refs);
  assert.deepEqual(plan, [{ table: 'T', renamed: { Ville: 'Commune' }, dropped: [], lost: [], shown: [] }]);
  assert.deepEqual(repairedSelection(schema(), tables, plan).selection, [{ table: 'T', columns: ['Nom'], filter: inFilter('Commune') }]);
  assert.deepEqual(repairedSelection(schema(), [{ ...tables[0], filter: { id: 'Ville', value: 'Lyon' } }], plan).selection[0].filter, { id: 'Commune', value: 'Lyon' }, 'filtre d\'avant la 0.11');

  doc.apply([['RemoveColumn', 'T', 'Commune']]);
  const gone = renamePlan(schema(), tables, refs);
  assert.deepEqual(gone, [{ table: 'T', renamed: {}, dropped: [], lost: ['Ville'], shown: [] }]);
  assert.deepEqual(stuckTables(tables, gone), [{ table: 'T', lost: ['Ville'], dropped: [], empty: false }]);
  assert.equal(repairable(tables, gone), false, 'rien à enregistrer seul : la personne revoit le filtre');
  assert.deepEqual(repairedSelection(schema(), tables, gone).selection[0].filter, inFilter('Ville'), 'le filtre reste tel quel');
});

test('table dont toutes les colonnes envoyées ont disparu : l\'export attend la personne', () => {
  const { doc, schema } = sample();
  const tables = [...sent('Ville'), { table: 'Villes', columns: [{ id: 'Libelle' }], filter: null }];
  const refs = columnRefs(schema(), tables);
  doc.apply([['RemoveColumn', 'T', 'Ville']]);
  const plan = renamePlan(schema(), tables, refs);
  assert.deepEqual(stuckTables(tables, plan), [{ table: 'T', lost: [], dropped: ['Ville'], empty: true }]);
  assert.equal(repairable(tables, plan), false);
});

test('Référence dont la colonne affichée n\'existe plus : sa table est relue', () => {
  const { doc, schema } = sample();
  const tables = [{ table: 'T', columns: [{ id: 'Nom' }, { id: 'Ville', source: 'Ref:Villes', visible: 'Libelle', link: 'Villes' }], filter: null }];
  const refs = columnRefs(schema(), tables);
  assert.deepEqual(renamePlan(schema(), tables, refs), []);
  doc.apply([['RenameColumn', 'Villes', 'Libelle', 'Intitule']]);
  const plan = renamePlan(schema(), tables, refs);
  assert.deepEqual(plan, [{ table: 'T', renamed: {}, dropped: [], lost: [], shown: ['Ville'] }]);
  assert.equal(repairable(tables, plan), true);
  assert.deepEqual([...repairedSelection(schema(), tables, plan).links], ['T.Ville'], 'le lien gardé reste gardé');
});

test('noms d\'avant (`was`) : le plus récent d\'abord, cinq au plus, jamais un nom qu\'une autre colonne envoyée porte', () => {
  const column = id => ({ id, type: 'Text', label: id });
  const once = withWas([{ table: 'T', columns: [column('Nom'), column('Commune')] }], [{ table: 'T', columns: [column('Nom'), column('Ville')] }], { T: { Ville: 'Commune' } });
  assert.deepEqual(once[0].columns, [column('Nom'), { ...column('Commune'), was: ['Ville'] }]);
  const twice = withWas([{ table: 'T', columns: [column('Nom'), column('Cite')] }], once, { T: { Commune: 'Cite' } });
  assert.deepEqual(twice[0].columns[1].was, ['Commune', 'Ville']);
  assert.deepEqual(withWas([{ table: 'T', columns: [column('Nom'), column('Cite')] }], twice, {})[0].columns[1].was, ['Commune', 'Ville'], 'un enregistrement ordinaire les garde');
  const back = withWas([{ table: 'T', columns: [column('Nom'), column('Ville')] }], twice, { T: { Cite: 'Ville' } });
  assert.deepEqual(back[0].columns[1].was, ['Cite', 'Commune'], 'revenue à son premier nom : il n\'est plus un ancien nom');
  const taken = withWas([{ table: 'T', columns: [column('Ville'), column('Cite')] }], twice, {});
  assert.deepEqual(taken[0].columns[1].was, ['Commune'], 'une autre colonne envoyée porte « Ville »');
  const many = Array.from({ length: 8 }, (_, i) => `N${i}`);
  const long = withWas([{ table: 'T', columns: [column('Fin')] }], [{ table: 'T', columns: [{ ...column('N0'), was: many.slice(1) }] }], { T: { N0: 'Fin' } });
  assert.equal(long[0].columns[0].was.length, WAS_MAX);
  assert.deepEqual(long[0].columns[0].was.slice(0, 2), ['N0', 'N1']);
  assert.deepEqual(wasOf({ id: 'A', was: ['A', 'B', 'B', '__proto__', 7, 'C d'] }), ['B'], 'seuls des identifiants, jamais le sien');
  assert.deepEqual(wasOf({ id: 'A', was: 'B' }), []);
});

test('numéros notés et colonnes nouvelles : une colonne connue renommée n\'est pas nouvelle', () => {
  const { doc, schema, ref } = sample();
  const tables = sent('Nom');
  const known = { T: ['Nom', 'Note'] };
  const refs = notedRefs(schema(), tables, known);
  assert.deepEqual(refs, { T: { Nom: ref('Nom'), Note: ref('Note') } }, '« Ville », ni connue ni envoyée, n\'est pas notée');
  assert.deepEqual(notedRefs(schema(), tables, {}).T.Ville, ref('Ville'), 'sans liste des colonnes connues, toutes sont notées');
  assert.deepEqual(newColumns(schema(), tables, known, refs).map(n => [n.table, n.columns.map(c => c.id)]), [['T', ['Ville']]]);
  doc.apply([['RenameColumn', 'T', 'Note', 'Remarque']]);
  assert.deepEqual(renamedKnown(schema(), 'T', refs), ['Nom', 'Remarque']);
  assert.deepEqual(newColumns(schema(), tables, known, refs).map(n => n.columns.map(c => c.id)), [['Ville']], '« Remarque » était connue sous le nom « Note »');
  assert.deepEqual(newColumns(schema(), tables, known, {}).map(n => n.columns.map(c => c.id)), [['Ville', 'Remarque']], 'sans numéros (avant ce suivi), elle paraissait nouvelle');
  assert.deepEqual(repairedKnown(schema(), tables, [], known, refs), { T: ['Nom', 'Remarque'] });
});

test('CIBLE : l\'entrée d\'une table reçue suit la colonne renommée, la colonne d\'ici garde son nom', () => {
  const entry = {
    table: 'T', dest: 'T_recu', columns: [{ id: 'Nom', type: 'Text', label: 'Nom' }, { id: 'Ville', type: 'Text', label: 'Ville' }],
    map: { Nom: 'Nom_ici' }, own: ['Ville'], styled: ['Nom', 'Ville'], ack: ['gone:Ville', 'type:Ville:Int', 'gone:Autre'],
  };
  const now = [{ id: 'Nom', type: 'Text', label: 'Nom' }, { id: 'Commune', type: 'Text', label: 'Commune', was: ['Ville'] }];
  assert.deepEqual([...sourceRenames(entry, now)], [['Ville', 'Commune']]);
  const next = followSourceRenames(entry, now, 500);
  assert.deepEqual(next.map, { Nom: 'Nom_ici', Commune: 'Ville' }, 'la colonne renommée arrive dans la colonne « Ville » d\'ici');
  assert.deepEqual(next.columns, [{ id: 'Nom', type: 'Text', label: 'Nom' }, { id: 'Commune', type: 'Text', label: 'Commune' }]);
  assert.deepEqual([next.own, next.styled, next.ack], [['Commune'], ['Nom', 'Commune'], ['gone:Autre']]);
  assert.deepEqual(next.renamedCols, [{ from: 'Ville', to: 'Commune', col: 'Ville', at: 500 }]);
  assert.equal(followSourceRenames(next, now, 600), next, 'déjà suivie : rien ne change');
  const again = followSourceRenames(next, [now[0], { id: 'Cite', type: 'Text', label: 'Cité', was: ['Commune', 'Ville'] }], 700);
  assert.deepEqual([again.map, again.renamedCols.length], [{ Nom: 'Nom_ici', Cite: 'Ville' }, 2], 'un second renommage arrive toujours dans la même colonne');
  // Ce qui ne doit jamais passer pour un renommage.
  assert.equal(sourceRenames(entry, [now[0], { id: 'Ville', type: 'Text', label: 'Ville' }, { id: 'Commune', type: 'Text', label: 'Commune', was: ['Ville'] }]).size, 0, 'l\'ancienne colonne est toujours envoyée');
  assert.equal(sourceRenames(entry, [now[0], { id: 'Commune', type: 'Text', label: 'Commune', was: ['Inconnue'] }]).size, 0, 'ancien nom inconnu d\'ici : une colonne de plus');
  assert.equal(sourceRenames(entry, [now[0], { id: 'Commune', type: 'Text', label: 'Commune' }]).size, 0, 'sans `was` (SOURCE d\'avant) : une colonne de plus, comme avant');
  const two = sourceRenames(entry, [now[0], { id: 'A', type: 'Text', label: 'A', was: ['Ville'] }, { id: 'B', type: 'Text', label: 'B', was: ['Ville'] }]);
  assert.deepEqual([...two], [['Ville', 'A']], 'un ancien nom ne sert qu\'une fois');
});

test('CIBLE : les versions d\'avant le renommage se lisent sous le nouveau nom', () => {
  const now = [{ id: 'Nom', type: 'Text', label: 'Nom' }, { id: 'Commune', type: 'Text', label: 'Commune', was: ['Ville', 'Nom'] }];
  assert.deepEqual(columnAliases(now), { Ville: 'Commune' }, 'un ancien nom que porte une colonne envoyée n\'est pas repris');
  const before = '[{"id":"Nom","type":"Text","label":"Nom"},{"id":"Ville","type":"Text","label":"Ville"}]';
  const rows = [
    { id: 1, Synchro_Table: 'T', id_sync: 'a', MajLe: 10, Synchro_Colonnes: before, Synchro_Donnees: '{"Nom":"A","Ville":"Lyon","Synchro_Cle_Ville":"k9"}' },
    { id: 2, Synchro_Table: 'T', id_sync: 'b', MajLe: 20, Synchro_Colonnes: JSON.stringify(now), Synchro_Donnees: '{"Nom":"B","Commune":"Nice"}' },
    { id: 3, Synchro_Table: 'U', id_sync: 'c', MajLe: 20, Synchro_Donnees: '{"Ville":"Pau"}' },
  ];
  const [a, b, c] = expandRows(rows);
  assert.deepEqual([a.Commune, a.Synchro_Cle_Commune, a.Ville], ['Lyon', 'k9', 'Lyon']);
  assert.equal(b.Commune, 'Nice');
  assert.equal(c.Commune, undefined, 'une autre table n\'est pas relue autrement');
  assert.equal(expandRows(rows.slice(0, 1))[0].Commune, undefined, 'tant que la SOURCE n\'a rien dit, rien n\'est relu autrement');
  const both = expandRows([{ ...rows[0], Synchro_Donnees: '{"Ville":"Lyon","Commune":"Paris"}' }, rows[1]])[0];
  assert.equal(both.Commune, 'Paris', 'la valeur envoyée sous le nouveau nom fait foi');
});

test('table en attente à la SOURCE : le lot le dit, la CIBLE le garde jusqu\'au lot suivant', () => {
  assert.deepEqual(parseLot('{"lignes": [], "total": 0, "absentes": ["Ville", "Ville", "pas un nom", 4]}').absent, ['Ville']);
  assert.equal(parseLot('{"lignes": [], "total": 0}').absent, undefined);
  assert.deepEqual(nextAbsent({}, { T: ['Ville'] }, ['T']), { T: ['Ville'] });
  assert.deepEqual(nextAbsent({ T: ['Ville'] }, {}, ['T']), { T: ['Ville'] }, 'sans lot nouveau, l\'avis reste');
  assert.deepEqual(nextAbsent({ T: ['Ville'] }, { T: [] }, ['T']), {}, 'la table est repartie');
  assert.deepEqual(nextAbsent({ T: ['Ville'], U: ['X'] }, {}, ['T']), { T: ['Ville'] }, 'table partie de la réception');
  assert.deepEqual(nextAbsent('abîmée', { T: 'abîmée' }, ['T']), {});
  const lot = (id, text) => ({ id, Synchro_Export: 'e', Synchro_Table: 'T', Synchro_Type: 'lot', Synchro_Colonnes: '[{"id":"Nom","type":"Text","label":"Nom"}]', Synchro_Lot: text });
  const frozen = '{"lignes": [], "total": 0, "absentes": ["Ville"]}';
  const plain = '{"lignes": [], "total": 0}';
  const unpack = rows => planUnpack(rows, 'J', { exportId: 'e' });
  assert.deepEqual(unpack([lot(1, frozen)]).absent, { T: ['Ville'] });
  assert.deepEqual(unpack([lot(1, frozen), lot(2, plain)]).absent, { T: [] }, 'le lot le plus récent décide');
  assert.deepEqual(unpack([lot(1, plain), lot(2, frozen)]).absent, { T: ['Ville'] });
});

test('SOURCE : un lot en attente garde une marque négative, jamais un renvoi tant qu\'il attend', () => {
  const frozen = '{"lignes": [], "total": 0, "absentes": ["Ville"], "sigs": {"ab": "cd"}}';
  assert.equal(frozenLot(frozen), true);
  assert.equal(frozenLot('{"lignes": [], "total": 0, "sigs": {}}'), false);
  assert.equal(frozenLot('{"lignes": [["k", 1, false, {"Nom": "{\\"lignes\\": [], \\"total\\": 0, \\"absentes\\": ["}]], "total": 1}'), false, 'une valeur de table ne peut pas l\'imiter');
  assert.equal(frozenLot(null), false);
  assert.equal(resendMark({ [LOT_COL]: '{"lignes": [], "total": 0}', [MISSING_COL]: 0 }, 100), 100);
  assert.equal(resendMark({ [LOT_COL]: '{"lignes": [], "total": 0}', [MISSING_COL]: 40 }, 100), 40, 'la plus ancienne des deux');
  assert.equal(resendMark({ [LOT_COL]: frozen, [MISSING_COL]: 0 }, 100), -100);
  assert.equal(resendMark({ [LOT_COL]: frozen, [MISSING_COL]: -40 }, 100), -40, 'la marque d\'un lot en attente reste négative');
  assert.equal(resendMark({ [LOT_COL]: '{"lignes": [], "total": 0}', [MISSING_COL]: -40 }, 100), 40, 'reparti : la marque redevient un renvoi');
});

test('retour d\'un Échange : une colonne d\'ici renommée se reconnaît à son nom chez l\'autre, et dit son ancien nom', () => {
  const sent = (id, as) => ({ id, type: 'Text', label: id, as });
  const before = [{ table: 'Fiches', columns: [sent('Nom', 'Nom'), sent('Ville', 'Commune')] }];
  const now = [{ table: 'Fiches', columns: [sent('Nom', 'Nom'), sent('Localite', 'Commune')] }];
  assert.deepEqual(returnRenames(now, before), { Fiches: { Ville: 'Localite' } });
  assert.deepEqual(withWas(now, before, returnRenames(now, before))[0].columns[1], { ...sent('Localite', 'Commune'), was: ['Ville'] });
  assert.deepEqual(returnRenames(before, before), {}, 'rien n\'a changé de nom');
  assert.deepEqual(returnRenames(now, []), {}, 'premier enregistrement');
  // L'ancien nom est encore celui d'une colonne envoyée (deux colonnes échangées) : rien n'est dit, les versions d'avant gardent leur sens.
  const swapped = [{ table: 'Fiches', columns: [sent('Ville', 'Nom'), sent('Nom', 'Commune')] }];
  assert.deepEqual(returnRenames(swapped, before), {});
  assert.deepEqual(returnRenames([{ table: 'Autre', columns: [sent('Lieu', 'Commune')] }], before), {}, 'une autre table');
});
