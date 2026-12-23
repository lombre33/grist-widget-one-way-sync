// Sonde : l'API REST des webhooks est injoignable depuis le navigateur. Retour d'Antoine sur DINUM (11 décembre 2026, après avoir
// supprimé le document CIBLE d'une synchro) : `GET …/o/docs/api/docs/<id>/webhooks?auth=…` bloquée en CORS, une fois sans code d'état,
// une fois avec un 302 sans en-tête `Access-Control-Allow-Origin` (une redirection de ce qui est devant Grist : le code de Grist 1.7.23
// n'a aucune redirection sur `/api/docs`). L'onglet Envoyer n'était plus qu'une ligne d'erreur, sans bouton ni issue.
// Ce que la sonde rejoue (la requête est coupée dans le navigateur, comme le fait un 302 sans CORS : le widget lit alors une `TypeError`) :
//   1. webhooks injoignables : l'onglet Envoyer montre le panneau « Cet onglet ne peut pas se charger » (requête nommée, jamais le jeton),
//      ses consignes pour agir dans Grist, de quoi lire le code d'état, et « Réessayer maintenant » ;
//   2. le bouton, tant que c'est coupé : le panneau revient ;
//   3. « Débloquer la file d'envoi » (Antoine, 11 décembre : « il faudrait que le widget puisse faire ces manips » ; il avait effacé le
//      webhook dans Grist mais pas la file d'attente) : après confirmation, `DELETE /webhooks/queue` part (aucune liste de webhooks
//      nécessaire), le renvoi ne peut pas être préparé tant que la liste est coupée et le panneau le dit, sans rien taire ;
//   4. la liste revient : l'onglet se charge seul (vérification automatique, ramenée à 3 s ici), sans clic ni rechargement.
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

  // Le geste de la personne dans Grist, fait par le widget : la file du document est vidée sans lire la liste des webhooks.
  const queueCalls = [];
  p.sv.page.on('request', r => { if (r.method() === 'DELETE' && /\/webhooks\/queue(\?|$)/.test(r.url())) queueCalls.push(r.url().replace(/auth=[^&]+/, 'auth=…')); });
  await p.sv.button('Débloquer la file d’envoi').click();
  await p.sv.dialog().getByText(/Tous les envois en attente de ce document sont abandonnés/).waitFor({ timeout: 15000 });
  await p.sv.dialogButton('Annuler').click();
  assert.equal(queueCalls.length, 0, 'Annuler ne vide rien');
  await p.sv.button('Débloquer la file d’envoi').click();
  await p.sv.dialogButton('Débloquer la file').click();
  await p.sv.widget().locator('[data-queue-result]').getByText(/File d’envoi vidée à/).waitFor({ timeout: 60000 });
  const result = (await p.sv.widget().locator('[data-queue-result]').innerText()).replace(/\s+/g, ' ');
  log(`Après le bouton : ${result}`);
  assert.equal(queueCalls.length, 1, `une seule requête pour vider la file : ${queueCalls.join(' | ')}`);
  assert.ok(/n’a pas pu être préparé/.test(result), 'le renvoi non préparé (liste coupée) est dit, pas tu');
  assert.ok(await panel.isVisible(), 'le panneau reste (la liste est toujours coupée)');
  console.log('ATTENDU : confirmation, une requête DELETE /webhooks/queue, renvoi non préparé dit, panneau gardé … OUI');

  // L'essai automatique relit la liste : il le dit, puis, la liste revenue, l'onglet se charge seul.
  await p.sv.widget().locator('[data-unreachable-status]').getByText(/Dernier essai à/).waitFor({ timeout: 30000 });
  console.log('ATTENDU : l’essai automatique dit l’heure du dernier essai … OUI');
  blocked = false;
  await p.sv.widget().getByText('1 destinataire').first().waitFor({ timeout: 60000 });
  assert.equal(await panel.count(), 0, 'le panneau a disparu');
  console.log('ATTENDU : la liste revient, l’onglet Envoyer se charge seul (carte de l’export visible) … OUI');

  // Cas heureux : seule la lecture de la liste est coupée ; dès que la file est vidée elle revient, le renvoi est donc préparé
  // (`markServedToResend`), l'onglet se charge et l'historique de l'export garde l'événement « file vidée, tout est renvoyé ».
  blocked = true;
  queueCalls.length = 0;
  p.sv.page.on('request', r => { if (r.method() === 'DELETE' && /\/webhooks\/queue(\?|$)/.test(r.url())) blocked = false; });
  await p.sv.openTab(p.src.url, 'Envoyer');
  await panel.waitFor({ timeout: 60000 });
  await p.sv.button('Débloquer la file d’envoi').click();
  await p.sv.dialogButton('Débloquer la file').click();
  await p.sv.widget().getByText('1 destinataire').first().waitFor({ timeout: 60000 });
  assert.equal(queueCalls.length, 1, 'une seule requête pour vider la file');
  const history = (await p.sv.widget().locator('body').evaluate(node => node.textContent)).replace(/\s+/g, ' ');
  assert.ok(/File d’envoi vidée, tout est renvoyé/.test(history), 'l’historique de l’export garde la file vidée et le renvoi préparé');
  console.log('ATTENDU : liste revenue après le vidage : renvoi préparé (historique), l’onglet se charge … OUI');
  assert.deepEqual(h.problems, [], `aucune erreur du widget en console : ${h.problems.join(' | ')}`);
} finally {
  await h.close();
}
