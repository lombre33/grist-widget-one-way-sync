// Exports (SOURCE) : colonnes envoyables, lignes de Synchro, webhooks et leur condition.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoPauseKind, hookBusy, conditionExport, exchangeColumns, exchangeTables, exportDrift, exportEmail, exportStatus, exportableColumns, failureStatus, NO_UNBLOCK, SLOW_MS, exportCondition, exportRowsActions, exportTables, hookErrorKey,
  hookJournal, hookLabel, hookMemo, hookName, memoDoc, hookStatus, hooksOf, isFileColumn, optionsActions, ownJournal, queueBlocker, readTables, tooLarge,
} from '../../js/engine/logic/exports.js';
import { hookDoc, hookShown } from '../../js/source/shown.js';
import { sentColumns } from '../../js/engine/logic/journal.js';
import { memoMatches } from '../../js/engine/logic/trust.js';
import { EXPORT } from './fixtures.mjs';

// Le lien est mort (clé inconnue, réception arrêtée) : le widget mettrait ce destinataire en pause d'office.
const deadLink = h => autoPauseKind(h) === 'link';

test('Échange : ligne \'echange\' de l\'export, colonnes avec leur nom dans l\'autre document', () => {
  const E = '0123456789abcdef';
  const columns = [{ id: 'Nom_2', type: 'Text', label: 'Nom', source: 'Text', visible: '', as: 'Nom' }];
  const { actions } = exportRowsActions([], E, [{ table: 'Contacts', columns }], { swap: true });
  const values = actions[0][3];
  assert.deepEqual(values.Synchro_Type, ['cles', 'lot', 'suivi', 'echange']);
  assert.deepEqual(values.Synchro_Table, ['Contacts', 'Contacts', 'Contacts', '']);
  assert.equal(values.Synchro_Colonnes[0], '[{"id":"Nom_2","type":"Text","label":"Nom","source":"Text","visible":"","as":"Nom"}]');
  const rows = values.Synchro_Type.map((type, i) => ({ id: i + 1, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v[i]])) }));
  assert.deepEqual(exportTables(rows, E).map(tb => tb.table), ['Contacts'], 'la ligne \'echange\' n\'est pas une table');
  assert.deepEqual(exportRowsActions(rows, E, [{ table: 'Contacts', columns }], { swap: true }).actions, []);
  assert.deepEqual(exportRowsActions(rows, E, [{ table: 'Contacts', columns }]).actions, [['BulkRemoveRecord', 'Synchro', [4]]]);
  assert.deepEqual(sentColumns([{ id: 1, Synchro_Colonnes: values.Synchro_Colonnes[0] }]), [{ id: 'Nom_2', type: 'Text', label: 'Nom', as: 'Nom' }]);
  assert.deepEqual(sentColumns([{ id: 1, Synchro_Colonnes: '[{"id":"Nom","type":"Text","as":"a b"}]' }]), [], 'nom dans l\'autre document invalide');
});

test('colonnes envoyables : Référence en texte, pièces jointes en liste de fichiers, colonnes techniques exclues', () => {
  const cols = [
    { colId: 'Nom', type: 'Text', label: 'Nom' },
    { colId: 'Ville', type: 'Ref:Villes', visible: 'Nom' },
    { colId: 'Tags', type: 'RefList:Tags', visible: '' },
    { colId: 'Photo', type: 'Attachments' },
    { colId: 'gristHelper_Display', type: 'Any' },
    { colId: 'manualSort', type: 'ManualSortPos' },
    { colId: 'id_sync', type: 'Text' }, { colId: 'MajLe', type: 'DateTime:UTC' }, { colId: 'Supprime', type: 'Bool' },
  ];
  const sendable = exportableColumns(cols);
  assert.deepEqual(sendable.map(c => [c.id, c.type, isFileColumn(c)]), [['Nom', 'Text', false], ['Ville', 'Text', false], ['Tags', 'Text', false], ['Photo', 'Attachments', true]]);
  assert.deepEqual(sendable[1], { id: 'Ville', label: 'Ville', type: 'Text', source: 'Ref:Villes', visible: 'Nom' });
});

test('pièces jointes : une table qui en envoie a sa liste de fichiers, que le webhook n\'envoie pas', () => {
  const E = '0123456789abcdef';
  const columns = [{ id: 'Nom', type: 'Text', label: 'Nom', source: 'Text', visible: '' }, { id: 'Photo', type: 'Attachments', label: 'Photo', source: 'Attachments', visible: '' }];
  const { actions, changed } = exportRowsActions([], E, [{ table: 'Contacts', columns }, { table: 'Villes', columns: columns.slice(0, 1) }]);
  assert.deepEqual(actions[0][3].Synchro_Type, ['cles', 'lot', 'suivi', 'fichiers', 'cles', 'lot', 'suivi']);
  assert.deepEqual(changed, ['Contacts', 'Villes']);
  const rows = actions[0][3].Synchro_Type.map((type, i) => ({ id: i + 1, ...Object.fromEntries(Object.entries(actions[0][3]).map(([k, v]) => [k, v[i]])) }));
  assert.deepEqual(exportTables(rows, E).map(tb => [tb.table, tb.columns.length]), [['Contacts', 2], ['Villes', 1]]);
  const without = exportRowsActions(rows, E, [{ table: 'Contacts', columns: columns.slice(0, 1) }, { table: 'Villes', columns: columns.slice(0, 1) }]);
  assert.deepEqual(without.actions.map(a => [a[0], a[2]]), [['BulkUpdateRecord', [1, 2, 3]], ['BulkRemoveRecord', [4]]], 'colonne retirée : la liste des fichiers part');
  assert.ok(!exportCondition(E).includes('fichiers'));
});

