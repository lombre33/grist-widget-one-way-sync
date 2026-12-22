// Journal (CIBLE) : dépliage des lignes reçues, lots et listes, purge, historique, lien public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOCK_KEPT_S, CLOCK_MAX_S, CLOCK_SAID_S, HELD_MAX, clockNotice, compareVersion, destProblem, expandRows, isRaw, latestByKey, nextGaps, parseList, parseLot, planPull, planPurge, planUnpack, recentChanges, rowsByTable, sentColumns, touchedTables } from '../../js/engine/logic/journal.js';
import { KIND } from '../../js/engine/logic/common.js';
import { j, list, done, gone, part, EXPORT } from './fixtures.mjs';

test('la version la plus récente gagne, MajLe puis numéro de ligne', () => {
  assert.ok(compareVersion({ order: 2, id: 1 }, { order: 1, id: 9 }) > 0);
  assert.ok(compareVersion({ order: 1, id: 2 }, { order: 1, id: 1 }) > 0);
  assert.ok(compareVersion({ order: null, id: 9 }, { order: 1, id: 1 }) < 0);
  const latest = latestByKey([j(1, 'a', 10), j(2, 'a', 30), j(3, 'a', 20), j(4, '', 99)]);
  assert.equal(latest.size, 1);
  assert.equal(latest.get('a').id, 2); // la version de 20 arrivée en retard est ignorée
});

test('purge : par table, la dernière version de chaque clé, la dernière liste, et la ligne la plus récente', () => {
  const C = { Synchro_Table: 'Contacts' };
  const V = { Synchro_Table: 'Villes' };
  const rows = [j(1, 'a', 10, C), j(2, 'a', 20, C), list(3, ['a'], C), j(4, '', 5), list(5, ['a', 'b'], C), j(6, 'a', 15, C),
    j(7, 'a', 1, V), j(8, 'a', 2, V), { id: 9, Synchro_Type: 'lot', Synchro_Table: 'Contacts' }, j(10, '', 0)];
  assert.deepEqual(planPurge(rows, 'J'), [['BulkRemoveRecord', 'J', [1, 3, 4, 6, 7]]], 'ligne brute pas encore dépliée gardée');
  assert.deepEqual(planPurge(rows, 'J', { keep: ['Villes'] }), [['BulkRemoveRecord', 'J', [1, 3, 4, 6]]], 'table proposée : tout est gardé');
  assert.deepEqual(planPurge(rows, 'J', { drop: ['Villes'] }), [['BulkRemoveRecord', 'J', [1, 3, 4, 6, 7, 8]]], 'table refusée : tout part');
  assert.deepEqual(planPurge([j(1, 'a', 1, C)], 'J'), []);
});

test('purge : clés parties pas encore traitées et morceaux du dernier renvoi gardés', () => {
  const C = { Synchro_Table: 'Contacts' };
  const rows = [j(1, 'a', 10, C), { ...part(2, 1, 5, ['a'], false), ...C }, { ...part(3, 1, 6, ['a'], false, 'm2'), ...C },
    gone(4, 7, ['z'], C), gone(5, 8, ['y'], { ...C, ...done }), j(6, 'b', 1, C)];
  assert.deepEqual(planPurge(rows, 'J'), [['BulkRemoveRecord', 'J', [2, 5]]]);
});

test('historique : versions recopiées arrivées après la visite, plus récentes d\'abord, plafonnées', () => {
  const rows = [j(1, 'a', 10, { Sync_Etat: 'ajout' }), j(2, 'a', 30, { Sync_Etat: 'modif', Sync_Recu: 31 }),
    j(3, 'b', 20, { Sync_Etat: 'suppression', Sync_Recu: 40 }), j(4, 'c', 15, { Sync_Etat: 'ajout' }), j(5, 'd', 50), list(6, ['a'])];
  const brief = c => ({ at: c.at, label: c.label, state: c.state });
  assert.deepEqual(recentChanges(rows, 'Nom', 12, 20).map(brief), [
    { at: 40, label: 'n3', state: 'suppression' }, { at: 31, label: 'n2', state: 'modif' }, { at: 15, label: 'n4', state: 'ajout' }]);
  assert.equal(recentChanges(rows, 'Nom', 0, 1).length, 1);
});

test('historique : numéro de ligne d\'ici, avant et après sur les colonnes recopiées', () => {
  const copyCols = [['Nom', 'Nom'], ['Ville', 'Commune']];
  const rows = [
    j(1, 'a', 10, { Ville: 'Lyon', Sync_Etat: 'ajout', Sync_Recu: 11 }),
    j(2, 'b', 20, { Ville: 'Nice', Sync_Etat: 'modif', Sync_Recu: 21, Sync_Avant: JSON.stringify({ v: { Ville: 'Paris' } }) }),
    j(3, 'c', 30, { Ville: 'Metz', Sync_Etat: 'suppression', Sync_Recu: 31, Sync_Avant: JSON.stringify({ n: 7 }) }),
    j(4, 'd', 40, { Sync_Etat: 'modif', Sync_Recu: 41 }),
    j(5, 'e', 50, { Sync_Etat: 'modif', Sync_Recu: 51, Sync_Avant: JSON.stringify({ v: { toString: 'x', constructor: 'y' }, n: -1 }) }),
    j(6, 'f', 60, { Sync_Etat: 'suppression', Sync_Recu: 61, Sync_Avant: '{"n":"3"}' }),
  ];
  const numbers = new Map([['a', 4], ['b', 2], ['c', 9], ['e', 5]]);
  const byKey = Object.fromEntries(recentChanges(rows, 'Nom', 0, 10, { copyCols, numbers }).map(c => [c.label, c]));
  assert.deepEqual(byKey.n1, { at: 11, key: 'a', label: 'n1', state: 'ajout', n: 4, detail: { cols: copyCols, before: null, after: ['n1', 'Lyon'] } });
  assert.deepEqual(byKey.n2, { at: 21, key: 'b', label: 'n2', state: 'modif', n: 2, detail: { cols: [['Ville', 'Commune']], before: ['Paris'], after: ['Nice'] } });
  assert.deepEqual(byKey.n3, { at: 31, key: 'c', label: 'n3', state: 'suppression', n: 7, detail: { cols: copyCols, before: ['n3', 'Metz'], after: null } },
    'une ligne supprimée garde le numéro qu\'elle avait');
  assert.equal(byKey.n4.detail, null, 'modification sans valeurs d\'avant notées (version plus ancienne) : pas de détail');
  assert.deepEqual([byKey.n5.n, byKey.n5.detail], [5, null], 'seules les colonnes recopiées sont lues');
  assert.equal(byKey.n6.n, null, 'numéro illisible ignoré');
});

