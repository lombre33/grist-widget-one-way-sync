// Onglet « Recevoir » : l'historique d'une réception, sur sa carte.
import { REFUSED, STATES } from '../engine/logic/journal.js';
import { updateJournalNote } from '../engine/target/journals.js';
import { consolidateAll, state, tableKey } from '../engine/target/loop.js';
import { cancelButton, el, icon, off, openModal, pickField, run } from '../ui.js';
import { LANG, t } from '../i18n.js';
import { STATE_ICON, changeHead, keepOpen, miniGrid, opened, valuesRow } from './values.js';

const HISTORY_MAX = 20;

// Historique : lignes changées depuis la visite précédente, par table de destination : compteurs
// par état (ajoutées, modifiées, supprimées, et colonnes ajoutées par la SOURCE), puis les plus
// récentes (HISTORY_MAX par table), numérotées comme dans la table et nommées par la colonne
// choisie pour chaque table. Chacune s'ouvre au clic sur son avant et son après. Tout est replié
// par défaut.

const COUNTED = [...STATES, 'colonne', 'renom', REFUSED];

function stateCounts(items) {
  return el('span', { class: 'history-counts' }, COUNTED.map((st) => {
    const n = items.filter(c => c.state === st).length;
    return n ? el('span', { class: `chg chg-${st}` }, icon(STATE_ICON[st]), t(`recv.history.n.${st}`, { n })) : null;
  }));
}

function when(at) {
  const date = new Date(at * 1000);
  const today = date.toDateString() === new Date().toDateString();
  return today ? date.toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function historyRow(c, types, id) {
  const gone = c.state === 'suppression';
  const label = c.state === 'colonne' ? t('recv.history.colLabel', { col: c.label }) : c.state === 'renom' ? t('recv.history.renamed', c.rename) : c.label;
  const line = [
    changeHead({ ...c, label }, c.n ? t(gone ? 'recv.history.rowGone' : 'recv.history.row', { n: c.n }) : null),
    el('time', { class: 'chg-time', datetime: new Date(c.at * 1000).toISOString() }, when(c.at))];
  const rowClass = `chg-row chg-${c.state}`;
  if (!c.detail) return el('li', { class: `chg-item chg-${c.state}` }, el('div', { class: rowClass }, line));
  const { cols, before, after } = c.detail;
  // Un refus montre ce qui est gardé ici et ce qui était proposé.
  const heading = kind => (c.state === REFUSED ? t(`recv.review.${kind === 'before' ? 'here' : 'proposed'}`) : t(`recv.history.${kind}`));
  const values = (kind, list) => list && valuesRow(kind, heading(kind), list, i => types[cols[i][0]]);
  return el('li', { class: `chg-item chg-${c.state}` }, el('details', { open: opened.has(id), ontoggle: keepOpen(id) },
    el('summary', { class: rowClass }, line),
    miniGrid(['', ...cols.map(([, to]) => to)], [values('before', before), values('after', after)])));
}

const historyTable = ({ id, dest, items, types }) => (items.length ? el('section', { class: 'history-table' },
  el('div', { class: 'history-head' }, el('strong', {}, dest), stateCounts(items)),
  el('ul', { class: 'history-rows' }, items.slice(0, HISTORY_MAX).map(c => historyRow(c, types, `${id}|${c.key}|${c.at}`))),
  items.length > HISTORY_MAX ? el('p', { class: 'muted small' }, t('recv.history.more', { n: items.length - HISTORY_MAX })) : null) : null);

export function history(group) {
  const tables = group.note.tables.map((tb) => {
    const result = state.results.get(tableKey(group.journal, tb.table)) || {};
    // Une colonne ajoutée par la SOURCE prend place parmi les lignes, à son heure.
    const columns = (result.added || []).map(a => ({ at: a.at, key: `col:${a.col}`, state: 'colonne', label: a.col, n: null, detail: null }));
    // Une colonne que la SOURCE a renommée aussi : elle arrive toujours dans la même colonne d'ici.
    const renamed = (result.renamed || []).map(a => ({ at: a.at, key: `ren:${a.to}`, state: 'renom', label: a.col, rename: { col: a.col, from: a.from, to: a.to }, n: null, detail: null }));
    const items = [...columns, ...renamed, ...(result.recent || [])].sort((x, y) => y.at - x.at);
    return { id: tableKey(group.journal, tb.table), dest: tb.dest, items, types: result.types || {} };
  });
  const all = tables.flatMap(tb => tb.items);
  if (!all.length) return el('p', { class: 'muted small' }, t('recv.history.none'));
  return el('details', { class: 'history', open: opened.has(group.journal), ontoggle: keepOpen(group.journal) },
    el('summary', {}, el('span', { class: 'history-title' }, t(state.lastVisit ? 'recv.history.since' : 'recv.history.last')), stateCounts(all)),
    tables.map(historyTable),
    el('button', { class: 'btn btn-small btn-link', type: 'button', ...off(state.readOnly ? t('why.readOnly') : ''), onclick: () => labelDialog(group) }, t('recv.label.change')));
}

// Colonne qui nomme les lignes dans l'historique, par table reçue (notée dans le journal).
function labelDialog(group) {
  const pickers = group.note.tables.map((entry) => {
    const result = state.results.get(tableKey(group.journal, entry.table)) || {};
    const cols = result.labelCols || [];
    return { entry, field: pickField({ items: cols.map(c => ({ value: c, label: c })), value: result.labelCol || cols[0], label: entry.dest }) };
  });
  const report = el('div', { class: 'report' });
  const save = async (m) => {
    await updateJournalNote(group.journal, note => ({
      ...note, tables: note.tables.map(tb => ({ ...tb, label: (pickers.find(p => p.entry.table === tb.table) || {}).field.value() })),
    }));
    m.close();
    state.results.clear();
    await consolidateAll();
  };
  const chosen = () => JSON.stringify(pickers.map(p => p.field.value()));
  const initial = chosen();
  const saveHere = m => run(null, report, () => save(m));
  openModal({
    title: t('recv.label.title'), width: 400,
    body: [el('p', { class: 'small' }, t('recv.label.help')), ...pickers.map(p => el('div', { class: 'dest-row' }, el('span', {}, p.entry.dest), p.field)), report],
    guard: { save: saveHere, changed: () => chosen() !== initial },
    buttons: [cancelButton(), { label: t('common.save'), kind: 'btn-primary', onClick: saveHere }],
  });
}