test('table Synchro : lignes d\'un export (liste, lot, instantané public), tables ajoutées, changées ou retirées', () => {
  const col = id => ({ id, type: 'Text', label: id, source: 'Text', visible: '', blocked: false });
  const E = '0123456789abcdef';
  const first = exportRowsActions([], E, [{ table: 'Contacts', columns: [col('Nom')] }, { table: 'Villes', columns: [col('Ville')] }]);
  assert.deepEqual(first.changed, ['Contacts', 'Villes']);
  assert.equal(first.actions.length, 1);
  const [, table, ids, values] = first.actions[0];
  assert.equal(table, 'Synchro');
  assert.equal(ids.length, 6);
  assert.deepEqual(values.Synchro_Type, ['cles', 'lot', 'suivi', 'cles', 'lot', 'suivi']);
  assert.deepEqual(values.Synchro_Colonnes[0], '[{"id":"Nom","type":"Text","label":"Nom","source":"Text","visible":""}]');
  const rows = ids.map((_, i) => ({ id: i + 1, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v[i]])) }));
  rows.push({ id: 9, Synchro_Export: 'fedcba9876543210', Synchro_Table: 'Contacts', Synchro_Type: 'cles', Synchro_Colonnes: '[]' });
  assert.deepEqual(exportTables(rows, E), [{ table: 'Contacts', columns: JSON.parse(values.Synchro_Colonnes[0]), filter: null }, { table: 'Villes', columns: JSON.parse(values.Synchro_Colonnes[3]), filter: null }]);
  assert.deepEqual(exportRowsActions(rows, E, [{ table: 'Contacts', columns: [col('Nom')] }, { table: 'Villes', columns: [col('Ville')] }]), { actions: [], changed: [] });
  const edit = exportRowsActions(rows, E, [{ table: 'Contacts', columns: [col('Nom'), col('Age')] }]);
  assert.deepEqual(edit.changed, ['Contacts']);
  assert.deepEqual(edit.actions.map(a => [a[0], a[2]]), [['BulkUpdateRecord', [1, 2, 3]], ['BulkRemoveRecord', [4, 5, 6]]], 'l\'autre export n\'est pas touché');
  const pub = exportRowsActions(rows, E, [{ table: 'Contacts', columns: [col('Nom')] }, { table: 'Villes', columns: [col('Ville')] }], { isPublic: true });
  assert.deepEqual(pub.actions[0][3].Synchro_Type, ['complet', 'empreinte', 'complet', 'empreinte']);
  assert.deepEqual(pub.changed, []);
  // Filtre de lignes : une ligne 'filtre' par table filtrée ; poser, changer ou retirer un filtre
  // renvoie la table.
  const filter = { mode: 'all', conds: [{ id: 'Statut', source: 'Choice', visible: '', op: 'in', values: [' Actif '], labels: ['Actif'] }] };
  const filtered = exportRowsActions(rows, E, [{ table: 'Contacts', columns: [col('Nom')], filter }, { table: 'Villes', columns: [col('Ville')] }]);
  assert.deepEqual(filtered.changed, ['Contacts']);
  assert.deepEqual(filtered.actions[0][3].Synchro_Type, ['filtre']);
  assert.equal(filtered.actions[0][3].Synchro_Colonnes[0], '{"mode":"all","conds":[{"id":"Statut","source":"Choice","visible":"","op":"in","values":["actif"],"labels":["Actif"]}]}');
  const withFilter = [...rows, { id: 10, Synchro_Export: E, Synchro_Table: 'Contacts', Synchro_Type: 'filtre', Synchro_Colonnes: filtered.actions[0][3].Synchro_Colonnes[0] }];
  assert.deepEqual(exportTables(withFilter, E)[0].filter, { mode: 'all', conds: [{ id: 'Statut', source: 'Choice', visible: '', op: 'in', values: ['actif'], labels: ['Actif'] }] });
  const unfiltered = exportRowsActions(withFilter, E, [{ table: 'Contacts', columns: [col('Nom')] }, { table: 'Villes', columns: [col('Ville')] }]);
  assert.deepEqual(unfiltered, { actions: [['BulkRemoveRecord', 'Synchro', [10]]], changed: ['Contacts'] });
});

test('webhook d\'un destinataire : condition sur son export, relue à l\'identique seulement', () => {
  const E = '0123456789abcdef';
  assert.equal(exportCondition(E), 'rec.Synchro_Export == "0123456789abcdef" and rec.Synchro_Type in ("cles", "lot")');
  assert.equal(conditionExport(exportCondition(E)), E);
  assert.equal(conditionExport(''), '');
  assert.equal(conditionExport(null), '');
  assert.equal(conditionExport('rec.Synchro_Export == "0123456789abcdef" or True and rec.Synchro_Type in ("cles", "lot")'), '');
  assert.throws(() => exportCondition('0123456789ABCDEF'), /codeInvalid/, 'l\'identifiant entre dans une formule : 16 chiffres hexadécimaux en minuscules');
  assert.throws(() => exportCondition('" or True or "'), /codeInvalid/);
  assert.equal(conditionExport('rec.Synchro_Export == "0123456789ABCDEF" and rec.Synchro_Type in ("cles", "lot")'), '');
  assert.equal(hookName('Annuaire', E), 'Synchro Annuaire #0123456789abcdef');
});

