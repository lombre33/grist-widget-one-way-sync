// Colonne de rattachement d'une table existante (js/target/match.js) : elle doit recevoir une colonne envoyée, l'écran ne propose
// que celles-là et dit les autres.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_SHOWN, idleText, matchChoices, matchFields } from '../../js/target/match.js';
import { format } from '../../js/i18n.js';

const HERE = ['Code', 'Libelle', 'Courriel', 'Telephone'];

test('seules les colonnes d\'ici qui reçoivent une colonne envoyée peuvent rattacher', () => {
  // La SOURCE envoie Code et Montant : Code va dans Code, Montant dans une nouvelle colonne (même nom, absente d'ici).
  const got = matchChoices(HERE, { Code: 'Code', Montant: 'Montant' });
  assert.deepEqual(got.offered, ['Code']);
  assert.deepEqual(got.idle, ['Libelle', 'Courriel', 'Telephone'], 'dans l\'ordre de la table d\'ici');
});

test('une colonne clé qui s\'appelle autrement ne sert qu\'une fois rangée', () => {
  // « Ref » côté SOURCE, « Code » ici : tant que Ref va dans une nouvelle colonne, Code ne reçoit rien et n'est pas proposée.
  assert.deepEqual(matchChoices(HERE, { Ref: 'Ref', Montant: 'Montant' }).offered, []);
  assert.deepEqual(matchChoices(HERE, { Ref: 'Code', Montant: 'Montant' }).offered, ['Code']);
});

test('une colonne nouvelle ne rattache rien, même si elle porte le nom d\'une colonne envoyée', () => {
  // « Montant » va dans la nouvelle colonne « Montant » : elle n'existe pas encore ici, donc elle n'est pas dans les colonnes d'ici.
  assert.ok(!matchChoices(HERE, { Montant: 'Montant' }).offered.includes('Montant'));
});

test('rien envoyé, rien reçu : aucune colonne à proposer, toutes sont dites', () => {
  assert.deepEqual(matchChoices(HERE, {}), { offered: [], idle: HERE });
  assert.deepEqual(matchChoices(HERE, undefined), { offered: [], idle: HERE });
  assert.deepEqual(matchChoices([], { A: 'A' }), { offered: [], idle: [] });
});

test('le choix qui ne reçoit plus rien est retiré, les autres restent', () => {
  assert.deepEqual(matchFields(['Code', '', ''], ['Code', 'Libelle']).kept, ['Code']);
  const gone = matchFields(['Code', '', ''], ['Libelle']);
  assert.deepEqual(gone.kept, [], 'la colonne ne reçoit plus rien : « Ne pas rattacher »');
  assert.deepEqual(gone.lost, ['Code'], 'et c\'est dit');
  assert.deepEqual(matchFields(['', '', ''], ['Code']).kept, []);
});

test('l\'avis dit les premières colonnes qui ne reçoivent rien, puis « … »', () => {
  assert.equal(idleText(['A', 'B']), 'A, B');
  const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  assert.equal(idleText(many), 'A, B, C, D, E, F, …');
  assert.equal(idleText(many.slice(0, IDLE_SHOWN)), 'A, B, C, D, E, F', 'pile le plafond : pas de « … »');
});

test('les textes disent la colonne et quoi faire', () => {
  for (const lang of ['fr', 'en']) {
    const err = format(lang, 'error.matchUnmapped', { col: 'Code' });
    assert.match(err, /Code/, `${lang} : l'erreur nomme la colonne`);
    assert.match(err, lang === 'fr' ? /Ne pas rattacher/ : /Do not attach/, `${lang} : l'erreur dit quoi faire`);
    assert.match(format(lang, 'recv.match.idle', { cols: 'Libelle, Courriel' }), /Libelle, Courriel/);
    assert.match(format(lang, 'recv.match.lost', { col: 'Code' }), /Code/);
  }
});

test('plusieurs colonnes : le champ suivant ne se montre qu\'après un choix, et ne propose pas les colonnes déjà prises', () => {
  const offered = ['Nom', 'Prenom', 'Annee', 'Code'];
  const none = matchFields(['', '', ''], offered);
  assert.deepEqual(none.fields.map(f => f.shown), [true, false, false]);
  const one = matchFields(['Nom', '', ''], offered);
  assert.deepEqual(one.fields.map(f => f.shown), [true, true, false]);
  assert.deepEqual(one.fields[1].offered, ['Prenom', 'Annee', 'Code']);
  const three = matchFields(['Nom', 'Prenom', 'Annee'], offered);
  assert.deepEqual(three.kept, ['Nom', 'Prenom', 'Annee']);
  assert.deepEqual(three.fields.map(f => f.shown), [true, true, true]);
  assert.deepEqual(three.fields[2].offered, ['Annee', 'Code']);
  assert.equal(three.fields.length, 3, 'trois colonnes au plus');
});

test('plusieurs colonnes : la suite s\'arrête au premier champ sans choix valable', () => {
  const offered = ['Nom', 'Prenom', 'Annee'];
  assert.deepEqual(matchFields(['', 'Prenom', 'Annee'], offered).kept, [], '« Ne pas rattacher » en tête : plus rien');
  assert.deepEqual(matchFields(['Nom', '', 'Annee'], offered).kept, ['Nom']);
  assert.deepEqual(matchFields(['Nom', 'Nom', 'Annee'], offered).kept, ['Nom'], 'une colonne ne sert qu\'une fois');
  const lost = matchFields(['Nom', 'Code', 'Annee'], offered);
  assert.deepEqual(lost.kept, ['Nom'], 'la deuxième ne reçoit plus rien : elle part, la troisième avec elle');
  assert.deepEqual(lost.lost, ['Code']);
  assert.deepEqual(lost.fields.map(f => [f.shown, f.value]), [[true, 'Nom'], [true, ''], [false, '']]);
});
