// Rattachement par une colonne commune, de bout en bout sur deux Grist en mémoire (voir logic/match-key.js et logic/match-report.js) :
// une valeur écrite autrement mais qui se lit pareil est reconnue ; une ligne arrivée avec une valeur vide puis corrigée (colonne de
// formule de la SOURCE, le cas d'Antoine du 14 décembre) est dite en double et fusionnée sur demande ; une valeur répétée à la SOURCE est dite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { consolidateAll, mergeDuplicates } from '../../js/engine/target/loop.js';
import { KEY_COL } from '../../js/engine/logic/common.js';
import { journalNote, resultOf, wireFiches } from './engine-wire.mjs';

async function pair(tag, existing) {
  const { target, made, as, base, deliver } = await wireFiches(tag, {
    prepare: doc => doc.addTable('Annuaire', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }, { id: 'Note', type: 'Text' }], existing),
    plan: tb => ({ tb, dest: 'Annuaire', match: 'Nom' }),
    receive: { reserve: false, options: {} },
  });
  return { target, made, as, deliver: rows => deliver(base, rows) };
}
const rowsOf = doc => doc.rows('Annuaire').map(r => [r.Nom, r.Ville, r.Note || '', r[KEY_COL] || '']).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

test('une valeur écrite autrement (espace insécable, casse, accent décomposé) rattache la ligne d\'ici au lieu de la doubler', async () => {
  const p = await pair('match1', [{ Nom: 'ALPhANOV ', Ville: 'Paris', Note: 'à moi' }, { Nom: 'bmc', Ville: 'Nice', Note: 'aussi' }, { Nom: 'Café', Ville: 'Brest' }]);
  await p.deliver([['k1', 100, false, { Nom: 'ALPhANOV', Ville: 'Lyon' }], ['k2', 100, false, { Nom: 'BMC', Ville: 'Metz' }], ['k3', 100, false, { Nom: 'Café', Ville: 'Lille' }]]);
  p.as(p.target);
  await consolidateAll();
  assert.deepEqual(rowsOf(p.target), [['ALPhANOV', 'Lyon', 'à moi', 'k1'], ['BMC', 'Metz', 'aussi', 'k2'], ['Café', 'Lille', '', 'k3']],
    'trois lignes, pas six : les colonnes qui ne viennent pas de la SOURCE sont gardées');
  assert.equal(resultOf(p.made).matching, null);
});

test('une ligne arrivée avec une valeur vide puis corrigée : dite en double, fusionnée sur demande', async (t) => {
  const p = await pair('match2', [{ Nom: 'ALPhANOV', Ville: 'Paris', Note: 'à moi' }, { Nom: 'Zoé', Ville: 'Brest' }]);
  await t.test('la valeur est vide à l\'arrivée : la ligne est ajoutée', async () => {
    await p.deliver([['k1', 100, false, { Nom: null, Ville: 'Lyon' }]]);
    p.as(p.target);
    await consolidateAll();
    assert.equal(p.target.rows('Annuaire').length, 3);
    assert.equal(resultOf(p.made).matching, null, 'rien à dire encore');
  });
  await t.test('la valeur arrive, identique à celle d\'ici : deux lignes qui se lisent pareil, dites sur la carte', async () => {
    await p.deliver([['k1', 200, false, { Nom: 'ALPhANOV', Ville: 'Lyon' }]]);
    p.as(p.target);
    await consolidateAll();
    assert.equal(p.target.rows('Annuaire').length, 3, 'la recopie ne rattache pas après coup');
    const { matching } = resultOf(p.made);
    assert.equal(matching.col, 'Nom');
    assert.deepEqual(matching.duplicates, { count: 1, samples: [{ value: 'ALPhANOV', here: 1, received: 3 }] });
    assert.equal(matching.repeated.count, 0);
  });
  await t.test('« Fusionner » : une seule ligne, la clé et les valeurs reçues, les colonnes d\'ici gardées', async () => {
    const mine = p.target.rows('Annuaire').find(r => r.Note === 'à moi').id;
    p.as(p.target);
    assert.equal(await mergeDuplicates(p.made.journal, 'Fiches'), 1);
    assert.deepEqual(rowsOf(p.target), [['ALPhANOV', 'Lyon', 'à moi', 'k1'], ['Zoé', 'Brest', '', '']]);
    assert.equal(p.target.rows('Annuaire').find(r => r.Note === 'à moi').id, mine, 'c\'est la ligne d\'ici, pas la ligne reçue');
    assert.equal(resultOf(p.made).matching, null);
    assert.equal(await mergeDuplicates(p.made.journal, 'Fiches'), 0, 'rien de plus à fusionner');
  });
  await t.test('une modification suivante de la SOURCE arrive sur la ligne fusionnée', async () => {
    await p.deliver([['k1', 300, false, { Nom: 'ALPhANOV', Ville: 'Nantes' }]]);
    p.as(p.target);
    await consolidateAll();
    assert.deepEqual(rowsOf(p.target), [['ALPhANOV', 'Nantes', 'à moi', 'k1'], ['Zoé', 'Brest', '', '']]);
  });
});