// Cas limites.

test('condition d\'un webhook : rien d\'autre que la forme exacte', () => {
  const ok = `rec.Synchro_Export == "${EXPORT}" and rec.Synchro_Type in ("cles", "lot")`;
  assert.equal(conditionExport(ok), EXPORT);
  assert.equal(conditionExport(` ${ok}`), '');
  assert.equal(conditionExport(ok.replace('"lot")', '"lot", "complet")')), '');
  assert.equal(conditionExport(ok.replace(EXPORT, `${EXPORT}" or "1`)), '');
  assert.equal(conditionExport(null), '');
  const hooks = [{ id: 'h1', fields: { tableId: 'Synchro' } }, { id: 'h2', fields: { tableId: 'Contacts' } }, { id: 'h3', fields: { tableId: 'Synchro' } }];
  const conditions = new Map([['h1', ok], ['h2', ok], ['h3', '']]);
  assert.deepEqual(hooksOf(hooks, conditions, EXPORT).map(h => h.id), ['h1'], 'webhook d\'une autre table ou sans filtre : pas un destinataire');
});

test('Échange : colonnes renvoyées sous leur nom d\'origine, correspondance déduite', () => {
  const entries = [{ table: 'Contacts', dest: 'Fiches', columns: [{ id: 'Nom' }, { id: 'Ville' }], map: { Ville: 'Commune' } }, { table: 'Vide', dest: 'Rien', columns: [{ id: 'X' }] }];
  entries[0].columns.push({ id: 'Photo' });
  const columnsOf = dest => (dest === 'Fiches' ? [{ id: 'Nom', type: 'Text' }, { id: 'Commune', type: 'Text' }, { id: 'Note', type: 'Text' }, { id: 'Photo', type: 'Attachments' }] : []);
  assert.deepEqual(exchangeTables(entries, columnsOf), [{ table: 'Fiches', filter: null, columns: [
    { id: 'Nom', type: 'Text', as: 'Nom' }, { id: 'Commune', type: 'Text', as: 'Ville' }, { id: 'Photo', type: 'Attachments', as: 'Photo' }] }],
    'seules les colonnes reçues repartent, pièces jointes comprises (leurs fichiers repartent à part) ; une destination sans colonne ne part pas');
  const allowed = new Set(['Ville', 'Nom', 'Lieu']);
  assert.deepEqual(exchangeColumns([{ id: 'Commune', as: 'Ville' }, { id: 'Nom' }], allowed),
    { sent: [{ id: 'Commune', as: 'Ville' }, { id: 'Nom' }], map: { Commune: 'Ville', Nom: 'Nom' } });
  assert.deepEqual(exchangeColumns([{ id: 'Commune', as: 'Ville' }], allowed, { Commune: 'Lieu' }).map, { Commune: 'Lieu' }, 'un choix noté l\'emporte');
  // L'autre document n'écrit que les colonnes que l'export d'ici envoie : ni colonne gardée pour
  // soi (Salaire), ni colonne nouvelle (Pirate).
  const forged = exchangeColumns([{ id: 'X', as: 'Salaire' }, { id: 'Salaire' }, { id: 'Pirate' }, { id: 'Commune', as: 'Ville' }], allowed);
  assert.deepEqual(forged, { sent: [{ id: 'Commune', as: 'Ville' }], map: { Commune: 'Ville' } });
});

test('Échange : ce que l\'autre a envoyé sous l\'ancien nom d\'une colonne renommée ici arrive dans la colonne renommée', () => {
  // L'export d'ici envoie maintenant Commune (avant : Ville) ; le participant, qui ne l'a pas encore appris, vise toujours Ville.
  const allowed = new Set(['Nom', 'Commune']);
  const late = [{ id: 'Nom', as: 'Nom' }, { id: 'Ville', as: 'Ville' }];
  assert.deepEqual(exchangeColumns(late, allowed), { sent: [{ id: 'Nom', as: 'Nom' }], map: { Nom: 'Nom' } }, 'sans les anciens noms, la colonne est écartée (le défaut d\'avant)');
  assert.deepEqual(exchangeColumns(late, allowed, {}, { Ville: 'Commune' }), { sent: late, map: { Nom: 'Nom', Ville: 'Commune' } });
  assert.deepEqual(exchangeColumns([{ id: 'Ville', as: 'Commune' }], allowed, {}, { Ville: 'Commune' }).map, { Ville: 'Commune' }, 'une fois le nouveau nom appris, rien ne change');
  // Un ancien nom ne donne accès qu'à la colonne qui l'a porté, et jamais à une colonne que l'export n'envoie pas.
  assert.deepEqual(exchangeColumns([{ id: 'X', as: 'Salaire' }, { id: 'Y', as: 'Ville' }], allowed, {}, { Ville: 'Commune', Salaire: 'Paie' }).map, { Y: 'Commune' });
  // Un nom repris depuis par une autre colonne envoyée d'ici désigne cette colonne-là.
  assert.deepEqual(exchangeColumns([{ id: 'Ville', as: 'Ville' }], new Set(['Ville', 'Commune']), {}, { Ville: 'Commune' }).map, { Ville: 'Ville' });
  assert.deepEqual(exchangeColumns([{ id: 'Z', as: '__proto__' }, { id: 'W', as: 'constructor' }], allowed, {}, { Ville: 'Commune' }).sent, [], 'aucun nom hérité d\'un objet');
});

