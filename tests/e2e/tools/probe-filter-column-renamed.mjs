// Sonde : la colonne d'un filtre de lignes est renommée dans la SOURCE. Que deviennent les lignes de la CIBLE ?
// Deux filtres : « Ville est l'une de Lyon, Paris » (les lignes sortent-elles toutes du filtre ?) et « Ville n'est pas l'une de
// Lyon, Paris » (les lignes retenues par le filtre partent-elles ?). Un relevé à lire, sans assertion.
// Usage : PORT=8720 node tests/e2e/tools/probe-filter-column-renamed.mjs        (ONLY=dedans ou ONLY=dehors pour un seul filtre)
import { createHarness, log, sleep } from '../harness.mjs';
import { columnsOf, makeRow } from '../data.mjs';

const h = await createHarness({ port: Number(process.env.PORT || 8720) });
const { records, count, applyActions, waitFor } = h;
const ROWS = 16; // 8 villes, deux lignes par ville : Lyon et Paris = 4 lignes
const flat = text => String(text || '').replace(/\s+/g, ' ').slice(0, 700);
const settle = async (p, n, label, ms = 60000) => waitFor(async () => (await count(p.dst.doc, p.dest)) === n, label, ms, 2000).then(() => 'oui', () => 'NON');
const byCity = async (p) => {
  const rows = await records(p.dst.doc, p.dest);
  const key = Object.keys(rows[0] || {}).find(k => k === 'Ville' || k === 'Commune') || 'Ville';
  return `${rows.length} lignes (${[...new Set(rows.map(r => r[key]))].sort().join(', ') || 'aucune'})`;
};

async function run(name, op, expected) {
  const p = await h.pair({ name: `Filtre ${name}`, table: 'Contacts', columns: columnsOf(8), rows: ROWS, makeRow, send: 'wait' });
  await settle(p, ROWS, 'départ', 90000);
  // Le filtre, écrit comme le widget l'écrit (ligne « filtre » de Synchro).
  const spec = { mode: 'all', conds: [{ id: 'Ville', source: 'Text', visible: '', op, values: ['lyon', 'paris'], labels: ['Lyon', 'Paris'] }] };
  await applyActions(p.src.doc, [['AddRecord', 'Synchro', null, { Synchro_Export: p.exportId, Synchro_Table: 'Contacts', Synchro_Type: 'filtre', Synchro_Colonnes: JSON.stringify(spec), Synchro_Renvoi: '' }]]);
  log(`[${name}] filtre posé (${op}) : la CIBLE arrive à ${expected} lignes ? ${await settle(p, expected, 'filtre')} ; CIBLE : ${await byCity(p)}`);
  const track = async () => (await records(p.src.doc, 'Synchro')).filter(r => r.Synchro_Type === 'suivi').map(r => String(r.Synchro_Ids).split(':')[0]).join(',');
  log(`[${name}] clés suivies par la SOURCE avant : ${await track()}`);
  await applyActions(p.src.doc, [['RenameColumn', 'Contacts', 'Ville', 'Commune']]);
  await sleep(4000);
  log(`[${name}] colonne du filtre renommée (Ville devient Commune) ; clés suivies par la SOURCE après : ${await track()}`);
  // Une modification ordinaire, pour que la SOURCE ait de quoi envoyer.
  const [first] = await records(p.src.doc, 'Contacts');
  await applyActions(p.src.doc, [['UpdateRecord', 'Contacts', first.id, { Email: `apres-${name}@x.fr` }]]);
  await sleep(45000);
  log(`[${name}] 45 s après : CIBLE : ${await byCity(p)} ; clés suivies : ${await track()}`);
  log(`[${name}] carte CIBLE : ${flat(await p.dv.text().catch(() => ''))}`);
  await p.sv.openTab(p.src.url, 'Envoyer', 20000).catch(() => {});
  await sleep(15000);
  log(`[${name}] page SOURCE ouverte 15 s : carte SOURCE : ${flat(await p.sv.text().catch(() => ''))}`);
  await sleep(45000);
  log(`[${name}] 45 s plus tard : CIBLE : ${await byCity(p)} ; clés suivies : ${await track()}`);
}

const only = process.env.ONLY;
if (!only || only === 'dedans') await run('dedans', 'in', 4).catch(e => log(`dedans : ${e.message}`));
if (!only || only === 'dehors') await run('dehors', 'notin', 12).catch(e => log(`dehors : ${e.message}`));
await h.close();
