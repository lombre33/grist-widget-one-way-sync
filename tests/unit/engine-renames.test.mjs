// Colonne renommée ou supprimée dans la SOURCE, de bout en bout sur deux documents en mémoire : la page d'un propriétaire remet
// l'export d'accord (la colonne part sous son nouveau nom et dit l'ancien, une colonne supprimée quitte l'export), la CIBLE range
// la colonne renommée dans la même colonne d'ici, sans en créer, et dit une table que la SOURCE a mise en attente.
// Ce Grist en mémoire ne calcule aucune formule : le gel d'une table (formules de Synchro) est essayé dans un vrai Grist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPORT_COL, KIND, LOT_COL, MISSING_COL, RESEND_COL, SCHEMA_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { exportTables } from '../../js/engine/logic/exports.js';
import { eventsOf, setExport } from '../../js/engine/logic/notes.js';
import { signText } from '../../js/engine/logic/trust.js';
import { readSchema } from '../../js/engine/port.js';
import { saveChosenExport } from '../../js/engine/source/export.js';
import { baselineColumnRefs, repairFrozen, repairRenames } from '../../js/engine/source/renames.js';
import { readSourceNote, refreshMajLe, refreshOptions, syncRows, updateSourceNote } from '../../js/engine/source/synchro.js';
import { consolidateAll } from '../../js/engine/target/loop.js';
import { fakePair } from './engine-fake.mjs';
import { columnOf, engineAs, journalNote, lotColumns, resultOf, wireFiches } from './engine-wire.mjs';

// Une SOURCE dont la table Fiches (Nom, Ville, Note) envoie Nom et Ville, avec ou sans filtre.
async function sourceOnly(tag, filter = null) {
  const { world, source } = fakePair(tag, { contacts: false });
  source.addTable('Fiches', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }, { id: 'Note', type: 'Text' }], [{ Nom: 'Alice', Ville: 'Lyon' }]);
  engineAs(world)(source);
  const saved = await saveChosenExport({ name: 'Fiches', selection: [{ table: 'Fiches', columns: ['Nom', 'Ville'], filter }] });
  const row = async type => (await syncRows()).find(r => r[EXPORT_COL] === saved.id && r[TYPE_COL] === type && r[TABLE_COL] === 'Fiches');
  const entry = async () => readSourceNote(await readSchema()).exports.find(e => e.id === saved.id);
  const events = async () => eventsOf(readSourceNote(await readSchema()), saved.id).filter(e => e.kind.startsWith('col')).map(e => [e.kind, e.who]);
  const watched = () => columnOf(source, 'Fiches', 'MajLe').recalcDeps.slice(1).map(ref => source.tables.get('Fiches').columns.find(c => c.id === ref).colId);
  return { source, saved, row, entry, events, watched };
}