test('lot : lignes reçues, lignes illisibles écartées', () => {
  const lot = parseLot(JSON.stringify({ lignes: [['k1', 10, false, { Nom: 'A' }], ['', 1, false, {}], ['k2', null, 1, { Nom: 'B' }], 'x'], total: 7 }));
  assert.deepEqual(lot, { lines: [{ key: 'k1', order: 10, deleted: false, data: { Nom: 'A' } }, { key: 'k2', order: null, deleted: true, data: { Nom: 'B' } }], total: 7, big: [] });
  assert.deepEqual(parseLot(JSON.stringify({ lignes: [], total: 1, tropGros: ['k3'] })).big, ['k3']);
  assert.equal(parseLot(''), null);
  assert.equal(parseLot('{"x": 1}'), null);
});

test('lot : le reste annoncé par un renvoi en tranches est lu, borné, et absent sans annonce', () => {
  const rest = value => parseLot(JSON.stringify({ lignes: [], total: 0, restant: value })).rest;
  assert.equal(rest(250), 250);
  assert.equal(rest(0), 0, 'zéro est une annonce : la dernière tranche');
  assert.equal(rest(1e12), 1e9, 'un nombre absurde est borné');
  for (const bad of [-1, 1.5, '12', null, true, {}]) assert.equal(rest(bad), undefined, `restant illisible ignoré : ${JSON.stringify(bad)}`);
  assert.ok(!('rest' in parseLot('{"lignes": [], "total": 3}')), 'lot ordinaire : pas d\'annonce');
});

test('CIBLE : un renvoi en tranches laisse le compte des lignes à venir, la dernière tranche l\'efface', () => {
  const schema = '[{"id":"Nom","type":"Text","label":"Nom"}]';
  const raw = (id, type, extra) => ({ id, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: type, Synchro_Colonnes: schema, Synchro_Renvoi: '', Sync_Recu: 100 + id, ...extra });
  const tranche = (id, restant, ids) => raw(id, 'lot', {
    Synchro_Renvoi: `m${id}:${restant}:${ids}`,
    Synchro_Lot: JSON.stringify({ lignes: [['a', 10, false, { Nom: 'A' }]], total: 1, renvoi: true, restant }),
  });
  assert.deepEqual(planUnpack([tranche(2, 800, '1,2')], 'J').missing, { Contacts: 800 }, 'une tranche : ce qui reste à venir');
  assert.deepEqual(planUnpack([tranche(2, 800, '1,2'), tranche(3, 600, '3,4')], 'J').missing, { Contacts: 600 }, 'la plus récente décide');
  assert.deepEqual(planUnpack([tranche(2, 200, '1,2'), tranche(3, 0, '3,4')], 'J').missing, { Contacts: 0 }, 'dernière tranche : plus rien à venir');
  assert.deepEqual(planUnpack([tranche(2, 800, '1,2')], 'J').resent, ['Contacts']);
  const old = raw(4, 'lot', { Synchro_Renvoi: 'm:1,2', Synchro_Lot: JSON.stringify({ lignes: [], total: 1 }) });
  assert.deepEqual(planUnpack([old], 'J').missing, { Contacts: 0 }, 'SOURCE d\'avant : un renvoi remet le compte à zéro');
  let gaps = nextGaps({}, planUnpack([tranche(2, 800, '1,2')], 'J'));
  assert.deepEqual(gaps, { missing: { Contacts: 800 }, big: {} });
  gaps = nextGaps(gaps, planUnpack([tranche(3, 400, '3,4')], 'J'));
  assert.deepEqual(gaps.missing, { Contacts: 400 }, 'le compte baisse d\'une tranche à l\'autre, il ne s\'additionne pas');
  gaps = nextGaps(gaps, planUnpack([tranche(4, 0, '5')], 'J'));
  assert.deepEqual(gaps.missing, {}, 'la dernière tranche efface l\'avis');
});

