// Table dégelée dont la marque est restée négative (le nom d'une colonne est revenu à la main : Grist ne recalcule pas une formule
// de déclenchement pour un renommage) : le rattrapage la rend positive, et ce qui a changé pendant l'attente repart. Ce Grist en
// mémoire ne calcule aucune formule : le texte du lot et sa marque sont écrits à la main, comme Grist les aurait laissés.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPORT_COL, KIND, LOT_COL, MISSING_COL, TABLE_COL, TYPE_COL } from '../../js/engine/logic/common.js';
import { saveChosenExport } from '../../js/engine/source/export.js';
import { catchUp } from '../../js/engine/source/resend.js';
import { syncRows, writeSync } from '../../js/engine/source/synchro.js';
import { fakePair } from './engine-fake.mjs';
import { engineAs } from './engine-wire.mjs';

const FROZEN = '{"lignes": [], "total": 0, "absentes": ["Ville"]}';
const THAWED = '{"lignes": [], "total": 0}';

test('rattrapage : la marque négative d\'une table qui attend est gardée, celle d\'une table dégelée redevient positive', async (t) => {
  const { world, source } = fakePair('thaw', { contacts: false });
  source.addTable('Fiches', [{ id: 'Nom', type: 'Text' }, { id: 'Ville', type: 'Text' }], [{ Nom: 'Alice', Ville: 'Lyon' }]);
  source.addTable('Autres', [{ id: 'Nom', type: 'Text' }], [{ Nom: 'Bob' }]);
  engineAs(world)(source);
  const saved = await saveChosenExport({ name: 'Fiches', selection: [{ table: 'Fiches', columns: ['Nom', 'Ville'], filter: null }, { table: 'Autres', columns: ['Nom'], filter: null }] });
  const lot = async table => (await syncRows()).find(r => r[EXPORT_COL] === saved.id && r[TYPE_COL] === KIND.lot && r[TABLE_COL] === table);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const later = () => { clock += 61000; };

  // La table attend encore (une colonne lue manque) : sa marque garde l'heure de la première saisie faite pendant l'attente.
  await writeSync([(await lot('Fiches')).id], { [LOT_COL]: FROZEN, [MISSING_COL]: -1000 });
  await catchUp();
  assert.equal((await lot('Fiches'))[MISSING_COL], -1000, 'rien ne repart tant que la table attend');

  // Dégelée (le nom est revenu), marque restée négative : elle redevient positive, et le passage la traite comme toute marque
  // (ici, sans destinataire, elle est effacée : un destinataire ajouté reçoit tout).
  later();
  await writeSync([(await lot('Fiches')).id], { [LOT_COL]: THAWED });
  let told = 0;
  await catchUp(() => { told += 1; });
  assert.equal((await lot('Fiches'))[MISSING_COL], 0, 'la marque n\'est plus négative : le rattrapage l\'a prise');
  assert.equal(told, 1, 'l\'écran est prévenu');

  // Une table gelée et une dégelée dans le même export : seule la seconde change.
  later();
  await writeSync([(await lot('Fiches')).id], { [LOT_COL]: FROZEN, [MISSING_COL]: -2000 });
  await writeSync([(await lot('Autres')).id], { [LOT_COL]: THAWED, [MISSING_COL]: -3000 });
  await catchUp();
  assert.equal((await lot('Fiches'))[MISSING_COL], -2000);
  assert.equal((await lot('Autres'))[MISSING_COL], 0);

  // Les lots (de grosses cellules) ne sont relus qu'une fois par minute : une marque négative vue trop tôt attend le passage suivant.
  await writeSync([(await lot('Autres')).id], { [MISSING_COL]: -4000 });
  await catchUp();
  assert.equal((await lot('Autres'))[MISSING_COL], -4000, 'pas relu dans la minute');
  later();
  await catchUp();
  assert.equal((await lot('Autres'))[MISSING_COL], 0);
});
