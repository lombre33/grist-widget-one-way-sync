import test from 'node:test';
import assert from 'node:assert/strict';
import { pickMove } from '../../js/pick.js';

const button = { name: 'bouton' };
const filter = { name: 'filtre' };
const options = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
const move = (key, at, open = true, list = options) => pickMove(key, { open, options: list, at, button, filter });

test('liste de choix : les flèches vont d\'un choix à l\'autre', () => {
  assert.equal(move('ArrowDown', filter), options[0]);
  assert.equal(move('ArrowDown', options[0]), options[1]);
  assert.equal(move('ArrowDown', options[2]), options[2], 'le dernier reste le dernier');
  assert.equal(move('ArrowUp', options[2]), options[1]);
  assert.equal(move('ArrowUp', options[0]), filter, 'Haut depuis le premier rend le filtre');
  assert.equal(move('Home', options[2]), options[0]);
  assert.equal(move('End', options[0]), options[2]);
});

test('liste de choix : ce que les flèches ne changent pas', () => {
  assert.equal(move('Home', filter), null, 'Début et Fin restent ceux du texte dans le filtre');
  assert.equal(move('End', filter), null);
  assert.equal(move('ArrowUp', filter), null);
  assert.equal(move('ArrowDown', filter, true, []), null, 'aucun choix trouvé');
  assert.equal(move('Enter', options[0]), null);
  assert.equal(move('a', options[0]), null);
});

test('liste de choix fermée : une flèche sur le bouton l\'ouvre', () => {
  assert.equal(move('ArrowDown', button, false), 'open');
  assert.equal(move('ArrowUp', button, false), 'open');
  assert.equal(move('Home', button, false), null);
  assert.equal(move('ArrowDown', filter, false), null);
});
