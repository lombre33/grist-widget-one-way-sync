// Sonde : l'API REST des webhooks est injoignable depuis le navigateur. Retour d'Antoine sur DINUM (11 décembre 2026, après avoir
// supprimé le document CIBLE d'une synchro) : `GET …/o/docs/api/docs/<id>/webhooks?auth=…` bloquée en CORS, une fois sans code d'état,
// une fois avec un 302 sans en-tête `Access-Control-Allow-Origin` (une redirection de ce qui est devant Grist : le code de Grist 1.7.23
// n'a aucune redirection sur `/api/docs`). L'onglet Envoyer n'était plus qu'une ligne d'erreur, sans bouton ni issue.
// Ce que la sonde rejoue (la requête est coupée dans le navigateur, comme le fait un 302 sans CORS : le widget lit alors une `TypeError`) :
//   1. webhooks injoignables : l'onglet Envoyer montre le panneau « Cet onglet ne peut pas se charger » (requête nommée, jamais le jeton),
//      ses consignes pour agir dans Grist, de quoi lire le code d'état, et « Réessayer maintenant » ;
//   2. le bouton, tant que c'est coupé : le panneau revient ;
//   3. la liste revient : l'onglet se charge seul (vérification automatique, ramenée à 3 s ici), sans clic ni rechargement.
// Usage : tests/e2e/start-grist.sh, puis `PORT=8753 node tests/e2e/tools/probe-webhooks-unreachable.mjs` (`SHOTS=<dossier>` : une capture).
import assert from 'node:assert/strict';
import { createHarness, log } from '../harness.mjs';
import { columnsOf, makeRow } from '../data.mjs';

const h = await createHarness({
  port: Number(process.env.PORT || 8753),
  patches: { '/js/main.js': text => text.replace('const AUTO_RETRY_MS = 20000', 'const AUTO_RETRY_MS = 3000').replace('const RETRY_MS = 3000', 'const RETRY_MS = 500') },
});
try {
  const p = await h.pair({ name: 'Sonde webhooks injoignables', table: 'Contacts', columns: columnsOf(8), rows: 5, makeRow, send: 'wait' });
  await h.waitFor(async () => (await h.count(p.dst.doc, p.dest)) === 5, 'départ', 90000, 2000);

  let blocked = true;
  await p.sv.page.context().route(/\/api\/docs\/[^/]+\/webhooks\?/, route => (blocked ? route.abort('failed') : route.continue()));

  await p.sv.openTab(p.src.url, 'Envoyer');
  const panel = p.sv.widget().locator('[data-unreachable="send"]');
  await panel.waitFor({ timeout: 60000 });
  const said = (await panel.innerText()).replace(/\s+/g, ' ');
  log(`Le widget dit : ${said.slice(0, 700)}`);
  assert.ok(/Cet onglet ne peut pas se charger/.test(said), 'titre du panneau');
  assert.ok(/« GET \/webhooks »/.test(said), 'la requête qui a échoué est nommée');
  assert.ok(/Gérer les points d’ancrage Web/.test(said), 'consignes pour agir dans Grist');
  const everything = (await panel.evaluate(node => node.textContent)).replace(/\s+/g, ' ');
  assert.ok(/302/.test(everything) && /Location/.test(everything), 'consigne de lecture du code d’état pour l’administrateur (repliée)');
  assert.ok(!said.includes('auth=') && !/eyJ/.test(said), 'ni jeton ni adresse dans le texte');
  assert.ok(await p.sv.button('Réessayer maintenant').isVisible(), 'bouton pour réessayer');
  console.log('ATTENDU : panneau avec requête nommée, consignes Grist, code d’état, bouton … OUI');
  if (process.env.SHOTS) await p.sv.page.screenshot({ path: `${process.env.SHOTS}/webhooks-injoignables.png` });

  await p.sv.button('Réessayer maintenant').click();
  await panel.waitFor({ timeout: 60000 });
  console.log('ATTENDU : toujours coupé, le panneau revient après le bouton … OUI');

  // L'essai automatique relit la liste : il le dit, puis, la liste revenue, l'onglet se charge seul.
  await p.sv.widget().locator('[data-unreachable-status]').getByText(/Dernier essai à/).waitFor({ timeout: 30000 });
  console.log('ATTENDU : l’essai automatique dit l’heure du dernier essai … OUI');
  blocked = false;
  await p.sv.widget().getByText('1 destinataire').first().waitFor({ timeout: 60000 });
  assert.equal(await panel.count(), 0, 'le panneau a disparu');
  console.log('ATTENDU : la liste revient, l’onglet Envoyer se charge seul (carte de l’export visible) … OUI');
  assert.deepEqual(h.problems, [], `aucune erreur du widget en console : ${h.problems.join(' | ')}`);
} finally {
  await h.close();
}