test('SOURCE : une colonne envoyée renommée est suivie sans geste, sans rien renvoyer', async (t) => {
  const s = await sourceOnly('rn');
  await t.test('l\'export note le numéro de ses colonnes', async () => {
    const refs = (await s.entry()).refs.Fiches;
    assert.deepEqual(Object.keys(refs), ['Nom', 'Ville', 'Note']);
    assert.deepEqual(s.watched(), ['Nom', 'Ville']);
    assert.equal(await repairRenames([{ id: s.saved.id }]), false, 'rien à suivre');
  });
  await t.test('renommée : elle part sous son nouveau nom et dit l\'ancien', async () => {
    s.source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune']]);
    assert.equal(await repairRenames([{ id: s.saved.id }]), true);
    const lot = await s.row(KIND.lot);
    assert.deepEqual(lotColumns(lot).map(c => [c.id, c.was]), [['Nom', undefined], ['Commune', ['Ville']]]);
    assert.ok(!lot[RESEND_COL], 'aucun renvoi : la CIBLE garde ses valeurs');
    const entry = await s.entry();
    assert.deepEqual([Object.keys(entry.refs.Fiches), entry.known.Fiches], [['Nom', 'Commune', 'Note'], ['Nom', 'Commune', 'Note']]);
    assert.deepEqual(await s.events(), [['colRename', 'Fiches.Ville.Commune']]);
    await refreshMajLe();
    assert.deepEqual(s.watched(), ['Nom', 'Commune'], 'MajLe suit toujours la colonne');
  });
  await t.test('déjà suivie : un second passage n\'écrit rien', async () => {
    assert.equal(await repairRenames([{ id: s.saved.id }]), false);
    assert.equal(await repairFrozen([s.saved.id]), false);
    assert.deepEqual(await s.events(), [['colRename', 'Fiches.Ville.Commune']]);
  });
  await t.test('renommée encore : les deux anciens noms sont dits, le plus récent d\'abord', async () => {
    s.source.apply([['RenameColumn', 'Fiches', 'Commune', 'Cite']]);
    assert.equal(await repairFrozen([s.saved.id]), true, 'aussi depuis la boucle du rattrapage (un autre onglet que « Envoyer »)');
    assert.deepEqual(lotColumns(await s.row(KIND.lot)).map(c => [c.id, c.was]), [['Nom', undefined], ['Cite', ['Commune', 'Ville']]]);
  });
  await t.test('une colonne non envoyée renommée reste connue : elle n\'est pas dite « nouvelle »', async () => {
    s.source.apply([['RenameColumn', 'Fiches', 'Note', 'Remarque']]);
    assert.equal(await repairRenames([{ id: s.saved.id }]), false, 'rien à enregistrer pour l\'export');
    assert.equal((await s.entry()).refs.Fiches.Note, columnOf(s.source, 'Fiches', 'Remarque').id);
  });
});

test('SOURCE : une colonne envoyée supprimée quitte l\'export, celle qui reprend son numéro ne part pas à sa place', async () => {
  const s = await sourceOnly('rd');
  s.source.apply([['AddColumn', 'Fiches', 'Tel', { type: 'Text' }]]);
  await saveChosenExport({ exp: { id: s.saved.id, tables: (await s.entry()).tables || [] }, name: 'Fiches', selection: [{ table: 'Fiches', columns: ['Nom', 'Ville', 'Tel'], filter: null }] });
  await refreshMajLe();
  assert.deepEqual(s.watched(), ['Nom', 'Ville', 'Tel']);
  const was = columnOf(s.source, 'Fiches', 'Tel').id;
  s.source.apply([['RemoveColumn', 'Fiches', 'Tel'], ['AddColumn', 'Fiches', 'Fax', { type: 'Text' }]]);
  assert.equal(columnOf(s.source, 'Fiches', 'Fax').id, was);
  assert.equal(await repairRenames([{ id: s.saved.id }]), true);
  assert.deepEqual(lotColumns(await s.row(KIND.lot)).map(c => c.id), ['Nom', 'Ville']);
  assert.deepEqual(await s.events(), [['colGone', 'Fiches.Tel']]);
  const entry = await s.entry();
  assert.deepEqual([entry.known.Fiches.includes('Fax'), Object.keys(entry.refs.Fiches).includes('Fax')], [false, false], '« Fax » est une colonne nouvelle : la personne décide');
});

test('SOURCE : la colonne du filtre renommée est suivie ; supprimée, rien n\'est enregistré seul', async () => {
  const filter = { mode: 'all', conds: [{ id: 'Ville', op: 'in', values: ['Lyon'] }] };
  const s = await sourceOnly('rf', filter);
  assert.deepEqual(s.watched(), ['Nom', 'Ville']);
  s.source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune']]);
  assert.equal(await repairRenames([{ id: s.saved.id }]), true);
  const kept = JSON.parse((await s.row(KIND.filter))[LOT_COL] || (await s.row(KIND.filter))[SCHEMA_COL]);
  assert.deepEqual(kept.conds.map(c => [c.id, c.op]), [['Commune', 'in']]);
  // Le filtre lit une colonne que l'export n'envoie pas : supprimée, la table attend la personne.
  await saveChosenExport({ exp: { id: s.saved.id, tables: [] }, name: 'Fiches', selection: [{ table: 'Fiches', columns: ['Nom'], filter: { ...filter, conds: [{ id: 'Commune', op: 'in', values: ['Lyon'] }] } }] });
  await refreshMajLe();
  s.source.apply([['RemoveColumn', 'Fiches', 'Commune']]);
  assert.equal(await repairRenames([{ id: s.saved.id }]), false);
  assert.deepEqual(JSON.parse((await s.row(KIND.filter))[LOT_COL] || (await s.row(KIND.filter))[SCHEMA_COL]).conds[0].id, 'Commune', 'le filtre n\'est jamais desserré');
});

