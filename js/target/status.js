// Table d'état des réceptions (voir engine/target/status-table.js) : une ligne des Réglages, « Pour ce document », propose de la
// créer, dit qu'elle existe, et permet de la retirer. Grist la calcule seul, page du widget fermée : elle dit hors du widget si
// tout ce qui est arrivé est recopié. Jamais créée d'office : c'est une table de plus, que toute personne qui lit le document voit.
import { createStatusTable, removeStatusTable, statusKind, syncStatusTable } from '../engine/target/status-table.js';
import { statusReceptions, statusTableId } from '../engine/logic/status-table.js';
import { receivedJournals } from '../engine/logic/received.js';
import { t } from '../i18n.js';
import { isReadOnly, readSchema } from '../grist.js';
import { confirmDialog, el, message, run, smallButton } from '../ui.js';

// Tient la table d'accord avec les réceptions (lignes, formules) : à l'affichage complet de l'onglet seulement. Un refus de Grist
// (personne sans droit de structure) n'empêche rien : la ligne d'une réception neuve attend le passage d'une personne qui l'a.
export const keepStatusTable = schema => syncStatusTable(schema).catch((e) => { console.warn(e); return false; });

async function create() {
  const table = statusTableId();
  const details = [t('status.create.rows'), t('status.create.meaning'), t('status.create.where', { table })];
  const asked = { title: t('status.create.title'), body: t('status.create.what', { table, page: t('status.page') }), details };
  if (!(await confirmDialog({ ...asked, confirmLabel: t('status.action.create'), kind: 'btn-primary' }))) return null;
  await createStatusTable();
  return message('ok', t('status.created', { table, page: t('status.page') }));
}

async function remove() {
  const table = statusTableId();
  if (!(await confirmDialog({ title: t('status.remove.title'), body: t('status.remove.body', { table }), confirmLabel: t('status.action.remove') }))) return null;
  await removeStatusTable();
  return message('ok', t('status.removed', { table }));
}

// Pourquoi la table ne peut pas être créée ici : lecture seule, ou aucune réception alimentée par un webhook à suivre.
const whyNot = schema => (isReadOnly() ? t('why.readOnly') : statusReceptions(receivedJournals(schema)).length ? '' : t('status.none.why'));

// La ligne des Réglages : le nom, puis le bouton qui crée la table ou la retire. Le document est relu à l'ouverture et après
// chaque geste ; ce que le geste a fait se lit juste dessous. Rien si le document ne se lit pas (widget hors de Grist, accès
// refusé) ni si une table de ce nom n'est pas celle du widget.
export function statusRow() {
  const out = el('div', { class: 'out' });
  const row = el('div', { class: 'set-row', hidden: true }, el('span', { class: 'set-name' }, t('status.name')));
  const act = action => e => run(e.currentTarget, out, async () => {
    const done = await action();
    if (!done) return;
    await draw();
    out.replaceChildren(done);
  });
  async function draw() {
    const schema = await readSchema();
    const kind = statusKind(schema);
    row.hidden = kind === 'foreign';
    row.dataset.statusTable = kind;
    if (kind === 'own') {
      row.replaceChildren(el('span', { class: 'set-name', title: t('status.there', { table: statusTableId() }) }, t('status.name')),
        smallButton(t('status.action.remove'), 'trash', act(remove), { disabled: isReadOnly(), title: isReadOnly() ? t('why.readOnly') : null }));
      return;
    }
    const why = whyNot(schema);
    row.replaceChildren(el('span', { class: 'set-name' }, t('status.name')),
      smallButton(t('status.action.create'), 'plus', act(create), { disabled: Boolean(why), title: why || t('status.offer') }));
  }
  draw().catch(e => console.warn(e));
  return [row, out];
}
