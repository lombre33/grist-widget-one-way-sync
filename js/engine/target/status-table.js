// Table d'état des réceptions (voir logic/status-table.js) : créée sur demande, jamais d'office ; tenue d'accord avec les
// réceptions par les pages ouvertes ; retirée sur demande. Grist la calcule seul : rien ici ne tourne pour la tenir à jour.
import { apply, fetchRows, readSchema, t, withLock } from '../port.js';
import { receivedJournals } from '../logic/received.js';
import {
  STATUS_HIDDEN, formulaActions, ownsStatus, rowActions, settleActions, statusColumns, statusReceptions, statusTableId,
} from '../logic/status-table.js';
import { hideColumn, removeTechnicalTables } from '../pages.js';

const LOCK = 'gristsync-status-table';

// Libellés et états, dans la langue de la personne qui crée la table (ils sont écrits dans le document).
const texts = () => ({
  name: t('status.col.reception'), tables: t('status.col.tables'), state: t('status.col.state'), count: t('status.col.waiting'),
  arrival: t('status.col.arrival'), copy: t('status.col.copy'), ok: t('status.ok'), waiting: t('status.waiting'), lost: t('status.lost'),
});

// 'none' : pas de table d'état ; 'own' : celle du widget ; 'foreign' : une table de ce nom faite à la main (jamais reprise).
export function statusKind(schema) {
  const columns = schema.columns(statusTableId());
  if (!columns) return 'none';
  return ownsStatus(columns) ? 'own' : 'foreign';
}

// Met la table d'accord avec les réceptions : une ligne par réception, et les formules des comptes qui nomment leurs journaux.
// Sans la table, rien. Rend vrai si quelque chose a été écrit.
async function settle(schema) {
  const id = statusTableId();
  if (statusKind(schema) !== 'own') return false;
  const receptions = statusReceptions(receivedJournals(schema));
  const formulas = formulaActions(id, schema.columns(id), receptions.map(r => r.journal));
  if (formulas.length) await apply(formulas);
  const rows = rowActions(id, await fetchRows(id), receptions);
  if (rows.length) await apply(rows);
  return formulas.length + rows.length > 0;
}
export const syncStatusTable = schema => (statusKind(schema) === 'own' ? withLock(LOCK, async () => settle(await readSchema())) : Promise.resolve(false));

// Crée la table d'état et sa page (celle que Grist donne à toute table neuve, renommée), sans ses colonnes techniques. Rend
// `{ created }` (faux : elle existait, elle est seulement remise d'accord). Lève `statusTableForeign` si une table de ce nom
// n'est pas celle du widget. Créer une table demande le droit de structure : sinon, le refus de Grist.
export async function createStatusTable() {
  return withLock(LOCK, async () => {
    const id = statusTableId();
    const before = await readSchema();
    const kind = statusKind(before);
    if (kind === 'foreign') throw new Error('statusTableForeign');
    if (kind === 'none') {
      const journals = statusReceptions(receivedJournals(before)).map(r => r.journal);
      const [info] = await fetchRows('_grist_DocInfo');
      const format = { date: t('status.format.date'), time: t('status.format.time') };
      await apply([['AddTable', id, statusColumns(journals, { texts: texts(), zone: (info && info.timezone) || 'UTC', format })]]);
      const schema = await readSchema();
      await apply(settleActions(schema.columns(id)));
      for (const column of STATUS_HIDDEN) await hideColumn(id, column);
      const view = schema.table(id).primaryViewId;
      if (view) await apply([['UpdateRecord', '_grist_Views', view, { name: t('status.page') }]]);
    }
    await settle(await readSchema());
    return { created: kind === 'none' };
  });
}

// Retire la table d'état et sa page. Une table de ce nom qui n'est pas celle du widget reste.
export async function removeStatusTable() {
  return withLock(LOCK, async () => {
    if (statusKind(await readSchema()) !== 'own') return false;
    await removeTechnicalTables([statusTableId()]);
    return true;
  });
}
