// Comparer deux valeurs de rattachement : ce qui se lit pareil à l'écran se rattache (voir logic/match-key.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidatePool, matchKey } from '../../js/engine/logic/match-key.js';

test('matchKey : espaces, caractères invisibles, accents décomposés, casse, typographie, nombres', () => {
  const same = (a, b) => assert.equal(matchKey(a), matchKey(b), `${JSON.stringify(a)} et ${JSON.stringify(b)}`);
  same('ALPhANOV', 'ALPhANOV');
  same('ALPhANOV', 'ALPhANOV '); // espace insécable en fin
  same('ALPhANOV', ' ALPhANOV  '); // espaces autour
  same('Le  Mans', 'Le Mans'); // espaces multiples, espace insécable au milieu
  same('Le Mans', 'Le\tMans');
  same('BMC', 'BM​C'); // espace de largeur nulle
  same('BMC', '﻿BMC'); // octet d'ordre collé d'un autre logiciel
  same('BMC', 'B­mc'); // trait d'union conditionnel
  same('Café', 'Café'); // é en un ou deux morceaux
  same('BMC', 'bmc');
  same("L'Oréal", 'L’Oréal'); // apostrophe typographique
  same('Aix-en-Provence', 'Aix–en–Provence'); // tiret demi-cadratin
  same('ＢＭＣ', 'BMC'); // lettres pleine chasse
  same(12, '12');
  same(12, ' 12 ');
  same(['L', 'a', 'b'], 'a, b');
  assert.notEqual(matchKey('Été'), matchKey('Ete'), 'les accents comptent');
  assert.notEqual(matchKey('BMC'), matchKey('BMC2'));
  assert.notEqual(matchKey('12'), matchKey('120'));
});

test('matchKey : une cellule vide ou sans rien de visible ne rattache rien', () => {
  for (const empty of [null, undefined, '', '   ', ' ', '\t\n']) assert.equal(matchKey(empty), '', JSON.stringify(empty));
  assert.equal(matchKey('​​'), '', 'que des caractères invisibles');
  assert.equal(matchKey(0), '0', 'zéro est une valeur');
  assert.equal(matchKey(false), 'false');
});

test('candidatePool : la valeur exacte passe avant la valeur tolérante, chaque ligne n\'est rendue qu\'une fois', () => {
  const rows = [{ id: 1, Nom: 'bmc' }, { id: 2, Nom: 'BMC' }, { id: 3, Nom: 'BMC ' }, { id: 4, Nom: 'Alpha' }];
  const pool = candidatePool(rows, 'Nom');
  assert.equal(pool.has('BMC'), true);
  assert.equal(pool.take('BMC').id, 2, 'la ligne qui a exactement « BMC » d\'abord, pas la première de la table');
  assert.equal(pool.take('BMC').id, 1, 'puis la première ligne tolérante, dans l\'ordre de la table');
  assert.equal(pool.take('BMC').id, 3);
  assert.equal(pool.has('BMC'), false);
  assert.equal(pool.take('BMC'), null);
  assert.equal(pool.take('alpha').id, 4, 'la casse ne gêne pas');
  assert.equal(pool.take('alpha'), null);
});

test('candidatePool : une valeur vide ne reprend aucune ligne', () => {
  const pool = candidatePool([{ id: 1, Nom: '​' }, { id: 2, Nom: 'x' }], 'Nom');
  for (const empty of ['', null, undefined, '  ', '​']) {
    assert.equal(pool.has(empty), false, JSON.stringify(empty));
    assert.equal(pool.take(empty), null);
  }
  assert.equal(pool.take('x').id, 2);
});
