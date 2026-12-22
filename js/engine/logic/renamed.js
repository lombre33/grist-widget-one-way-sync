// CIBLE : colonne renommée dans la SOURCE (voir renames.js pour la part de la SOURCE). La description signée des colonnes dit,
// pour une colonne renommée, les noms qu'elle a portés (`was`, le plus récent d'abord). La CIBLE s'en sert deux fois : l'entrée
// de la table reçue suit le nouveau nom sans rien créer (la colonne d'ici garde le sien), et les versions du journal d'avant le
// renommage se lisent sous le nouveau nom. Logique pure : rien n'est lu ni écrit ici.
import { isSafeId } from './common.js';

// Noms d'avant gardés par colonne.
export const WAS_MAX = 5;

// Noms d'avant que dit une colonne envoyée, tels qu'on peut s'y fier : des identifiants, au plus WAS_MAX, jamais le sien.
export const wasOf = ({ id, was }) => (Array.isArray(was) ? [...new Set(was.filter(old => isSafeId(old) && old !== id))].slice(0, WAS_MAX) : []);

// Colonnes de l'entrée d'une table reçue que la SOURCE a renommées : { ancien nom: nouveau }, quand l'entrée connaît l'ancien,
// pas le nouveau, et que l'ancien n'est plus envoyé (`sent` : colonnes envoyées, avec `was`).
export function sourceRenames(entry, sent) {
  const known = new Set([...(entry.columns || []).map(c => c.id), ...Object.keys(entry.map || {})]);
  const sentIds = new Set(sent.map(c => c.id));
  const found = new Map();
  for (const column of sent) {
    if (known.has(column.id)) continue;
    const old = wasOf(column).find(id => known.has(id) && !sentIds.has(id) && !found.has(id));
    if (old) found.set(old, column.id);
  }
  return found;
}

const RENAMED_KEPT = 10;

// L'entrée d'une table reçue, ses colonnes renommées à la SOURCE suivies : la colonne arrive dans la même colonne d'ici, qui
// garde son nom (`map`), et ce que l'entrée note par colonne envoyée (colonnes créées ici, décisions déjà prises) la suit.
// `renamedCols` garde les derniers renommages suivis, pour l'historique ({ from, to, col, at }). Inchangée sans renommage.
export function followSourceRenames(entry, sent, at = 0) {
  const found = sourceRenames(entry, sent);
  if (!found.size) return entry;
  const to = id => found.get(id) || id;
  const was = entry.map || {};
  const map = Object.fromEntries([...new Set([...(entry.columns || []).map(c => c.id), ...Object.keys(was)])]
    .filter(id => found.has(id) || was[id]).map(id => [to(id), was[id] || id]));
  const labels = new Map(sent.map(c => [c.id, c.label]));
  const list = ids => (Array.isArray(ids) ? [...new Set(ids.map(to))] : ids);
  const ack = Array.isArray(entry.ack) ? entry.ack.filter(key => ![...found.keys()].some(old => key === `gone:${old}` || key.startsWith(`type:${old}:`))) : entry.ack;
  return {
    ...entry, map, ack,
    columns: (entry.columns || []).map(c => (found.has(c.id) ? { ...c, id: to(c.id), ...(typeof labels.get(to(c.id)) === 'string' ? { label: labels.get(to(c.id)) } : {}) } : c)),
    own: list(entry.own), linked: list(entry.linked), styled: list(entry.styled), described: list(entry.described), laid: list(entry.laid),
    renamedCols: [...(entry.renamedCols || []), ...[...found].map(([from, id]) => ({ from, to: id, col: map[id], at }))].slice(-RENAMED_KEPT),
  };
}

// Sous quel nom lire les versions d'avant un renommage : { ancien nom: nouveau }, d'après les colonnes envoyées. Un ancien
// nom que porte aujourd'hui une autre colonne envoyée n'est pas repris.
export function columnAliases(sent) {
  const sentIds = new Set(sent.map(c => c.id));
  const aliases = {};
  for (const column of sent) for (const old of wasOf(column)) if (!sentIds.has(old) && !Object.hasOwn(aliases, old)) aliases[old] = column.id;
  return aliases;
}