test('une valeur répétée à la SOURCE : une ligne reprend celle d\'ici, l\'autre est ajoutée, et la carte le dit', async () => {
  const p = await pair('match3', [{ Nom: 'BMC', Ville: 'Paris', Note: 'à moi' }]);
  await p.deliver([['k1', 100, false, { Nom: 'BMC', Ville: 'Lyon' }], ['k2', 101, false, { Nom: 'BMC', Ville: 'Nice' }]]);
  p.as(p.target);
  await consolidateAll();
  assert.deepEqual(rowsOf(p.target), [['BMC', 'Lyon', 'à moi', 'k1'], ['BMC', 'Nice', '', 'k2']]);
  const { matching } = resultOf(p.made);
  assert.deepEqual(matching.repeated, { count: 1, rows: 2, samples: [{ value: 'BMC', n: 2 }] });
  assert.equal(matching.duplicates.count, 0, 'les deux lignes ont leur clé : ce n\'est pas un doublon à fusionner');
  assert.equal(await mergeDuplicates(p.made.journal, 'Fiches'), 0);
});

// Rattachement par plusieurs colonnes, de bout en bout : deux personnes de même nom ne se prennent pas l'une pour l'autre.
test('deux colonnes de rattachement : même nom, autre ville, la ligne d\'ici n\'est pas reprise', async () => {
  const { target, made, as, base, deliver } = await wireFiches('match5', {
    prepare: doc => doc.addTable('Annuaire', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }, { id: 'Note', type: 'Text' }],
      [{ Nom: 'Durand', Ville: 'Paris', Note: 'celui de Paris' }, { Nom: 'Durand', Ville: 'lyon ', Note: 'celui de Lyon' }, { Nom: 'Martin', Ville: '', Note: 'sans ville' }]),
    plan: tb => ({ tb, dest: 'Annuaire', match: ['Nom', 'Ville'] }),
    receive: { reserve: false, options: {} },
  });
  await deliver(base, [['k1', 100, false, { Nom: 'Durand', Ville: 'Lyon' }], ['k2', 100, false, { Nom: 'Durand', Ville: 'Nice' }], ['k3', 100, false, { Nom: 'Martin', Ville: 'Brest' }]]);
  as(target);
  await consolidateAll();
  assert.deepEqual(rowsOf(target).map(r => r.join('|')).sort(), [
    'Durand|Lyon|celui de Lyon|k1', 'Durand|Nice||k2', 'Durand|Paris|celui de Paris|', 'Martin|Brest||k3', 'Martin||sans ville|',
  ], 'seul le Durand de Lyon est rattaché ; la ligne sans ville ne se rattache à rien');
  assert.deepEqual((await journalNote()).tables[0].match, ['Nom', 'Ville'], 'la note garde la liste');
  assert.equal(resultOf(made).matching, null);
  // Une modification suivante arrive sur la ligne rattachée, par sa clé.
  await deliver(base, [['k1', 200, false, { Nom: 'Durand', Ville: 'Villeurbanne' }]]);
  as(target);
  await consolidateAll();
  assert.equal(target.rows('Annuaire').find(r => r[KEY_COL] === 'k1').Note, 'celui de Lyon');
  assert.equal(target.rows('Annuaire').find(r => r[KEY_COL] === 'k1').Ville, 'Villeurbanne');
  assert.equal(target.rows('Annuaire').length, 5);
});