test('CIBLE : dépliage des listes et des lots dans l\'ordre d\'arrivée, lignes manquantes comptées', () => {
  const schema = '[{"id":"Nom","type":"Text","label":"Nom"}]';
  const raw = (id, type, extra) => ({ id, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: type, Synchro_Colonnes: schema, Synchro_Renvoi: '', Sync_Recu: 100 + id, ...extra });
  const rows = [
    { id: 1, id_sync: 'x', Synchro_Table: 'Contacts', Synchro_Type: '' }, // déjà dépliée
    raw(3, 'lot', { Synchro_Lot: JSON.stringify({ lignes: [['b', 20, false, { Nom: 'B' }]], total: 3 }) }),
    raw(2, 'lot', { Synchro_Lot: JSON.stringify({ lignes: [['a', 10, false, { Nom: 'A' }], ['c', 9, true, { Nom: 'C' }]], total: 2 }) }),
    raw(4, 'cles', { Synchro_Ids: 'ids:a b' }),
    raw(5, 'lot', { Synchro_Renvoi: 'm:1,2', Synchro_Table: 'Villes', Synchro_Lot: JSON.stringify({ lignes: [], total: 2 }) }),
    raw(6, 'lot', { Synchro_Table: 'mauvais nom', Synchro_Lot: '{"lignes": [], "total": 0}' }),
  ];
  const { actions, missing, resent, rejected } = planUnpack(rows, 'J');
  assert.equal(rejected, 1, 'table au nom invalide');
  assert.deepEqual(missing, { Contacts: 2, Villes: 0 }, 'un renvoi remet le compte à zéro');
  assert.deepEqual(resent, ['Villes']);
  assert.equal(actions.length, 2);
  const [, , ids, values] = actions[0];
  assert.equal(ids.length, 5);
  assert.deepEqual(values.id_sync, ['a', 'c', 'b', '', '']);
  assert.deepEqual(values.Synchro_Ids, ['', '', '', 'ids:a b', '']);
  assert.deepEqual(values.Supprime, [false, true, false, false, false]);
  assert.deepEqual(values.Synchro_Colonnes, [schema, '', schema, schema, schema], 'la première version de chaque lot porte les colonnes, un lot vide les siennes si elles sont nouvelles');
  assert.deepEqual(values.Synchro_Table, ['Contacts', 'Contacts', 'Contacts', 'Contacts', 'Villes']);
  assert.deepEqual(values.Sync_Recu, [102, 102, 103, 104, 105]);
  assert.deepEqual(values.Synchro_Donnees.slice(0, 3), ['{"Nom":"A"}', '{"Nom":"C"}', '{"Nom":"B"}']);
  assert.deepEqual(actions[1], ['BulkRemoveRecord', 'J', [2, 3, 4, 5, 6]]);
  assert.deepEqual(planUnpack(rows.slice(0, 1), 'J'), { added: [], removed: [], actions: [], missing: {}, big: {}, arrived: {}, resent: [], tally: {}, recent: {}, absent: {}, rejected: 0, left: 0 });
  const empty = raw(10, 'cles', { Synchro_Ids: '', Synchro_Colonnes: '' });
  assert.deepEqual(planUnpack([empty], 'J').actions, [['BulkRemoveRecord', 'J', [10]]], 'liste vide sans colonnes : rien à garder');
  const seaux = '{"t": 1, "seaux": {"3": ["a"]}}';
  assert.deepEqual(planUnpack([{ ...empty, Synchro_Ids: seaux }], 'J').actions[0][3].Synchro_Ids, [seaux]);
  const cut = raw(7, 'lot', { Synchro_Lot: JSON.stringify({ lignes: [], total: 4 }) });
  const again = raw(8, 'lot', { Synchro_Renvoi: 'm:1', Synchro_Lot: JSON.stringify({ lignes: [], total: 1 }) });
  assert.deepEqual(planUnpack([cut, again], 'J').missing, { Contacts: 0 }, 'coupé puis renvoyé');
  assert.deepEqual(planUnpack([again, { ...cut, id: 9 }], 'J').missing, { Contacts: 4 }, 'renvoyé puis coupé');
});

test('CIBLE : un lot vide garde une description des colonnes changée, pas la même', () => {
  const was = '[{"id":"Etat","type":"Choice","label":"Etat","opts":{"choices":["A"]}}]';
  const now = '[{"id":"Etat","type":"Choice","label":"Etat","opts":{"choices":["A","B"]}}]';
  const known = { id: 1, id_sync: 'k', Synchro_Table: 'Contacts', Synchro_Type: '', Synchro_Colonnes: was };
  const lot = (id, schema) => ({ id, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: 'lot', Synchro_Colonnes: schema, Synchro_Renvoi: '', Sync_Recu: 100, Synchro_Lot: '{"lignes": [], "total": 1}' });
  assert.deepEqual(planUnpack([known, lot(2, was)], 'J').added, [], 'description connue : rien à garder');
  const { added } = planUnpack([known, lot(2, now), lot(3, now)], 'J');
  assert.equal(added.length, 1, 'une seule fois pour deux lots pareils');
  assert.deepEqual([added[0].Synchro_Colonnes, added[0].id_sync || '', added[0].Synchro_Ids], [now, '', '']);
  assert.equal(sentColumns([known, ...added.map((r, i) => ({ id: 10 + i, ...r }))], [])[0].opts.choices.length, 2, 'la description reçue est la dernière');
});

