// Onglet « Recevoir » : valeurs en petit tableau, comme dans une vue Grist (retouches, changements à valider, historique), et ce
// qui reste ouvert d'un dessin à l'autre de l'onglet.
import { isBlank } from '../engine/logic/common.js';
import { REFUSED } from '../engine/logic/journal.js';
import { fileList } from '../engine/logic/files.js';
import { SHOWN } from '../engine/logic/report.js';
import { el, icon } from '../ui.js';
import { LANG, t } from '../i18n.js';

// Historiques et lignes d'historique ouverts : repliés par défaut, ils le restent d'un dessin à
// l'autre de l'onglet (un passage qui change quelque chose le redessine).
export const opened = new Set();
export const keepOpen = id => e => (e.currentTarget.open ? opened.add(id) : opened.delete(id));

export const STATE_ICON = { ajout: 'plus', modif: 'edit', suppression: 'minus', colonne: 'column', renom: 'column', [REFUSED]: 'refuse' };

// Texte d'une valeur reçue ou lue dans la destination : liste de choix, date, case à cocher,
// pièces jointes (noms des fichiers reçus, ou nombre de fichiers ici).
function cellText(value, type = '') {
  if (type === 'Attachments' && Array.isArray(value)) return filesText(value);
  if (Array.isArray(value)) return value[0] === 'L' ? value.slice(1).join(', ') : JSON.stringify(value);
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
  if (typeof value === 'number' && /^Date/.test(type)) return dateCell(value, type);
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
}

// Pièces jointes : noms des fichiers reçus, ou nombre de fichiers ici.
function filesText(value) {
  const files = fileList(value);
  return files.length ? files.map(file => file.name).join(', ') : t('recv.files.count', { n: value.length - (value[0] === 'L' ? 1 : 0) });
}

// Date (en UTC, comme Grist la garde) ou date et heure dans le fuseau de la colonne ; un fuseau
// inconnu donne la valeur brute.
function dateCell(value, type) {
  const zone = type.startsWith('DateTime:') ? type.slice(9) : 'UTC';
  try {
    const date = new Date(value * 1000);
    return type.startsWith('DateTime') ? date.toLocaleString(LANG, { timeZone: zone }) : date.toLocaleDateString(LANG, { timeZone: 'UTC' });
  } catch (e) {
    return String(value);
  }
}

const cell = (value, type, kind = '') => {
  if (isBlank(value)) return el('td', { class: `${kind} mg-blank` }, t('common.blank'));
  const text = cellText(value, type);
  return el('td', { class: kind, title: text }, text);
};

// Valeurs d'une ligne avant ou après un changement (`kind`), sous l'intitulé `heading`.
export const valuesRow = (kind, heading, values, typesOf) => el('tr', { class: `mg-${kind}` }, el('th', { scope: 'row' }, heading),
  values.map((v, i) => cell(v, typesOf(i))));

// Tête d'un changement (historique, changement à valider) : numéro de ligne, icône, nom, état.
export const changeHead = ({ n, state: change, label }, nTitle = null) => [
  el('span', { class: 'chg-n', title: nTitle }, n ? String(n) : ''),
  el('span', { class: 'chg-dot', title: t(`recv.history.${change}`) }, icon(STATE_ICON[change])),
  el('span', { class: 'chg-label' }, label || '—'),
  el('span', { class: 'chg-state' }, t(`recv.history.${change}`))];

export const miniGrid = (head, rows) => el('div', { class: 'mini-grid-wrap' }, el('table', { class: 'mini-grid' },
  el('thead', {}, el('tr', {}, head.map(h => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows)));

// Écarts en petit tableau (retouches faites ici, écarts laissés par un refus), une ligne de tableau
// par cellule, SHOWN au plus. `lines` : [{ n, label, cells: [[colonne reçue, colonne d'ici,
// valeur d'ici, autre valeur]] }], ou une phrase (`said`) pour une ligne entière, ou pour une
// colonne entière (`col`). Rend le tableau et ce qu'il montre : lignes de tableau (`rows`) et
// lignes d'écart (`lines`), pour dire combien restent.
export function diffGrid(lines, { types = {}, labelCol = '', otherHead }) {
  const said = (text, span) => el('td', { class: 'mg-here', colspan: String(span) }, text);
  const head = l => [el('td', { class: 'mg-n' }, l.n ? String(l.n) : ''), el('td', { title: l.label }, l.label)];
  const all = lines.flatMap((l, i) => {
    if (l.col) return [[i, el('tr', {}, el('td', {}), el('td', {}), el('td', {}, l.col), said(l.said, 2))]];
    if (l.said) return [[i, el('tr', {}, head(l), said(l.said, 3))]];
    return l.cells.map(([from, to, here, other]) => [i, el('tr', {}, head(l), el('td', {}, to), cell(here, types[from], 'mg-here'), cell(other, types[from], 'mg-source'))]);
  });
  const shown = all.slice(0, SHOWN);
  const columns = [t('recv.drift.row'), labelCol, t('recv.drift.col'), t('recv.drift.here'), otherHead];
  return { grid: miniGrid(columns, shown.map(([, tr]) => tr)), rows: shown.length, lines: new Set(shown.map(([i]) => i)).size };
}

export const more = n => (n > 0 ? el('p', { class: 'small' }, t('recv.history.more', { n })) : null);

// Détail replié, qui reste ouvert d'un dessin à l'autre comme l'historique.
export const fold = (id, summary, content) => el('details', { class: 'fold', open: opened.has(id), ontoggle: keepOpen(id) }, el('summary', {}, summary), content);