// L'onglet Envoyer lit l'état, puis attend son tour pendant que la boucle de rattrapage de la même page remet l'export d'accord :
// la suite de son passage partait des anciens noms. Elle retirait de la liste que suit MajLe la colonne renommée (le témoin : au
// renommage suivant, la colonne quittait l'export et son filtre attendait la personne) et pouvait récrire l'ancienne description.
test('SOURCE : un passage parti d\'un état lu avant la remise d\'accord ne défait ni le témoin ni l\'export', async () => {
  const { world, source } = fakePair('rs', { contacts: false });
  source.addTable('Fiches', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }, { id: 'Total', type: 'Numeric', isFormula: true, formula: 'len($Nom)' }], [{ Nom: 'Alice', Ville: 'Lyon' }]);
  engineAs(world)(source);
  const saved = await saveChosenExport({ name: 'Fiches', selection: [{ table: 'Fiches', columns: ['Nom', 'Ville', 'Total'], filter: null }], formulas: true });
  const lot = async () => (await syncRows()).find(r => r[EXPORT_COL] === saved.id && r[TYPE_COL] === KIND.lot);
  const watched = () => columnOf(source, 'Fiches', 'MajLe').recalcDeps.slice(1).map(ref => source.tables.get('Fiches').columns.find(c => c.id === ref).colId);
  source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune'], ['RenameColumn', 'Fiches', 'Total', 'Somme']]);
  const schema = await readSchema();
  const rows = await syncRows(schema);
  assert.equal(await repairFrozen([saved.id]), true, 'la boucle de rattrapage passe la première');
  assert.equal(await refreshMajLe(schema, rows), false, 'la liste que suit MajLe n\'est pas refaite d\'après les anciens noms');
  assert.equal(await refreshOptions(schema, rows), false, 'la description des colonnes non plus');
  assert.deepEqual(watched(), ['Nom', 'Commune', 'Somme']);
  assert.deepEqual(lotColumns(await lot()).map(c => [c.id, c.fx]), [['Nom', ''], ['Commune', ''], ['Somme', 'len($Nom)']]);
  // Le témoin est resté : le renommage suivant est suivi, la colonne ne quitte pas l'export.
  source.apply([['RenameColumn', 'Fiches', 'Commune', 'Cite']]);
  assert.equal(await repairFrozen([saved.id]), true);
  assert.deepEqual(lotColumns(await lot()).map(c => [c.id, c.was]), [['Nom', undefined], ['Cite', ['Commune', 'Ville']], ['Somme', ['Total']]]);
});

test('SOURCE : tant qu\'une table attend, la liste que suit MajLe peut grandir, rien n\'en sort', async () => {
  const s = await sourceOnly('rk');
  s.source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune']]);
  assert.equal(await refreshMajLe(), false, 'un passage qui précède la remise d\'accord garde le témoin');
  assert.deepEqual(s.watched(), ['Nom', 'Commune']);
  assert.equal(await repairRenames([{ id: s.saved.id }]), true);
  assert.deepEqual(lotColumns(await s.row(KIND.lot)).map(c => c.id), ['Nom', 'Commune']);
});