test('CIBLE : lignes forgées par le lien du formulaire effacées et comptées, passage limité', () => {
  const ok = { id: 1, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: 'lot', Synchro_Colonnes: '[]', Synchro_Renvoi: '', Synchro_Lot: '{"lignes": [["k", 1, false, {}]], "total": 1}' };
  const forged = [
    { ...ok, id: 2, Synchro_Export: 'autre' },
    { ...ok, id: 3, Synchro_Type: 'complet' },
    { ...ok, id: 4, Synchro_Lot: 'pas du JSON' },
    { ...ok, id: 5, Synchro_Colonnes: '{"x": 1}' },
    { ...ok, id: 6, Synchro_Type: 'cles', Synchro_Lot: '', Synchro_Ids: '{"moins": ["k"]}' },
    { ...ok, id: 7, Synchro_Type: 'cles', Synchro_Lot: '', Synchro_Ids: 'x' },
  ];
  const plan = planUnpack([ok, ...forged], 'J', { exportId: 'e' });
  assert.equal(plan.rejected, 6);
  assert.deepEqual(plan.arrived, { Contacts: ['k'] }, 'seule la ligne de l\'export est dépliée');
  assert.deepEqual(plan.actions.at(-1), ['BulkRemoveRecord', 'J', [1, 2, 3, 4, 5, 6, 7]], 'toutes les lignes reçues sont effacées');
  assert.equal(planUnpack([ok, ...forged], 'J').rejected, 5, 'sans export attendu, seul l\'export n\'est pas vérifié');
  const limited = planUnpack([...forged, ok], 'J', { exportId: 'e', max: 2 });
  assert.deepEqual([limited.rejected, limited.left], [1, 5]);
  assert.deepEqual(limited.actions.at(-1), ['BulkRemoveRecord', 'J', [1, 2]], 'les plus anciennes d\'abord');
  // Morceaux de fichiers : ceux de l'export attendent leur réception (files.js), les autres sont rejetés.
  const parts = [{ id: 8, Synchro_Export: 'e', Synchro_Type: 'fichier' }, { id: 9, Synchro_Export: 'autre', Synchro_Type: 'fichier' }];
  const withParts = planUnpack([ok, ...parts], 'J', { exportId: 'e' });
  assert.equal(withParts.rejected, 1);
  assert.deepEqual(withParts.actions.at(-1), ['BulkRemoveRecord', 'J', [1, 9]]);
});

test('CIBLE : versions et listes datées du futur rejetées, lignes mal signées aussi', () => {
  const row = (id, extra) => ({ id, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: 'lot', Synchro_Colonnes: '[]', Synchro_Renvoi: '', ...extra });
  const now = 1000;
  const lot = row(1, { Synchro_Lot: JSON.stringify({ lignes: [['a', 900, false, {}], ['b', 1500, false, {}], ['c', 1700, false, {}]], total: 3 }) });
  const later = row(2, { Synchro_Type: 'cles', Synchro_Ids: JSON.stringify({ t: 99999, seaux: { 3: [] } }) });
  const soon = row(3, { Synchro_Type: 'cles', Synchro_Ids: JSON.stringify({ t: 1500, seaux: { 3: [] } }) });
  const plan = planUnpack([lot, later, soon], 'J', { exportId: 'e', now });
  assert.equal(plan.rejected, 2, 'une version et une liste à plus de dix minutes');
  assert.deepEqual(plan.actions[0][3].id_sync, ['a', 'b', ''], 'à dix minutes près, ça passe');
  assert.deepEqual(plan.arrived, { Contacts: ['a', 'b', 'c'] }, 'les clés annoncées par le lot restent comptées');
  assert.equal(planUnpack([lot], 'J', { exportId: 'e' }).rejected, 0, 'sans heure, rien n\'est rejeté');
  const signed = planUnpack([lot, soon], 'J', { exportId: 'e', now: 5000, bad: new Set([3]) });
  assert.deepEqual([signed.rejected, signed.actions.at(-1)], [1, ['BulkRemoveRecord', 'J', [1, 3]]], 'ligne mal signée rejetée et effacée');
  // Liste vide non signée : acceptée, mais la description des colonnes qu'elle porte n'est pas lue.
  const cols = '[{"id": "Nom", "type": "Text"}]';
  const empty = row(4, { Synchro_Type: 'cles', Synchro_Ids: '', Synchro_Colonnes: cols });
  assert.deepEqual(planUnpack([empty], 'J', { exportId: 'e' }).actions[0][3].Synchro_Colonnes, [cols]);
  const bare = planUnpack([empty], 'J', { exportId: 'e', bare: new Set([4]) });
  assert.deepEqual([bare.rejected, bare.actions], [0, [['BulkRemoveRecord', 'J', [4]]]]);
});

test('CIBLE : fin d\'envoi annoncée par la SOURCE, effacée si des données arrivent ensuite', () => {
  const lot = { id: 1, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: 'lot', Synchro_Colonnes: '[]', Synchro_Renvoi: '', Synchro_Lot: '{"lignes": [["k", 1, false, {}]], "total": 1}', Sync_Recu: 50 };
  const end = { id: 2, Synchro_Export: 'e', Synchro_Type: KIND.end, Sync_Recu: 60 };
  const plan = planUnpack([lot, end], 'J', { exportId: 'e' });
  assert.deepEqual([plan.ended, plan.rejected], [{ at: 60 }, 0], 'la fin, arrivée après la dernière donnée');
  assert.deepEqual(plan.arrived, { Contacts: ['k'] });
  assert.deepEqual(plan.actions.at(-1), ['BulkRemoveRecord', 'J', [1, 2]], 'la ligne de fin est effacée aussi');
  assert.equal(planUnpack([end, { ...lot, id: 3 }], 'J', { exportId: 'e' }).ended, null, 'des données après la fin : l\'envoi a repris');
  assert.equal(planUnpack([lot], 'J', { exportId: 'e' }).ended, null, 'des données seules : l\'envoi est actif');
  assert.deepEqual(planUnpack([{ ...end, Sync_Recu: null }], 'J', { exportId: 'e' }).ended, { at: null });
  const other = planUnpack([{ ...end, Synchro_Export: 'autre' }], 'J', { exportId: 'e' });
  assert.deepEqual([other.ended, other.rejected], [undefined, 1], 'la fin d\'un autre export est rejetée');
  assert.equal(planUnpack([end], 'J').rejected, 1, 'sans export attendu (lien public), pas de fin');
  assert.ok(!('ended' in planUnpack([], 'J', { exportId: 'e' })), 'rien reçu : rien sur la fin');
});

