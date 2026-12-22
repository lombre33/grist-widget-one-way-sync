// Table d'état des réceptions (voir engine/target/status-table.js) : une ligne en bas de l'onglet Recevoir propose de la créer,
// dit qu'elle existe, et permet de la retirer. Grist la calcule seul, page du widget fermée : elle dit hors du widget si tout ce
// qui est arrivé est recopié. Jamais créée d'office : c'est une table de plus, que toute personne qui lit le document voit.
import { createStatusTable, removeStatusTable, statusKind, syncStatusTable } from '../engine/target/status-table.js';
import { statusReceptions, statusTableId } from '../engine/logic/status-table.js';
import { receivedJournals } from '../engine/logic/received.js';
import { t } from '../i18n.js';
import { confirmDialog, el, message, run, smallButton } from '../ui.js';

// Tient la table d'accord avec les réceptions (lignes, formules) : à l'affichage complet de l'onglet seulement. Un refus de Grist
// (personne sans droit de structure) n'empêche rien : la ligne d'une réception neuve attend le passage d'une personne qui l'a.
export const keepStatusTable = schema => syncStatusTable(schema).catch((e) => { console.warn(e); return false; });

async function create(rerender, flash) {
  const table = statusTableId();
  const body = [
    el('p', {}, t('status.create.what', { table, page: t('status.page') })),
    el('p', {}, t('status.create.meaning')),
    el('p', {}, t('status.create.where', { table })),
    el('p', { class: 'muted small' }, t('status.create.readers')),
  ];
  if (!(await confirmDialog({ title: t('status.create.title'), body, confirmLabel: t('status.action.create'), kind: 'btn-primary' }))) return;
  await createStatusTable();
  flash(message('ok', t('status.created', { table, page: t('status.page') })));
  await rerender();
}

async function remove(rerender, flash) {
  const table = statusTableId();
  if (!(await confirmDialog({ title: t('status.remove.title'), body: t('status.remove.body', { table }), confirmLabel: t('status.action.remove') }))) return;
  await removeStatusTable();
  flash(message('ok', t('status.removed', { table })));
  await rerender();
}

// La ligne de l'onglet. Rien pour un lecteur, sans réception alimentée par un webhook, ni si une table de ce nom n'est pas celle
// du widget. `out` : où dire une erreur ; `flash` : avis gardé une minute sur l'onglet.
export function statusLine(schema, { readOnly, out, rerender, flash }) {
  const kind = statusKind(schema);
  if (readOnly || kind === 'foreign') return null;
  const act = action => e => run(e.currentTarget, out(), () => action(rerender, flash));
  if (kind === 'own') {
    return el('p', { class: 'muted small status-line', 'data-status-table': 'own' }, t('status.there', { table: statusTableId() }), ' ',
      smallButton(t('status.action.remove'), 'trash', act(remove)));
  }
  if (!statusReceptions(receivedJournals(schema)).length) return null;
  return el('p', { class: 'muted small status-line', 'data-status-table': 'none' }, t('status.offer'), ' ',
    smallButton(t('status.action.create'), 'plus', act(create)));
}
