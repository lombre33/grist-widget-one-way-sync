// Marque des écritures d'une note (logique pure) : voir js/engine/logic/note-guard.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WRITES_KEPT, WRITES_KEY, holds, stamp, writesOf } from '../../js/engine/logic/note-guard.js';

test('une écriture laisse sa marque en tête, sans toucher au reste de la note', () => {
  const note = { exports: [{ id: 'a' }], pauses: [] };
  const first = stamp(note, 'aaaa1111');
  assert.deepEqual(first, { exports: [{ id: 'a' }], pauses: [], [WRITES_KEY]: ['aaaa1111'] });
  assert.deepEqual(note, { exports: [{ id: 'a' }], pauses: [] }, 'la note reçue n\'est pas changée');
  const second = stamp(first, 'bbbb2222');
  assert.deepEqual(writesOf(second), ['bbbb2222', 'aaaa1111']);
  assert.equal(holds(second, 'aaaa1111'), true);
  assert.equal(holds(second, 'cccc3333'), false);
});

test('une note écrite par-dessus une lecture plus ancienne n\'a pas la marque : c\'est ce qui la trahit', () => {
  const read = stamp({ n: 1 }, 'aaaa1111'); // ce que les deux postes ont lu
  const mine = stamp({ ...read, archive: true }, 'bbbb2222');
  const theirs = { ...read, verrou: true }; // l'autre poste, parti de la même lecture, sans marque à lui (écriture ordinaire)
  assert.equal(holds(mine, 'bbbb2222'), true);
  assert.equal(holds(theirs, 'bbbb2222'), false, 'sa note efface la mienne et ne porte pas ma marque');
  const after = { ...mine, verrou: true }; // un poste qui a lu APRÈS mon écriture garde ma marque avec le reste
  assert.equal(holds(after, 'bbbb2222'), true);
});

test('les marques sont bornées, une marque redite ne se double pas, une note abîmée ne lève rien', () => {
  let note = {};
  for (let i = 0; i < WRITES_KEPT + 5; i++) note = stamp(note, `0000${i.toString(16).padStart(4, '0')}`);
  assert.equal(writesOf(note).length, WRITES_KEPT);
  assert.equal(writesOf(note)[0], '0000000c', 'la plus récente d\'abord');
  assert.deepEqual(writesOf(stamp(stamp({}, 'aaaa1111'), 'aaaa1111')), ['aaaa1111']);
  for (const broken of [null, undefined, 'texte', { [WRITES_KEY]: 'aaaa1111' }, { [WRITES_KEY]: [1, null, {}, 'pas-une-marque', '<b>'] }, { [WRITES_KEY]: { 0: 'aaaa1111' } }]) {
    assert.deepEqual(writesOf(broken), []);
    assert.equal(holds(broken, 'aaaa1111'), false);
  }
  assert.deepEqual(stamp({ [WRITES_KEY]: 'abîmé', x: 1 }, 'aaaa1111'), { x: 1, [WRITES_KEY]: ['aaaa1111'] });
});