test('SOURCE : un export d\'avant le suivi reçoit ses numéros sans rien dire ; sans témoin, la colonne renommée quitte l\'export', async () => {
  const s = await sourceOnly('rb');
  await updateSourceNote(note => setExport(note, s.saved.id, { refs: undefined }));
  assert.equal((await s.entry()).refs, undefined);
  const tables = exportTables(await syncRows(), s.saved.id);
  assert.equal(await baselineColumnRefs([{ id: s.saved.id, tables }]), true);
  assert.deepEqual(Object.keys((await s.entry()).refs.Fiches), ['Nom', 'Ville', 'Note']);
  assert.equal(await baselineColumnRefs([{ id: s.saved.id, tables, refs: (await s.entry()).refs }]), false);
  // Une page d'avant a refait la liste des colonnes que suit MajLe sans la colonne renommée : plus de témoin.
  s.source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune']]);
  const majle = columnOf(s.source, 'Fiches', 'MajLe');
  s.source.apply([['UpdateRecord', '_grist_Tables_column', majle.id, { recalcDeps: ['L', columnOf(s.source, 'Fiches', 'Nom').id] }]]);
  assert.equal(await repairRenames([{ id: s.saved.id }]), true);
  assert.deepEqual(lotColumns(await s.row(KIND.lot)).map(c => c.id), ['Nom'], 'tenue pour supprimée : jamais une colonne que personne n\'a choisie ne part');
  assert.deepEqual(await s.events(), [['colGone', 'Fiches.Ville']]);
});

// Une SOURCE branchée à une CIBLE qui range Fiches dans Fiches_recu ; `renamed` : les colonnes que la SOURCE envoie après le renommage.
async function pair(tag, options = {}) {
  const p = await wireFiches(tag, { rows: [{ Nom: 'Alice', Ville: 'Lyon' }], dest: 'Fiches_recu', receive: { reserve: false, options } });
  const renamed = [p.base[0], { ...p.base[1], id: 'Commune', label: 'Commune', was: ['Ville'] }];
  const received = () => p.target.rows('Fiches_recu').map(r => [r.Nom, r.Ville]).sort();
  const columns = () => p.target.tables.get('Fiches_recu').columns.map(c => c.colId).filter(id => id !== 'id_sync');
  const pass = async () => { p.as(p.target); await consolidateAll({ reread: true }); };
  return { ...p, renamed, received, columns, pass };
}

test('CIBLE : la colonne renommée à la SOURCE arrive dans la même colonne d\'ici, sans colonne de plus', async (t) => {
  const p = await pair('rc');
  await t.test('avant le renommage', async () => {
    await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }], ['k2', 100, false, { Nom: 'Bob', Ville: 'Nice' }]]);
    await p.pass();
    assert.deepEqual(p.received(), [['Alice', 'Lyon'], ['Bob', 'Nice']]);
  });
  await t.test('après : les valeurs arrivent dans « Ville », qui garde son nom', async () => {
    await p.deliver(p.renamed, [['k2', 200, false, { Nom: 'Bob', Commune: 'Paris' }], ['k3', 200, false, { Nom: 'Chloé', Commune: 'Lille' }]]);
    await p.pass();
    assert.deepEqual(p.columns(), ['Nom', 'Ville']);
    assert.deepEqual(p.received(), [['Alice', 'Lyon'], ['Bob', 'Paris'], ['Chloé', 'Lille']]);
    const entry = (await journalNote()).tables[0];
    assert.deepEqual(entry.map, { Commune: 'Ville' });
    assert.deepEqual(entry.columns.map(c => c.id), ['Nom', 'Commune']);
    assert.deepEqual(entry.renamedCols.map(a => [a.from, a.to, a.col]), [['Ville', 'Commune', 'Ville']]);
    assert.deepEqual(resultOf(p.made).renamed.map(a => [a.from, a.to, a.col]), [['Ville', 'Commune', 'Ville']], 'dit dans l\'historique de la carte');
    assert.equal(resultOf(p.made).structure, null, 'ni colonne ajoutée ni colonne partie à signaler');
  });
  await t.test('le passage suivant ne redit rien et ne défait rien', async () => {
    await p.deliver(p.renamed, [['k1', 300, false, { Nom: 'Alice', Commune: 'Lyon 3' }]]);
    await p.pass();
    assert.deepEqual(p.received(), [['Alice', 'Lyon 3'], ['Bob', 'Paris'], ['Chloé', 'Lille']]);
    assert.equal((await journalNote()).tables[0].renamedCols.length, 1);
    assert.deepEqual(p.columns(), ['Nom', 'Ville']);
  });
});