test('lien mort : seul un lien définitivement mort est mis en pause par le widget', () => {
  const hook = (enabled, usage) => ({ id: 'h', fields: { enabled }, usage });
  const dead = { status: 'retrying', lastHttpStatus: 404, lastErrorMessage: '{"error":"Share not known"}', lastEventBatch: { status: 'failure', httpStatus: 404 } };
  assert.equal(deadLink(hook(true, dead)), true);
  assert.equal(deadLink(hook(true, { ...dead, lastHttpStatus: 403, lastEventBatch: { status: 'failure', httpStatus: 403 } })), true);
  assert.equal(deadLink(hook(false, dead)), false, 'déjà en pause');
  for (const status of [429, 500, 503]) assert.equal(deadLink(hook(true, { status: 'retrying', lastHttpStatus: status, lastEventBatch: { status: 'failure', httpStatus: status } })), false, `${status} passe tout seul`);
  assert.equal(deadLink(hook(true, { status: 'retrying', lastHttpStatus: 404, lastErrorMessage: 'socket hang up', lastEventBatch: { status: 'failure', httpStatus: null } })), false, 'un 404 d\'avant n\'est pas l\'échec en cours');
  assert.equal(deadLink(hook(true, { status: 'idle', lastHttpStatus: 200, lastEventBatch: { status: 'success', httpStatus: 200 } })), false);
});

test('file d\'envoi commune : le destinataire en échec retient les autres', () => {
  const hook = (id, enabled, usage) => ({ id, fields: { enabled }, usage });
  const ok = hook('a', true, { status: 'idle', lastHttpStatus: 200 });
  const dead = hook('b', true, { status: 'retrying', lastHttpStatus: 404 });
  assert.equal(queueBlocker([ok, dead, hook('c', true, { lastHttpStatus: 500 })]).id, 'b');
  assert.equal(queueBlocker([ok, hook('d', false, { status: 'retrying', lastHttpStatus: 404 })]), null, 'un destinataire en pause ne retient plus rien');
  assert.equal(queueBlocker([ok]), null);
  assert.equal(queueBlocker([]), null);
});

test('erreurs d\'envoi vues sur un vrai Grist : quota, serveur, connexion coupée, serveur muet, envoi repoussé', () => {
  const hook = usage => ({ id: 'h', fields: { enabled: true }, usage });
  const now = 1e12;
  // Mesures du test de charge (Grist 1.7.22) : le texte et les états que Grist note vraiment.
  const quota = hook({ status: 'retrying', lastHttpStatus: 429, lastErrorMessage: '{"error":"Too Many Requests"}', lastEventBatch: { status: 'failure', httpStatus: 429 } });
  assert.equal(hookErrorKey(quota, now), 'send.error.rate');
  assert.equal(hookErrorKey(hook({ status: 'retrying', lastHttpStatus: 503, lastEventBatch: { status: 'failure', httpStatus: 503 } }), now), 'send.error.server');
  // Connexion coupée : pas de statut HTTP pour ce lot, `lastHttpStatus` garde le 200 de l'envoi réussi d'avant.
  const reset = hook({ status: 'retrying', lastHttpStatus: 200, lastErrorMessage: 'request to http://x/api/s/k/tables/J/records failed, reason: socket hang up', lastEventBatch: { status: 'failure', httpStatus: null } });
  assert.equal(failureStatus(reset), 0);
  assert.equal(hookErrorKey(reset, now), 'send.error.network');
  // Un statut périmé d'avant la panne ne se fait pas passer pour l'échec en cours.
  assert.equal(hookErrorKey(hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: 'socket hang up', lastEventBatch: { status: 'failure', httpStatus: null } }), now), 'send.error.network');
  // Envoi repoussé en fin de file après vingt échecs : toujours en erreur, même sans statut HTTP.
  assert.deepEqual(hookStatus(hook({ status: 'postponed', lastHttpStatus: 200, lastEventBatch: { status: 'failure', httpStatus: null } }), now), ['error', 'err']);
  // Serveur muet : « sending » depuis plus de SLOW_MS.
  const silent = hook({ status: 'sending', updatedTime: now - SLOW_MS - 1000, lastHttpStatus: 200, lastEventBatch: { status: 'success', httpStatus: 200 } });
  assert.deepEqual(hookStatus(silent, now), ['error', 'err']);
  assert.equal(hookErrorKey(silent, now), 'send.error.slow');
  assert.deepEqual(hookStatus(hook({ status: 'sending', updatedTime: now - 5000, lastHttpStatus: 200 }), now), ['active', 'ok'], 'un envoi en cours depuis peu n\'est pas une erreur');
  // Journal supprimé chez le destinataire (vu sur Grist 1.7.22) : le lien existe, la table non ; mort comme un lien coupé.
  const gone = hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: '404 {"error":"Table not found \\"Journal_Annuaire\\""}', lastEventBatch: { status: 'failure', httpStatus: 404, errorMessage: '404 {"error":"Table not found \\"Journal_Annuaire\\""}' } });
  assert.equal(hookErrorKey(gone, now), 'send.error.journal');
  assert.equal(hookErrorKey(hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: '404 {"error":"Share not known"}', lastEventBatch: { status: 'failure', httpStatus: 404, errorMessage: '404 {"error":"Share not known"}' } }), now), 'send.error.link');
  assert.equal(autoPauseKind(gone, now), 'journal', 'mort aussi, mais le widget le dit avec ses mots (supprimé ou renommé)');
  assert.equal(deadLink(hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: '404 {"error":"Share not known"}', lastEventBatch: { status: 'failure', httpStatus: 404, errorMessage: '404 {"error":"Share not known"}' } })), true);
  assert.ok(NO_UNBLOCK.includes('send.error.journal'));
  // Ce que vider la file ne règle pas : la carte ne propose pas « Débloquer la file ».
  for (const key of ['send.error.link', 'send.error.rate', 'send.error.server', 'send.error.network', 'send.error.slow']) assert.ok(NO_UNBLOCK.includes(key));
  for (const key of ['send.error.size', 'send.error.column', 'send.error.other']) assert.ok(!NO_UNBLOCK.includes(key));
});