test('CIBLE : lignes manquantes et lignes trop grosses suivies d\'un dépliage à l\'autre', () => {
  const unpack = { missing: { A: 2 }, big: { A: ['k1'], B: ['k2'] }, arrived: { A: ['k9'] }, resent: [] };
  let gaps = nextGaps({}, unpack);
  assert.deepEqual(gaps, { missing: { A: 2 }, big: { A: ['k1'], B: ['k2'] } });
  gaps = nextGaps(gaps, { missing: {}, big: {}, arrived: { B: ['k2'] }, resent: [] });
  assert.deepEqual(gaps.big, { A: ['k1'] }, 'une ligne arrivée n\'est plus signalée');
  assert.deepEqual(nextGaps(gaps, { missing: { A: 0 }, big: {}, arrived: {}, resent: ['A'] }), { missing: {}, big: {} }, 'un renvoi remet à zéro');
});

test('CIBLE : lignes dépliées rangées par table d\'origine, lignes brutes à part', () => {
  const groups = rowsByTable([{ id: 1, Synchro_Table: 'A' }, { id: 2, Synchro_Table: 'B' }, { id: 3, Synchro_Table: 'A' },
    { id: 4, Synchro_Table: 'A', Synchro_Type: 'lot' }, { id: 5, Synchro_Table: '' }]);
  assert.deepEqual([...groups].map(([table, rows]) => [table, rows.map(r => r.id)]), [['A', [1, 3]], ['B', [2]]]);
});

test('CIBLE : bloc JSON déplié, colonnes envoyées lues dans la dernière liste', () => {
  const rows = expandRows([
    { id: 1, id_sync: 'a', Synchro_Donnees: '{"Nom": "Alice", "Tags": ["x", "y"], "id": 99}' },
    { id: 2, id_sync: 'b', Nom: 'ancien format' },
    { id: 3, id_sync: '', Synchro_Ids: 'ids:a', Synchro_Colonnes: '[{"id":"Nom","type":"Text","label":"Nom"}]' },
  ]);
  assert.equal(rows[0].Nom, 'Alice');
  assert.deepEqual(rows[0].Tags, ['L', 'x', 'y']);
  assert.equal(rows[0].id, 1, 'le numéro de ligne du Journal reste le sien');
  assert.equal(rows[1].Nom, 'ancien format');
  assert.deepEqual(sentColumns(rows).map(c => c.id), ['Nom']);
  assert.deepEqual(sentColumns(rows.slice(0, 2), [{ id: 'X', type: 'Text' }]).map(c => c.id), ['X']);
});

test('lien public : seules les versions nouvelles et une liste changée entrent au journal', () => {
  const schema = '[{"id":"Nom","type":"Text","label":"Nom"}]';
  const full = lignes => ({ id: 1, fields: { Synchro_Table: 'Contacts', Synchro_Type: 'complet', Synchro_Colonnes: schema, Synchro_Lot: JSON.stringify({ lignes, total: lignes.length }) } });
  const C = { Synchro_Table: 'Contacts' };
  const journalRows = [
    { id: 1, ...C, id_sync: 'a', MajLe: 10, Supprime: false, Synchro_Donnees: '{"Nom":"A"}' },
    { id: 2, ...C, id_sync: 'b', MajLe: 20, Supprime: false, Synchro_Donnees: '{"Nom":"B"}' },
    { id: 3, ...C, id_sync: '', Synchro_Ids: 'ids:b a', Synchro_Colonnes: schema },
  ];
  const both = [['a', 10, false, { Nom: 'A' }], ['b', 20, false, { Nom: 'B2' }]];
  assert.deepEqual(planPull({ records: [full(both)], journalRows, journalTable: 'J' }).actions, [
    ['BulkAddRecord', 'J', [null], { Synchro_Table: ['Contacts'], id_sync: ['b'], MajLe: [20], Supprime: [false], Synchro_Donnees: ['{"Nom":"B2"}'] }],
  ]);
  const removed = planPull({ records: [full(both.slice(0, 1))], journalRows, journalTable: 'J' });
  assert.deepEqual(removed.actions, [['AddRecord', 'J', null, { Synchro_Table: 'Contacts', Synchro_Ids: 'ids:a', Synchro_Colonnes: schema }]]);
  const other = { id: 2, fields: { ...full(both).fields, Synchro_Type: 'lot' } };
  assert.deepEqual(planPull({ records: [other], journalRows, journalTable: 'J' }), { actions: [], tooBig: [], absent: {} }, 'seules les lignes « complet » comptent');
  const big = { id: 3, fields: { ...full([]).fields, Synchro_Lot: JSON.stringify({ lignes: [], total: 90000, trop: true }) } };
  assert.deepEqual(planPull({ records: [big], journalRows, journalTable: 'J' }), { actions: [], tooBig: ['Contacts'], absent: {} }, 'instantané trop gros : rien n\'est effacé');
  // Table que la SOURCE a mise en attente (une colonne lue n'existe plus chez elle) : rien n'est lu ni effacé, la table est dite.
  const held = { id: 4, fields: { ...full([]).fields, Synchro_Lot: JSON.stringify({ lignes: [], total: 0, absentes: ['Nom'], trop: true }) } };
  assert.deepEqual(planPull({ records: [held], journalRows, journalTable: 'J' }), { actions: [], tooBig: [], absent: { Contacts: ['Nom'] } }, 'table en attente : rien n\'est effacé');
});

// Cas limites.

