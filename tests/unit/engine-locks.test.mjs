// Les verrous du moteur valent pour un document (audit du 22 décembre 2026) : deux documents ouverts dans le même navigateur ne
// se font plus la queue, deux pages du même document tombent sur le même verrou.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startEngine } from '../../js/engine/index.js';
import { withLock } from '../../js/engine/port.js';
import { fakePair } from './engine-fake.mjs';

// Le port d'un document du monde d'essai, dont on change l'identité et dont on relève les noms de verrous demandés.
function lockedPort(world, doc, identity) {
  const names = [];
  const port = { ...world.port(doc), docIdentity: identity, withLock: (name, fn) => { names.push(name); return fn(); } };
  return { port, names };
}

test('le nom d\'un verrou porte le document ; identité illisible : le nom seul', async () => {
  const { world, source, target } = fakePair('locks');
  const long = 'abcdefghijklmnopqrstuv';
  const a = lockedPort(world, source, async () => ({ docId: long }));
  startEngine({ port: a.port, version: '9.9.9' });
  assert.equal(await withLock('gristsync-resend', () => 'fait'), 'fait', 'ce que rend la fonction est rendu');
  await withLock('gristsync-source-note', () => null);
  assert.deepEqual(a.names, ['gristsync-resend:abcdefghijkl', 'gristsync-source-note:abcdefghijkl']);

  // La même page ouverte par l'adresse courte du document : même verrou.
  const short = lockedPort(world, source, async () => ({ docId: long.slice(0, 12) }));
  startEngine({ port: short.port, version: '9.9.9' });
  await withLock('gristsync-resend', () => null);
  assert.deepEqual(short.names, ['gristsync-resend:abcdefghijkl']);

  // Un autre document du même navigateur : un autre verrou.
  const b = lockedPort(world, target, async () => ({ docId: 'zyxwvutsrqponmlkjihgfe' }));
  startEngine({ port: b.port, version: '9.9.9' });
  await withLock('gristsync-resend', () => null);
  assert.deepEqual(b.names, ['gristsync-resend:zyxwvutsrqpo']);

  // Identité illisible (jeton refusé, réponse vide) : le verrou d'avant, et l'essai suivant relit l'identité.
  let broken = true;
  const c = lockedPort(world, target, async () => { if (broken) throw new Error('jeton refusé'); return { docId: long }; });
  startEngine({ port: c.port, version: '9.9.9' });
  await withLock('gristsync-resend', () => null);
  broken = false;
  await withLock('gristsync-resend', () => null);
  assert.deepEqual(c.names, ['gristsync-resend', 'gristsync-resend:abcdefghijkl']);
  await assert.rejects(withLock('gristsync-resend', () => { throw new Error('échec de l\'action'); }), /échec de l'action/, 'une erreur de l\'action remonte');
});