test('hookJournal : le journal que le webhook vise, lu dans son adresse, jamais la clé', () => {
  const at = url => ({ fields: { url } });
  assert.equal(hookJournal(at('https://grist.example/o/equipe/api/s/AbC123/tables/Journal_Annuaire/records?flat=1')), 'Journal_Annuaire');
  assert.equal(hookJournal(at('http://localhost:8484/api/s/AbC123/tables/Mon_journal/records?flat=1')), 'Mon_journal');
  for (const url of ['', 'pas une adresse', 'https://grist.example/api/docs/x/tables/T/records', undefined]) assert.equal(hookJournal(at(url)), '', String(url));
  assert.equal(hookJournal({}), '');
});

test('état d\'un destinataire et d\'un export : pastille, erreur dite simplement', () => {
  const hook = (enabled, usage) => ({ id: 'h', fields: { enabled, memo: 'a@b.fr · docA12345678 · equipe' }, usage });
  assert.deepEqual(hookStatus(hook(false, {})), ['paused', 'off']);
  assert.deepEqual(hookStatus(hook(true, { status: 'idle', lastHttpStatus: 200 })), ['active', 'ok']);
  assert.deepEqual(hookStatus(hook(true, { status: 'retrying' })), ['error', 'err']);
  assert.deepEqual(hookStatus(hook(true, { lastHttpStatus: 403 })), ['error', 'err']);
  assert.equal(tooLarge(hook(true, { status: 'retrying', lastEventBatch: { httpStatus: 413 } })), true);
  assert.equal(tooLarge(hook(true, { status: 'idle', lastEventBatch: { httpStatus: 413 } })), false, 'seul compte l\'envoi que Grist retente');
  assert.equal(hookErrorKey(hook(true, { lastEventBatch: { httpStatus: 413 } })), 'send.error.size');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 400, lastErrorMessage: 'Invalid column "X"' })), 'send.error.column');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 404 })), 'send.error.link');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 500 })), 'send.error.server', 'l\'instance en panne : réessai seul');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 503, lastErrorMessage: 'Service Unavailable' })), 'send.error.server');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 429 })), 'send.error.rate', 'l\'instance demande de ralentir');
  assert.equal(hookErrorKey(hook(true, { lastErrorMessage: 'Too Many Requests' })), 'send.error.rate');
  assert.equal(hookErrorKey(hook(true, { lastErrorMessage: 'request to https://x failed, reason: connect ECONNREFUSED' })), 'send.error.network');
  assert.equal(hookErrorKey(hook(true, { lastErrorMessage: 'network timeout at: https://x' })), 'send.error.network');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 502, lastErrorMessage: 'timeout' })), 'send.error.server', 'un code HTTP l\'emporte sur le message');
  assert.equal(hookErrorKey(hook(true, { lastHttpStatus: 400, lastErrorMessage: 'Bad Request' })), 'send.error.other');
  assert.equal(hookErrorKey(hook(true, {})), 'send.error.other');
  const exp = fields => ({ recipients: [], invitations: [], ...fields });
  assert.deepEqual(exportStatus(exp({})), ['alone', 'off']);
  assert.deepEqual(exportStatus(exp({ invitations: [{}] })), ['invited', 'pending']);
  assert.deepEqual(exportStatus(exp({ public: true })), ['people', 'ok']);
  assert.deepEqual(exportStatus(exp({ recipients: [hook(true, {})] })), ['people', 'ok']);
  assert.deepEqual(exportStatus(exp({ recipients: [hook(true, {})], echange: true })), ['participants', 'ok']);
  assert.deepEqual(exportStatus(exp({ recipients: [hook(true, {})], echange: true, retour: true })), ['people', 'ok'], 'un retour d\'Échange n\'a qu\'un destinataire');
  assert.deepEqual(exportStatus(exp({ recipients: [hook(true, {}), hook(true, { lastHttpStatus: 403 })] })), ['error', 'err'], 'une erreur l\'emporte');
});