test('listes et lots reçus : formes inattendues', () => {
  assert.equal(parseList(''), null);
  assert.equal(parseList('{}'), null);
  assert.equal(parseList('[1,2]'), null);
  assert.equal(parseList('{"t":"hier","seaux":{"1":["a"]}}'), null, 'heure qui n\'est pas un nombre');
  assert.equal(parseList('{"t":1,"seaux":{"999":["a"],"x":["b"]}}'), null, 'seaux hors limites');
  assert.deepEqual([...parseList('{"t":1,"seaux":{"3":["a","",null,5]}}').buckets.keys.get(3)], ['a', '5']);
  assert.equal(parseList('{"liste":{"marque":"m","n":0,"t":1}}'), null, 'morceau numéro 0');
  assert.deepEqual(parseList('ids:a  b ').full, ['a', 'b']);
  assert.equal(parseLot('null'), null);
  assert.equal(parseLot('{"lignes":"x"}'), null);
  const lot = parseLot(JSON.stringify({
    lignes: [['k', 1, 'oui', { A: 1 }], ['', 2, false, {}], ['j', 3, false, null], 'x', [5, null, 0, {}], ['l', 4, false, []], ['m', 'hier', false, {}], [{}, 5, false, {}]],
    total: 'trois',
  }));
  assert.deepEqual(lot.lines.map(l => [l.key, l.deleted]), [['k', true], ['5', false]], 'clé vide ou pas un texte, bloc absent ou liste, heure qui n\'est pas un nombre : écartés');
  assert.equal(lot.total, 2, 'total illisible : les lignes lues');
});

test('dépliage : lignes brutes forgées sans effet, liste vide ignorée', () => {
  const lot = JSON.stringify({ lignes: [['k', 1, false, { Nom: 'A' }]], total: 1 });
  const raw = [
    { id: 1, Synchro_Export: EXPORT, Synchro_Table: 'Contacts', Synchro_Type: KIND.full, Synchro_Lot: lot },
    { id: 2, Synchro_Export: EXPORT, Synchro_Table: 'Contacts', Synchro_Type: KIND.keys, Synchro_Ids: '' },
    { id: 3, Synchro_Export: EXPORT, Synchro_Table: '', Synchro_Type: KIND.lot, Synchro_Lot: lot },
    { id: 4, Synchro_Export: EXPORT, Synchro_Table: 'Contacts', Synchro_Type: KIND.lot, Synchro_Lot: lot, Synchro_Colonnes: '{"pas":"une liste"}' },
    { id: 5, Synchro_Export: EXPORT, Synchro_Table: 'Contacts', Synchro_Type: KIND.swap },
  ];
  const plan = planUnpack(raw, 'J', { exportId: EXPORT });
  assert.equal(plan.rejected, 4, 'instantané hors lien public, table vide, colonnes illisibles, type inconnu');
  assert.deepEqual(plan.actions, [['BulkRemoveRecord', 'J', [1, 2, 3, 4, 5]]], 'tout est effacé, rien n\'est ajouté');
  assert.ok(isRaw({ Synchro_Type: 'x' }) && !isRaw({ Synchro_Type: '' }) && !isRaw({}));
});

test('bloc JSON déplié : seules les clés qui peuvent être des colonnes', () => {
  const [row] = expandRows([{ id: 1, Nom: 'garde', Synchro_Donnees: JSON.stringify({ Nom: 'écrasé ?', 'a b': 1, __proto__: { x: 1 }, Tags: ['a', 'b'] }) }]);
  assert.equal(row.Nom, 'garde', 'une colonne du journal l\'emporte sur le bloc');
  assert.deepEqual(row.Tags, ['L', 'a', 'b']);
  assert.ok(!('a b' in row));
  assert.equal({}.x, undefined, 'aucune pollution du prototype');
  assert.deepEqual(expandRows([{ id: 2, Synchro_Donnees: 'pas du JSON' }]), [{ id: 2, Synchro_Donnees: 'pas du JSON' }]);
});

test('versions : dates vides, textes et nombres', () => {
  assert.ok(compareVersion({ order: null, id: 9 }, { order: 1, id: 1 }) < 0, 'sans date : plus ancienne');
  assert.ok(compareVersion({ order: null, id: 2 }, { order: '', id: 1 }) > 0, 'deux sans date : la dernière arrivée');
  assert.ok(compareVersion({ order: '2026-10-15', id: 1 }, { order: '2026-10-14', id: 2 }) > 0);
});

test('purge : journal vide, tables refusées effacées', () => {
  assert.deepEqual(planPurge([], 'J'), []);
  const rows = [{ id: 1, Synchro_Table: 'Villes', id_sync: 'v', MajLe: 1 }, { id: 2, Synchro_Table: 'Contacts', id_sync: 'c', MajLe: 1 }, { id: 3, Synchro_Table: 'Villes', id_sync: 'v', MajLe: 2 }];
  assert.deepEqual(planPurge(rows, 'J', { drop: ['Villes'] }), [['BulkRemoveRecord', 'J', [1]]], 'la ligne la plus récente reste (numéro non réutilisé)');
});

test('coup d\'œil : seuls journaux, destinations et schéma suivis demandent un passage', () => {
  const watched = new Set(['Journal_Annuaire', 'Contacts']);
  assert.deepEqual(touchedTables(new Set(['Contacts', 'Autre', '_grist_Views_section']), watched), ['Contacts']);
  assert.deepEqual(touchedTables(new Set(['_grist_Tables_column']), watched), ['_grist_Tables_column'], 'colonne ajoutée ou effacée');
  assert.deepEqual(touchedTables(new Set(['Autre']), watched), [], 'une autre table : rien à relire');
  assert.equal(touchedTables(null, watched), null, 'on ne sait pas : tout relire');
});

test('historique : dates illisibles écartées', () => {
  const rows = [{ id: 1, id_sync: 'a', MajLe: 'hier', Sync_Etat: 'ajout' }, { id: 2, id_sync: 'b', MajLe: 5, Sync_Etat: 'modif', Sync_Recu: 9, Nom: null }];
  assert.deepEqual(recentChanges(rows, 'Nom', 0, 10), [{ at: 9, key: 'b', label: '', state: 'modif', n: null, detail: null }]);
});

