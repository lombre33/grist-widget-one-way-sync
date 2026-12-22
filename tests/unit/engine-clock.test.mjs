// CIBLE : un poste dont l'horloge retarde (audit du 22 décembre 2026). Avant, une version normale y passait pour une version « du
// futur » : rejetée, sa ligne brute effacée du journal, donc perdue pour tout le monde, avec un avis d'« arrivée suspecte ». Le moteur
// joue ici la SOURCE et la CIBLE sur deux Grist en mémoire ; l'heure du poste (`Date.now`) est réglée à part de celle de Grist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPORT_COL, KEY_COL, KIND, LOT_COL, SCHEMA_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { isRaw } from '../../js/engine/logic/journal.js';
import { dropKey, updateJournalNote } from '../../js/engine/target/journals.js';
import { consolidateAll, state } from '../../js/engine/target/loop.js';
import { journalNote, wireFiches } from './engine-wire.mjs';

const realNow = Date.now;
const pageClock = seconds => { Date.now = () => seconds * 1000; };
test.after(() => { Date.now = realNow; });

const KEY = 'a1aaaaaaaa-x';
const names = p => p.target.rows('Fiches_recue').map(r => `${r[KEY_COL]}:${r.Nom}`).sort();
const rawRows = p => p.target.rows(p.made.journal).filter(isRaw).length;
const clockOf = p => (state.results.get(p.made.journal) || {}).clock;
const pass = async (p) => { p.as(p.target); await consolidateAll({ reread: true }); };

test('poste qui retarde de vingt minutes, envoi signé : recopié quand même, et le retard est dit', async () => {
  const p = await wireFiches('clock1', { dest: 'Fiches_recue' });
  const grist = p.target.now(); // l'heure de Grist : celle des versions et de l'arrivée au journal
  pageClock(grist - 1200);
  await p.deliver(p.base, [[KEY, grist, false, { Nom: 'Alice', Ville: 'Lyon' }]]);
  await pass(p);
  assert.deepEqual(names(p), [`${KEY}:Alice`], 'la ligne est recopiée');
  assert.equal(rawRows(p), 0);
  assert.equal((await journalNote()).suspect, undefined, 'aucune « arrivée suspecte »');
  assert.deepEqual(clockOf(p), { late: 1200, held: 0 });
  // Une version datée APRÈS sa propre arrivée reste rejetée, même signée.
  await p.deliver(p.base, [[KEY, grist + 5000, false, { Nom: 'Demain', Ville: 'Lyon' }]]);
  await pass(p);
  assert.deepEqual(names(p), [`${KEY}:Alice`]);
  assert.equal((await journalNote()).suspect.n, 1);
});

test('poste qui retarde, réception sans clé de signature : rien n\'est effacé, l\'envoi attend un poste à l\'heure', async () => {
  const p = await wireFiches('clock2', { dest: 'Fiches_recue' });
  // Une réception d'avant les clés : ni clé ni sceau, tout envoi est accepté sans signature.
  p.as(p.target);
  await dropKey(p.made.note.tables.map(tb => tb.dest), p.saved.id);
  await updateJournalNote(p.made.journal, ({ pub, pubSource, sceau, ...rest }) => rest);
  const grist = p.target.now();
  const row = { [EXPORT_COL]: p.saved.id, [TABLE_COL]: 'Fiches', [TYPE_COL]: KIND.lot, [SCHEMA_COL]: JSON.stringify(p.base) };
  const lines = [[KEY, grist, false, { Nom: 'Alice', Ville: 'Lyon' }]];
  p.world.deliver(p.accepted.url, [{ ...row, [LOT_COL]: JSON.stringify({ lignes: lines, total: 1 }) }]);
  pageClock(grist - 1200);
  await pass(p);
  assert.deepEqual(names(p), [], 'rien n\'est recopié par ce poste');
  assert.equal(rawRows(p), 1, 'la ligne brute reste dans le journal');
  assert.equal((await journalNote()).suspect, undefined);
  assert.deepEqual(clockOf(p), { late: 1200, held: 1 });
  await pass(p);
  assert.equal(rawRows(p), 1, 'un second passage du même poste ne change rien');
  // Le même journal, ouvert par un poste à l'heure : tout arrive, plus rien à dire.
  pageClock(grist + 5);
  await pass(p);
  assert.deepEqual(names(p), [`${KEY}:Alice`]);
  assert.equal(rawRows(p), 0);
  assert.equal(clockOf(p), undefined);
});