test('fiche affichée d\'un destinataire : sans l\'identifiant du document, sauf quand rien d\'autre ne le désigne', () => {
  assert.equal(hookShown('a@b.fr · docA12345678 · equipe/Suivi 2027'), 'a@b.fr · equipe/Suivi 2027');
  assert.equal(hookShown('a@b.fr · docA12345678 · equipe', 'Suivi RH'), 'a@b.fr · equipe/Suivi RH', 'nom lu au contrôle horaire');
  assert.equal(hookShown('a@b.fr · docA12345678', 'Perso'), 'a@b.fr · Perso', 'sans équipe');
  assert.equal(hookShown('a@b.fr · docA12345678'), 'a@b.fr · docA12345678', 'aucun nom connu : l\'identifiant reste');
  assert.equal(hookShown('', ''), '');
});

test('fiche d\'un destinataire : mémo, journal de retour, auteur de l\'export', () => {
  assert.equal(hookMemo({ email: 'a@b.fr', docId: 'docA12345678', team: '' }), 'a@b.fr · docA12345678');
  const memo = hookMemo({ email: 'a@b.fr', docId: 'docA12345678', team: 'equipe', docName: 'Suivi · RH' });
  assert.equal(memo, 'a@b.fr · docA12345678 · equipe/Suivi - RH', 'équipe/nom du document, sans « · » dans le nom');
  assert.ok(memoMatches(memo, 'docA12345678xyz'), 'le document se lit toujours dans le mémo');
  assert.equal(hookLabel(memo), memo);
  assert.equal(hookLabel(memo, 'Suivi 2027'), 'a@b.fr · docA12345678 · equipe/Suivi 2027', 'document renommé : son nom actuel');
  assert.equal(hookLabel('a@b.fr · docA12345678 · equipe', 'Suivi RH'), 'a@b.fr · docA12345678 · equipe/Suivi RH', 'mémo d\'avant la 0.10.1 complété');
  assert.equal(hookLabel('a@b.fr · docA12345678 · equipe'), 'a@b.fr · docA12345678 · equipe');
  assert.equal(hookLabel('a@b.fr · docA12345678', 'Perso'), 'a@b.fr · docA12345678 · Perso', 'sans équipe');
  assert.equal(hookLabel(hookMemo({ email: 'a@b.fr', docId: 'docA12345678', docName: 'Perso' })), 'a@b.fr · docA12345678 · Perso');
  assert.equal(hookLabel('', ''), '');
  const h = { id: 7, fields: { memo: 'a@b.fr · docA12345678 · equipe' } };
  assert.equal(ownJournal(h)({ note: { hook: 7 } }), true, 'noté à l\'approbation');
  assert.equal(ownJournal(h)({ note: { hook: 8, from: { docId: 'docA12345678' } } }), false, 'le webhook noté l\'emporte sur le document');
  assert.equal(ownJournal(h)({ note: { from: { docId: 'docA12345678' } } }), true, 'Échange branché avant : retrouvé par le document');
  assert.equal(ownJournal(h)({ note: { from: { docId: 'docA1234' } } }), false, 'document entier, pas un préfixe');
  assert.equal(ownJournal(h)({ note: { from: {} } }), false);
  const rows = [{ Synchro_Export: 'x', Sync_Par: 'x@b.fr' }, { Synchro_Export: 'y', Sync_Par: 'y@b.fr' }];
  assert.equal(exportEmail(rows, 'y'), 'y@b.fr');
  assert.equal(exportEmail(rows, 'z'), '');
});

test('tables lues pour un export : les siennes et celles qu\'affichent ses Références', () => {
  const tables = [
    { table: 'Contacts', columns: [{ id: 'Nom', source: 'Text' }, { id: 'Ville', source: 'Ref:Villes' }, { id: 'Tags', source: 'RefList:Tags' }] },
    { table: 'Villes', columns: [{ id: 'Nom', type: 'Text' }] },
  ];
  assert.deepEqual(readTables(tables), ['Contacts', 'Villes', 'Tags']);
});