test('noms reçus : aucune table ne peut viser une propriété des objets JavaScript', () => {
  const lot = JSON.stringify({ lignes: [['k', 1, false, { Nom: 'A' }]], total: 2 });
  const row = (id, table) => ({ id, Synchro_Export: EXPORT, Synchro_Table: table, Synchro_Type: KIND.lot, Synchro_Lot: lot });
  const plan = planUnpack([row(1, '__proto__'), row(2, 'constructor'), row(3, 'toString'), row(4, 'Contacts')], 'J', { exportId: EXPORT });
  assert.equal(plan.rejected, 3);
  assert.deepEqual([Object.keys(plan.arrived), plan.missing], [['Contacts'], { Contacts: 1 }]);
});

test('ce qui manque : tables refusées ignorées, note plafonnée', () => {
  const missing = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`T${i}`, 1]));
  const gaps = nextGaps({ refused: ['T249'] }, { missing, big: { T248: ['k'] }, arrived: {}, resent: [] });
  assert.equal(Object.keys(gaps.missing).length, 200, 'au plus 200 tables suivies');
  assert.ok(!('T249' in gaps.missing) && 'T248' in gaps.missing, 'table refusée écartée, les plus récentes gardées');
  assert.deepEqual(gaps.big, { T248: ['k'] });
  const many = Array.from({ length: 1500 }, (_, i) => `k${i}`);
  assert.equal(nextGaps({}, { missing: {}, big: { A: many }, arrived: {}, resent: [] }).big.A.length, 1000, 'au plus 1 000 clés trop grosses par table');
});

test('lots démesurés : trop de lignes refusées, clés trop grosses plafonnées', () => {
  const line = i => [`k${i}`, 1, false, {}];
  assert.equal(parseLot(JSON.stringify({ lignes: Array.from({ length: 100001 }, (_, i) => line(i)) })), null, 'plus de 100 000 lignes');
  assert.equal(parseLot(JSON.stringify({ lignes: [line(1)], tropGros: Array.from({ length: 1500 }, (_, i) => `k${i}`) })).big.length, 1000);
  assert.deepEqual(parseLot(JSON.stringify({ lignes: [], trop: true })), { lines: [], total: 0, big: [], tooBig: true });
});

test('historique : seuls les trois états connus sont montrés', () => {
  const rows = [{ id: 1, id_sync: 'a', MajLe: 5, Sync_Etat: '<img src=x>' }, { id: 2, id_sync: 'b', MajLe: 6, Sync_Etat: 'suppression' }, { id: 3, id_sync: 'c', MajLe: 7, Sync_Etat: '' }];
  assert.deepEqual(recentChanges(rows, null, 0, 10), [{ at: 6, key: 'b', label: '', state: 'suppression', n: null, detail: null }]);
});

test('historique : un changement refusé montre ce qui est gardé ici et ce qui était proposé', () => {
  const rows = [
    { id: 1, id_sync: 'a', MajLe: 30, Nom: 'A2', Sync_Etat: 'refus', Sync_Recu: 100, Sync_Avant: JSON.stringify({ v: { Nom: 'A' }, k: 'modif' }) },
    { id: 2, id_sync: 'x', MajLe: 30, Nom: 'X', Sync_Etat: 'refus', Sync_Recu: 90, Sync_Avant: JSON.stringify({ k: 'ajout' }) },
    { id: 3, id_sync: 'b', MajLe: 30, Nom: 'B', Sync_Etat: 'refus', Sync_Recu: 80, Sync_Avant: JSON.stringify({ k: 'suppression' }) },
  ];
  assert.deepEqual(recentChanges(rows, 'Nom', 0, Infinity, { copyCols: [['Nom', 'Nom']] }).map(c => [c.key, c.state, c.detail]), [
    ['a', 'refus', { cols: [['Nom', 'Nom']], before: ['A'], after: ['A2'] }],
    ['x', 'refus', { cols: [['Nom', 'Nom']], before: null, after: ['X'] }],
    ['b', 'refus', null],
  ]);
});

test('destinations choisies : une table d\'ici reçoit une seule table envoyée, la raison est dite', () => {
  const received = [{ dest: 'Annuaire', table: 'BDD', fromDocId: 'docA' }];
  assert.equal(destProblem([{ table: 'Villes', dest: 'Communes' }], received), null);
  assert.deepEqual(destProblem([{ table: 'INSTANCES', dest: 'Annuaire' }], received), { code: 'destTaken', vars: { dest: 'Annuaire', table: 'BDD' } });
  assert.deepEqual(destProblem([{ table: 'A', dest: 'T' }, { table: 'B', dest: 'T' }], []), { code: 'destTwice', vars: { dest: 'T' } });
  assert.deepEqual(destProblem([{ table: 'A', dest: 'Synchro' }], []), { code: 'destReserved', vars: { dest: 'Synchro' } });
  assert.equal(destProblem([{ table: 'A', dest: 'Journal_x' }], []).code, 'destReserved');
});