test('CIBLE : une version d\'avant le renommage, arrivée avec lui, n\'est pas perdue', async () => {
  const p = await pair('ro');
  await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await p.deliver(p.renamed, [['k2', 200, false, { Nom: 'Bob', Commune: 'Nice' }]]);
  await p.pass();
  assert.deepEqual(p.received(), [['Alice', 'Lyon'], ['Bob', 'Nice']], 'la valeur envoyée sous l\'ancien nom est lue sous le nouveau');
  assert.deepEqual(p.columns(), ['Nom', 'Ville']);
});

test('CIBLE : une réception qui demande l\'accord ne retient pas une colonne renommée', async () => {
  const p = await pair('ra', { ask: true });
  await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await p.pass();
  await p.deliver(p.renamed, [['k1', 200, false, { Nom: 'Alice', Commune: 'Paris' }]]);
  await p.pass();
  assert.equal(resultOf(p.made).structure, null, 'ce n\'est ni une colonne ajoutée, ni une colonne partie');
  assert.deepEqual([p.received(), p.columns()], [[['Alice', 'Paris']], ['Nom', 'Ville']]);
});

test('CIBLE : sans ancien nom dit (SOURCE d\'avant), une colonne renommée reste une colonne de plus, comme avant', async () => {
  const p = await pair('rw');
  await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await p.pass();
  const { was, ...bare } = p.renamed[1];
  await p.deliver([p.base[0], bare], [['k1', 200, false, { Nom: 'Alice', Commune: 'Paris' }]]);
  await p.pass();
  assert.deepEqual(p.columns(), ['Nom', 'Ville', 'Commune']);
});

test('CIBLE : une table que la SOURCE a mise en attente est dite, puis l\'avis part quand elle repart', async () => {
  const p = await pair('rg');
  const row = { [EXPORT_COL]: p.saved.id, [TABLE_COL]: 'Fiches', [TYPE_COL]: KIND.lot, [SCHEMA_COL]: JSON.stringify(p.base) };
  await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await p.pass();
  p.world.deliver(p.accepted.url, [{ ...row, [LOT_COL]: await signText(p.accepted.keys.down, row, '{"lignes": [], "total": 0, "absentes": ["Ville"]}') }]);
  await p.pass();
  assert.deepEqual((await journalNote()).absent, { Fiches: ['Ville'] });
  assert.deepEqual(p.received(), [['Alice', 'Lyon']], 'rien n\'est effacé ni vidé pendant l\'attente');
  await p.pass();
  assert.deepEqual((await journalNote()).absent, { Fiches: ['Ville'] }, 'l\'avis reste tant qu\'aucun lot ne dit que la table est repartie');
  await p.deliver(p.renamed, [['k1', 200, false, { Nom: 'Alice', Commune: 'Paris' }]]);
  await p.pass();
  assert.equal((await journalNote()).absent, undefined);
  assert.deepEqual(p.received(), [['Alice', 'Paris']]);
});

test('SOURCE puis CIBLE : la description des colonnes que l\'export réparé envoie est suivie par la CIBLE', async () => {
  const p = await pair('rs');
  await p.deliver(p.base, [['k1', 100, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await p.pass();
  p.as(p.source);
  await refreshMajLe();
  p.source.apply([['RenameColumn', 'Fiches', 'Ville', 'Commune']]);
  assert.equal(await repairRenames([{ id: p.saved.id }]), true);
  const lot = (await syncRows()).find(r => r[EXPORT_COL] === p.saved.id && r[TYPE_COL] === KIND.lot && r[TABLE_COL] === 'Fiches');
  assert.ok(!(Number(lot[MISSING_COL]) < 0), 'la table n\'attend pas');
  await p.deliver(lotColumns(lot), [['k1', 200, false, { Nom: 'Alice', Commune: 'Paris' }]]);
  await p.pass();
  assert.deepEqual([p.received(), p.columns()], [[['Alice', 'Paris']], ['Nom', 'Ville']]);
});