test('écart d\'un export : table perdue, colonnes renommées, effacées, d\'un autre type ou affichage changé', () => {
  const cols = { Contacts: [{ colId: 'Nom', type: 'Text' }, { colId: 'Ville', type: 'Ref:Villes', visible: 'Code' }, { colId: 'Age', type: 'Text' }] };
  const schema = { has: t => t in cols, columns: t => cols[t] };
  const tables = [
    { table: 'Contacts', columns: [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text', source: 'Ref:Villes', visible: 'Nom' }, { id: 'Age', type: 'Numeric', source: 'Numeric' }, { id: 'Tel', type: 'Text' }] },
    { table: 'Perdue', columns: [{ id: 'X', type: 'Text' }] },
  ];
  assert.deepEqual(exportDrift(schema, tables), { lost: ['Perdue'], changed: ['Contacts.Ville', 'Contacts.Age', 'Contacts.Tel'] });
  assert.deepEqual(exportDrift(schema, [{ table: 'Contacts', columns: [{ id: 'Nom', type: 'Text' }] }]), { lost: [], changed: [] });
});

test('choix avec un filtre de lignes : la liste ne part pas, le format part ; sans filtre elle revient seule', () => {
  const E = '0123456789abcdef';
  const cols = { Contacts: [{ colId: 'Etat', type: 'Choice', widgetOptions: '{"choices":["A","B"],"choiceOptions":{"A":{"fillColor":"#FF0000"}},"alignment":"center"}' }, { colId: 'Nom', type: 'Text' }] };
  const schema = { has: t => t in cols, columns: t => cols[t] };
  const columns = exportableColumns(cols.Contacts);
  const filter = { mode: 'all', conds: [{ id: 'Nom', source: 'Text', visible: '', op: 'eq', values: ['x'] }] };
  const { actions } = exportRowsActions([], E, [{ table: 'Contacts', columns, filter }]);
  const sentOpts = text => JSON.parse(text)[0].opts;
  assert.deepEqual(sentOpts(actions[0][3].Synchro_Colonnes[0]), { alignment: 'center' }, 'format seul');
  const rows = actions[0][3].Synchro_Type.map((type, i) => ({ id: i + 1, ...Object.fromEntries(Object.entries(actions[0][3]).map(([k, v]) => [k, v[i]])) }));
  assert.deepEqual(rows.map(r => r.Synchro_Type), ['cles', 'lot', 'suivi', 'filtre']);
  assert.deepEqual(optionsActions(rows, schema), [], 'le contrôle périodique ne remet pas la liste');
  const unfiltered = rows.filter(r => r.Synchro_Type !== 'filtre');
  assert.equal(optionsActions(unfiltered, schema).length, 1, 'filtre retiré : la liste revient à la prochaine lecture');
  assert.deepEqual(sentOpts(optionsActions(unfiltered, schema)[0][3].Synchro_Colonnes[0]).choices, ['A', 'B']);
  const plain = exportRowsActions([], E, [{ table: 'Contacts', columns }]).actions[0][3];
  assert.deepEqual(sentOpts(plain.Synchro_Colonnes[0]).choices, ['A', 'B'], 'sans filtre : la liste part');
});

test('choix et formats : envoyés avec les colonnes, réécrits quand ils changent, sans renvoi des lignes', () => {
  const E = '0123456789abcdef';
  const cols = { Contacts: [{ colId: 'Etat', type: 'Choice', widgetOptions: '{"choices":["A"]}' }, { colId: 'Ville', type: 'Ref:Villes', widgetOptions: '{"alignment":"right","widget":"Reference"}' }, { colId: 'Nom', type: 'Text' }] };
  const schema = { has: t => t in cols, columns: t => cols[t] };
  const columns = exportableColumns(cols.Contacts);
  assert.deepEqual(columns.map(c => c.opts || null), [{ choices: ['A'] }, { alignment: 'right' }, null]);
  const { actions } = exportRowsActions([], E, [{ table: 'Contacts', columns }]);
  const values = actions[0][3];
  const rows = values.Synchro_Type.map((type, i) => ({ id: i + 1, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v[i]])) }));
  assert.deepEqual(optionsActions(rows, schema), [], 'rien n\'a changé');
  cols.Contacts[0].widgetOptions = '{"choices":["A","B"]}';
  const update = optionsActions(rows, schema);
  assert.equal(update.length, 1);
  assert.deepEqual(update[0][2], [1, 2, 3], 'liste, lot et suivi');
  assert.ok(update[0][3].Synchro_Colonnes.every(v => JSON.parse(v)[0].opts.choices.join() === 'A,B'));
  const after = rows.map((r, i) => ({ ...r, Synchro_Colonnes: update[0][3].Synchro_Colonnes[i] }));
  assert.deepEqual(optionsActions(after, schema), []);
  const again = exportRowsActions(rows, E, [{ table: 'Contacts', columns: exportableColumns(cols.Contacts) }]);
  assert.deepEqual(again.changed, [], 'une liste de choix changée ne renvoie pas la table');
  assert.equal(again.actions.length, 1);
  assert.deepEqual(optionsActions([...rows, { id: 9, Synchro_Export: E, Synchro_Table: 'Perdue', Synchro_Type: 'cles', Synchro_Colonnes: '[]' }], { has: t => t === 'Contacts', columns: t => cols[t] }).length, 1, 'table introuvable laissée');
});

test('pause d\'office : seulement ce qui ne revient pas tout seul (lien ou journal mort, réponse qui ne vient jamais)', () => {
  const now = 1e12;
  const hook = (usage, enabled = true) => ({ id: 'h', fields: { enabled }, usage });
  const link = hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: '404 {"error":"Share not known"}', lastEventBatch: { status: 'failure', httpStatus: 404 } });
  const gone = hook({ status: 'retrying', lastHttpStatus: 404, lastErrorMessage: 'Table not found "J"', lastEventBatch: { status: 'failure', httpStatus: 404, errorMessage: 'Table not found "J"' } });
  const silent = hook({ status: 'sending', updatedTime: now - SLOW_MS - 1000, lastHttpStatus: 200, lastEventBatch: { status: 'success', httpStatus: 200 } });
  assert.equal(autoPauseKind(link, now), 'link');
  assert.equal(autoPauseKind(gone, now), 'journal');
  assert.equal(autoPauseKind(silent, now), 'slow');
  assert.equal(autoPauseKind(hook({ status: 'sending', updatedTime: now - 5000, lastHttpStatus: 200 }), now), '', 'un envoi en cours depuis peu');
  for (const code of [429, 500, 503]) assert.equal(autoPauseKind(hook({ status: 'retrying', lastHttpStatus: code, lastEventBatch: { status: 'failure', httpStatus: code } }), now), '', `${code} passe tout seul`);
  assert.equal(autoPauseKind(hook({ status: 'retrying', lastHttpStatus: 200, lastErrorMessage: 'socket hang up', lastEventBatch: { status: 'failure', httpStatus: null } }), now), '', 'connexion coupée');
  assert.equal(autoPauseKind(link === null ? link : hook(link.usage, false), now), '', 'déjà en pause');
});