// Audit du 22 décembre 2026 (F1) : un poste dont l'horloge retarde prenait une version normale pour une version du futur,
// et l'effaçait du journal pour tout le monde.
test('CIBLE : un poste qui retarde ne détruit plus ce qui arrive', () => {
  const row = (id, extra) => ({ id, Synchro_Export: 'e', Synchro_Table: 'Contacts', Synchro_Type: 'lot', Synchro_Colonnes: '[]', Synchro_Renvoi: '', ...extra });
  const lotOf = (...lines) => JSON.stringify({ lignes: lines, total: lines.length });
  const real = 10000; // l'heure vraie, celle de Grist : l'arrivée et la version en portent la marque
  const lateNow = real - 1200; // le poste retarde de vingt minutes
  const lot = row(1, { Sync_Recu: real + 1, Synchro_Lot: lotOf(['a', real, false, { Nom: 'Anna' }]) });
  // Signature vérifiée : la ligne se juge à l'heure d'arrivée posée par Grist, elle est dépliée.
  const sure = planUnpack([lot], 'J', { exportId: 'e', now: lateNow, sure: new Set([1]) });
  assert.deepEqual([sure.rejected, sure.removed, sure.added.length], [0, [1], 1]);
  assert.deepEqual(sure.clock, { late: 1201, held: 0 }, 'le retard du poste est dit');
  // Sans signature vérifiée : rien n'est déplié NI effacé, la ligne attend un poste à l'heure.
  const unsure = planUnpack([lot], 'J', { exportId: 'e', now: lateNow });
  assert.deepEqual([unsure.rejected, unsure.removed, unsure.added, unsure.actions], [0, [], [], []]);
  assert.deepEqual(unsure.clock, { late: 1201, held: 1 });
  assert.equal(unsure.left, 0, 'une ligne qui attend l\'horloge ne relance pas un passage rapide');
  // Le même journal, lu par un poste à l'heure : la ligne passe, sans rien signaler.
  const onTime = planUnpack([lot], 'J', { exportId: 'e', now: real + 5 });
  assert.deepEqual([onTime.rejected, onTime.removed, onTime.added.length, onTime.clock], [0, [1], 1, undefined]);
  // Une liste des clés suit la même règle.
  const keys = row(2, { Synchro_Type: 'cles', Sync_Recu: real + 1, Synchro_Ids: JSON.stringify({ t: real, seaux: { 3: [] } }) });
  assert.deepEqual(planUnpack([keys], 'J', { exportId: 'e', now: lateNow }).removed, []);
  assert.deepEqual(planUnpack([keys], 'J', { exportId: 'e', now: lateNow, sure: new Set([2]) }).removed, [2]);
  // Une version datée après sa propre arrivée reste rejetée, signée ou non, quelle que soit l'horloge d'ici.
  const forged = row(3, { Sync_Recu: real + 1, Synchro_Lot: lotOf(['z', real + 5000, false, {}]) });
  for (const opts of [{ now: lateNow }, { now: lateNow, sure: new Set([3]) }, { now: real }]) {
    const plan = planUnpack([forged], 'J', { exportId: 'e', ...opts });
    assert.deepEqual([plan.rejected, plan.removed], [1, [3]], JSON.stringify(opts));
  }
  // Une arrivée « dans plus d'un jour » n'est pas une horloge mal réglée : rejetée comme avant, sauf signature vérifiée.
  const far = row(4, { Sync_Recu: real + 3 * CLOCK_MAX_S, Synchro_Lot: lotOf(['y', real + 3 * CLOCK_MAX_S, false, {}]) });
  assert.deepEqual(planUnpack([far], 'J', { exportId: 'e', now: real }).removed, [4]);
  assert.equal(planUnpack([far], 'J', { exportId: 'e', now: real }).rejected, 1);
  // Une ligne mal signée n'attend jamais : rejetée et effacée.
  assert.deepEqual(planUnpack([lot], 'J', { exportId: 'e', now: lateNow, bad: new Set([1]) }).removed, [1]);
  // Les lignes qui attendent ne prennent pas la place des autres dans un passage borné.
  const plain = id => row(id, { Sync_Recu: lateNow - 50, Synchro_Lot: lotOf([`k${id}`, lateNow - 60, false, {}]) });
  const held = [5, 6, 7].map(id => row(id, { Sync_Recu: real + 1, Synchro_Lot: lotOf([`h${id}`, real, false, {}]) }));
  const mixed = planUnpack([...held, plain(8), plain(9), plain(10)], 'J', { exportId: 'e', now: lateNow, max: 2 });
  assert.deepEqual([mixed.removed, mixed.clock.held, mixed.left], [[8, 9], 3, 1]);
  // Borne : pas plus de HELD_MAX lignes en attente dans un journal, les suivantes sont rejetées comme avant.
  const many = Array.from({ length: HELD_MAX + 2 }, (_, i) => row(100 + i, { Sync_Recu: real + 1, Synchro_Lot: lotOf([`m${i}`, real, false, {}]) }));
  const capped = planUnpack(many, 'J', { exportId: 'e', now: lateNow });
  assert.deepEqual([capped.clock.held, capped.rejected, capped.removed.length], [HELD_MAX, 2, 2]);
});

test('CIBLE : l\'avis d\'horloge se dit, tient sans arrivée, et part quand le poste est à l\'heure', () => {
  assert.equal(clockNotice(null, undefined, 100), null);
  assert.equal(clockNotice(null, { late: 0, held: 0 }, 100), null);
  assert.equal(clockNotice(null, { late: CLOCK_SAID_S - 1, held: 0 }, 100), null, 'quelques secondes d\'écart ne se disent pas');
  assert.deepEqual(clockNotice(null, { late: 1200, held: 0 }, 100), { late: 1200, held: 0, at: 100 });
  assert.deepEqual(clockNotice(null, { late: 30, held: 2 }, 100), { late: 30, held: 2, at: 100 }, 'des envois qui attendent se disent toujours');
  const was = { late: 1200, held: 3, at: 100 };
  // Aucune ligne brute à ce passage (un autre poste a tout déplié) : l'avis du retard reste un temps, plus rien n'attend.
  assert.deepEqual(clockNotice(was, undefined, 200), { late: 1200, held: 0, at: 100 });
  assert.equal(clockNotice(was, undefined, 100 + CLOCK_KEPT_S), null);
  // Des lignes brutes lues sans rien retenir : le poste est à l'heure.
  assert.equal(clockNotice(was, { late: 0, held: 0 }, 200), null);
});
