// Mesure du coût de la table d'état (0.32.0) pour le document qui reçoit : le temps d'une arrivée dans un journal de N lignes
// (une ligne ajoutée, pas encore recopiée) puis de sa recopie (la ligne marquée), sans la table d'état, puis avec elle.
// Les formules sont celles du moteur (statusColumns, settleActions), posées par l'API : aucun widget n'est ouvert.
// Usage : ROWS=5000 node tests/e2e/tools/probe-status-cost.mjs        (tests/e2e/.env.json : le Grist d'essai)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STATUS, settleActions, statusColumns, statusTableId } from '../../../js/engine/logic/status-table.js';

const env = JSON.parse(readFileSync(fileURLToPath(new URL('../.env.json', import.meta.url)), 'utf8'));
const ROWS = Number(process.env.ROWS || 5000);
const JOURNAL = 'Journal_Mesure';
const base = `${env.grist}/o/${env.team}/api`;
async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${env.apiKey}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path} : ${res.status} ${await res.text()}`);
  return res.json();
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const [workspace] = await api('GET', '/orgs/current/workspaces');
const doc = await api('POST', `/workspaces/${workspace.id}/docs`, { name: `Coût de la table d'état (${ROWS})` });
const apply = actions => api('POST', `/docs/${doc}/apply`, actions);
const records = async table => (await api('GET', `/docs/${doc}/tables/${table}/records`)).records.map(r => ({ id: r.id, ...r.fields }));

await apply([['AddTable', JOURNAL, [{ id: 'Sync_Applique', type: 'Bool' }, { id: 'Synchro_Type', type: 'Text' }, { id: 'Synchro_Lot', type: 'Text' }]]]);
const lot = JSON.stringify({ lignes: Array.from({ length: 5 }, (_, i) => ({ id_sync: `cle-${i}`, Nom: `Nom ${i}`, Ville: 'Lyon' })), total: 5 });
for (let n = 0; n < ROWS; n += 2500) {
  const size = Math.min(2500, ROWS - n);
  await apply([['BulkAddRecord', JOURNAL, Array(size).fill(null), { Sync_Applique: Array(size).fill(true), Synchro_Type: Array(size).fill(''), Synchro_Lot: Array(size).fill('') }]]);
}
console.log(`journal : ${(await records(JOURNAL)).length} lignes`);

async function measure(label) {
  const arrive = [];
  const copy = [];
  for (let i = 0; i < 15; i++) {
    let t0 = performance.now();
    const { retValues } = await apply([['AddRecord', JOURNAL, null, { Sync_Applique: false, Synchro_Type: 'lot', Synchro_Lot: lot }]]);
    arrive.push(performance.now() - t0);
    await sleep(200);
    t0 = performance.now();
    await apply([['UpdateRecord', JOURNAL, retValues[0], { Sync_Applique: true, Synchro_Type: '' }]]);
    copy.push(performance.now() - t0);
    await sleep(200);
  }
  const mid = list => Math.round([...list].sort((a, b) => a - b)[7]);
  console.log(`${label} : arrivée ${mid(arrive)} ms, recopie ${mid(copy)} ms (médianes de 15)`);
}

await measure('sans la table d\'état');
const texts = { name: 'Réception', tables: 'Tables', state: 'État', count: 'En attente', arrival: 'Dernier envoi arrivé', copy: 'Dernière recopie', ok: 'À jour', waiting: 'En attente de recopie', lost: 'Journal introuvable' };
const table = statusTableId();
await apply([['AddTable', table, statusColumns([JOURNAL], { texts })]]);
const tableRef = (await records('_grist_Tables')).find(tb => tb.tableId === table).id;
const columns = (await records('_grist_Tables_column')).filter(c => c.parentId === tableRef);
await apply([...settleActions(columns), ['AddRecord', table, null, { [STATUS.name]: 'Mesure', [STATUS.tables]: 'Contacts', [STATUS.journal]: JOURNAL }]]);
await measure('avec la table d\'état');
const [row] = await records(table);
console.log(`ligne d'état : ${row[STATUS.state]}, en attente ${row[STATUS.waiting]}, dernier envoi ${row[STATUS.arrival]}, dernière recopie ${row[STATUS.copy]}`);
await measure('avec la table d\'état (seconde série)');
await api('DELETE', `/docs/${doc}`);