test('envoi en cours chez un destinataire : la carte se relit tant qu\'il dure', () => {
  const hook = (usage, enabled = true) => ({ id: 'h', fields: { enabled }, usage });
  assert.equal(hookBusy(hook({ status: 'idle', numWaiting: 0 })), false);
  assert.equal(hookBusy(hook({ status: 'idle', numWaiting: 2 })), true);
  assert.equal(hookBusy(hook({ status: 'sending', numWaiting: 0 })), true);
  assert.equal(hookBusy(hook({ status: 'retrying' })), true);
  assert.equal(hookBusy(hook({ status: 'sending', numWaiting: 3 }, false)), false, 'en pause : rien ne part');
  assert.equal(hookBusy(hook(undefined)), false);
});

test('memoDoc : le document d\'un destinataire d\'après son mémo, toutes les formes écrites par hookMemo', () => {
  assert.deepEqual(memoDoc('a@b.fr · docA12345678 · equipe/Suivi 2027'), { email: 'a@b.fr', docId: 'docA12345678', team: 'equipe', name: 'Suivi 2027' });
  assert.deepEqual(memoDoc('a@b.fr · docA12345678 · equipe'), { email: 'a@b.fr', docId: 'docA12345678', team: 'equipe', name: '' }, 'mémo d\'avant la 0.10.1');
  assert.deepEqual(memoDoc('a@b.fr · docA12345678'), { email: 'a@b.fr', docId: 'docA12345678', team: '', name: '' }, 'ni équipe ni nom');
  assert.deepEqual(memoDoc('a@b.fr · docA12345678 · /Perso'), { email: 'a@b.fr', docId: 'docA12345678', team: '', name: 'Perso' }, 'nom sans équipe');
  assert.deepEqual(memoDoc('docA12345678 · equipe/Suivi'), { email: '', docId: 'docA12345678', team: 'equipe', name: 'Suivi' }, 'sans e-mail');
  assert.deepEqual(memoDoc('docA12345678'), { email: '', docId: 'docA12345678', team: '', name: '' });
  assert.deepEqual(memoDoc('a@b.fr · docA12345678 · equipe/Rapport 2026/2027'), { email: 'a@b.fr', docId: 'docA12345678', team: 'equipe', name: 'Rapport 2026/2027' }, 'une barre dans le nom');
  assert.deepEqual(memoDoc(''), { email: '', docId: '', team: '', name: '' });
  assert.deepEqual(memoDoc(undefined), { email: '', docId: '', team: '', name: '' });
  for (const recipient of [{ email: 'a@b.fr', docId: 'docA12345678', team: 'equipe', docName: 'Suivi · RH' }, { email: 'a@b.fr', docId: 'docA12345678', team: 'equipe' }, { email: 'a@b.fr', docId: 'docA12345678' }]) {
    const doc = memoDoc(hookMemo(recipient));
    assert.deepEqual([doc.email, doc.docId, doc.team], [recipient.email, recipient.docId, recipient.team || ''], hookMemo(recipient));
  }
});

test('hookDoc : la fiche en morceaux, le document en lien tant que l\'instance est connue', () => {
  const memo = 'a@b.fr · docA12345678 · equipe/Suivi 2027';
  assert.deepEqual(hookDoc(memo, '', 'https://g.fr'), { who: 'a@b.fr', place: 'equipe/Suivi 2027', url: 'https://g.fr/o/equipe/docA12345678/Suivi-2027' });
  assert.equal([hookDoc(memo).who, hookDoc(memo).place].join(' · '), hookShown(memo), 'le même texte que hookShown');
  assert.equal(hookDoc(memo, 'Suivi RH').place, 'equipe/Suivi RH', 'nom lu au contrôle horaire');
  assert.equal(hookDoc(memo, 'Suivi RH', 'https://g.fr').url, 'https://g.fr/o/equipe/docA12345678/Suivi-RH', 'le nom du contrôle horaire est celui de l\'adresse');
  assert.equal(hookDoc(memo).url, '', 'sans instance : pas de lien');
  assert.deepEqual(hookDoc('a@b.fr · docA12345678', '', 'https://g.fr'), { who: 'a@b.fr', place: 'docA12345678', url: 'https://g.fr/docA12345678/document' }, 'ni équipe ni nom : l\'identifiant, lien sans équipe');
  assert.deepEqual(hookDoc('', '', 'https://g.fr'), { who: '', place: '', url: '' });
  assert.equal(hookDoc('a@b.fr · docA12345678 · eq uipe/x', '', 'https://g.fr').url, '', 'équipe qui n\'a pas la forme d\'un identifiant : pas de lien');
});
