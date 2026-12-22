// Colonne renommée dans la SOURCE, suivie jusqu'à la CIBLE.
// Les formules de Synchro lisent les colonnes par leur nom : une colonne envoyée renommée partait vide, et une colonne de
// filtre renommée faussait toutes les conditions (un filtre « est l'une de » ne gardait plus rien, un filtre « n'est pas »
// laissait tout passer). Quatre pièces :
//  - la SOURCE garde, par export, le numéro Grist de chaque colonne de ses tables (`refs` de l'entrée de l'export, note SOURCE) :
//    un numéro connu qui porte un autre nom est un renommage (`renamePlan`). Grist redonne le numéro d'une colonne supprimée
//    à la prochaine colonne créée (vérifié, 1.7.23) : le numéro seul ne suffit donc pas. Le témoin est la liste des colonnes
//    que suit MajLe (`recalcDeps`) : Grist y garde le numéro d'une colonne renommée et en retire celui d'une colonne
//    supprimée (vérifié). Sans témoin (table de résumé, liste déjà refaite par une page d'avant), la colonne est tenue pour
//    supprimée : elle quitte l'export, jamais une colonne que personne n'a choisie ne part à sa place ;
//  - la page d'un propriétaire remet l'export d'accord (`repairedSelection`) : la colonne part sous son nouveau nom et dit
//    ceux qu'elle a portés (`was`, dans la description signée des colonnes, voir `withWas`) ; une colonne supprimée quitte
//    l'export ; un filtre suit sa colonne renommée, et n'est jamais desserré : s'il lit une colonne supprimée, la table attend ;
//  - en attendant ce passage, les formules ne font rien partir d'une table dont une colonne lue manque (voir formulas.js) ;
//  - la CIBLE lit `was` : la colonne arrive dans la même colonne d'ici, qui garde son nom, et les versions d'avant le
//    renommage se lisent sous le nouveau nom (voir renamed.js).
// Ce fichier est la part de la SOURCE.
import { ORDER_COL, isSafeId } from './common.js';
import { WAS_MAX } from './renamed.js';
import { filterColumns } from './filters.js';
import { exportableColumns } from './exports.js';
import { refKey } from './links.js';

const targetOf = source => (/^Ref(?:List)?:(\w+)$/.exec(source || '') || [])[1] || '';

// Numéro Grist de chaque colonne des tables `tables` ([{ table }]) qui existent : { table: { nom: numéro } }.
export const columnRefs = (schema, tables) => Object.fromEntries(tables.filter(tb => schema.has(tb.table))
  .map(tb => [tb.table, Object.fromEntries(schema.columns(tb.table).filter(c => !c.colId.startsWith('gristHelper_')).map(c => [c.colId, c.id]))]));

// La colonne qu'affichait une Référence (`visible`, dans la table visée) n'existe plus : la formule ne lit plus son texte.
function staleShown(schema, { source, visible }) {
  const target = targetOf(source);
  return Boolean(visible && target && schema.has(target) && !schema.columns(target).some(c => c.colId === visible));
}

// Numéros des colonnes que suit MajLe dans une table (son `recalcDeps`) : le témoin d'un renommage.
function watchedRefs(columns) {
  const deps = (columns.find(c => c.colId === ORDER_COL) || {}).recalcDeps;
  return new Set(Array.isArray(deps) ? deps.filter(Number.isInteger) : []);
}

// Ce que des renommages et des suppressions de colonnes ont défait dans les tables d'un export ([{ table, columns, filter }]),
// d'après les numéros notés (`refs`) : par table touchée, `renamed` ({ ancien nom: nouveau }, colonnes envoyées ou lues par le
// filtre), `dropped` (colonnes envoyées qui n'existent plus), `lost` (colonnes du filtre qui n'existent plus) et `shown`
// (colonnes Référence, envoyées ou du filtre, dont la colonne affichée n'existe plus). Un nom qui existe encore désigne
// toujours la même colonne (une colonne supprimée puis recréée sous le même nom est la même pour l'export, comme avant).
export function renamePlan(schema, tables, refs = {}) {
  return tables.filter(tb => schema.has(tb.table)).flatMap(({ table, columns, filter }) => {
    const here = schema.columns(table);
    const names = new Set(here.map(c => c.colId));
    const byRef = new Map(here.map(c => [c.id, c.colId]));
    const watched = watchedRefs(here);
    const noted = refs[table] || {};
    const now = id => (names.has(id) ? id : (watched.has(noted[id]) && byRef.get(noted[id])) || null);
    const sent = columns.map(c => c.id);
    const read = filterColumns(filter);
    const renamed = Object.fromEntries([...new Set([...sent, ...read])].filter(id => !names.has(id) && now(id)).map(id => [id, now(id)]));
    const dropped = sent.filter(id => !now(id));
    const lost = read.filter(id => !now(id));
    const conds = (filter && Array.isArray(filter.conds) ? filter.conds : []).filter(c => c && now(c.id));
    const shown = [...new Set([...columns.filter(c => now(c.id)), ...conds].filter(c => staleShown(schema, c)).map(c => c.id))];
    return Object.keys(renamed).length || dropped.length || lost.length || shown.length ? [{ table, renamed, dropped, lost, shown }] : [];
  });
}

// Tables que le plan laisse en attente : leur filtre lit une colonne qui n'existe plus (`lost`), ou toutes leurs colonnes
// envoyées ont disparu (`empty`). Rien n'en part tant que la personne n'a pas revu l'export (« Modifier »).
export function stuckTables(tables, plan) {
  return plan.map(({ table, dropped, lost }) => {
    const sent = ((tables.find(tb => tb.table === table) || {}).columns || []).length;
    return { table, lost, dropped, empty: sent > 0 && dropped.length >= sent };
  }).filter(s => s.lost.length || s.empty);
}

// Y a-t-il quelque chose à enregistrer seul ? Un export dont une table n'a plus aucune de ses colonnes attend la personne
// (enregistrer la laisserait sans colonne). Un filtre qui a perdu sa colonne n'est jamais desserré : sa table reste en
// attente, mais ce qui se répare ailleurs dans l'export l'est.
export function repairable(tables, plan) {
  if (stuckTables(tables, plan).some(s => s.empty)) return false;
  return plan.some(p => Object.keys(p.renamed).length || p.dropped.length || p.shown.length);
}

// Le filtre d'une table, ses colonnes renommées suivies et la colonne affichée d'une Référence relue ; inchangé s'il n'a rien à suivre.
function repairedFilter(schema, table, filter, renamed) {
  if (!filter || typeof filter !== 'object') return filter || null;
  // Filtre d'avant la 0.11 ({ id, value }) : seule sa colonne se suit.
  if (!Array.isArray(filter.conds)) return renamed[filter.id] ? { ...filter, id: renamed[filter.id] } : filter;
  const here = new Map((schema.columns(table) || []).map(c => [c.colId, c]));
  return { ...filter, conds: filter.conds.map((cond) => {
    const id = renamed[cond.id] || cond.id;
    const column = here.get(id);
    return { ...cond, id, ...(column && staleShown(schema, cond) ? { visible: column.visible || '' } : {}) };
  }) };
}

// Ce qui enregistre l'export réparé (voir saveChosenExport) : `selection` (les colonnes sous leur nom d'aujourd'hui, sans
// celles qui n'existent plus ; le filtre suivi), `renames` ({ table: { ancien: nouveau } }, pour `was`) et `links` (les
// colonnes qui gardaient leur lien, sous leur nom d'aujourd'hui). Une table dont toutes les colonnes ont disparu garde les
// siennes : elle attend (voir stuckTables).
export function repairedSelection(schema, tables, plan) {
  const byTable = new Map(plan.map(p => [p.table, p]));
  const renames = Object.fromEntries(plan.filter(p => Object.keys(p.renamed).length).map(p => [p.table, p.renamed]));
  const selection = tables.map(({ table, columns, filter }) => {
    const { renamed = {}, dropped = [] } = byTable.get(table) || {};
    const kept = columns.map(c => c.id).filter(id => !dropped.includes(id));
    const ids = [...new Set((kept.length ? kept : columns.map(c => c.id)).map(id => renamed[id] || id))];
    return { table, columns: ids, filter: repairedFilter(schema, table, filter, renamed) };
  });
  const links = new Set(tables.flatMap(({ table, columns }) => columns.filter(c => c.link)
    .map(c => refKey(table, ((byTable.get(table) || {}).renamed || {})[c.id] || c.id))));
  return { selection, renames, links };
}

// Les colonnes d'un export enregistré (`tables`) disent les noms qu'elles ont portés : ceux que disait déjà l'export
// d'avant (`before`), et celui que ce passage vient de suivre (`renames` : { table: { ancien: nouveau } }).
export function withWas(tables, before = [], renames = {}) {
  return tables.map((tb) => {
    const prev = new Map(((before.find(b => b.table === tb.table) || {}).columns || []).map(c => [c.id, c]));
    const from = new Map(Object.entries(renames[tb.table] || {}).map(([old, id]) => [id, old]));
    const sent = new Set(tb.columns.map(c => c.id));
    return { ...tb, columns: tb.columns.map((c) => {
      const old = from.get(c.id);
      const said = old ? [old, ...((prev.get(old) || {}).was || [])] : (prev.get(c.id) || {}).was || [];
      const was = [...new Set(said)].filter(id => isSafeId(id) && id !== c.id && !sent.has(id)).slice(0, WAS_MAX);
      const { was: dropped, ...rest } = c;
      return was.length ? { ...rest, was } : rest;
    }) };
  });
}

// Export de retour d'un Échange (colonnes d'ici, chacune avec son nom chez l'autre, `as`) : colonnes d'ici renommées depuis
// l'export enregistré (`before`), { table: { ancien: nouveau } }. Le nom chez l'autre ne change pas avec un renommage d'ici :
// c'est lui qui les rapproche. Donné à withWas : l'autre document relit alors sous le nouveau nom ce qui est parti avant.
export function returnRenames(tables, before = []) {
  const renames = {};
  for (const tb of tables) {
    const old = new Map(((before.find(b => b.table === tb.table) || {}).columns || []).filter(c => c.as).map(c => [c.as, c.id]));
    const ids = new Set(tb.columns.map(c => c.id));
    for (const c of tb.columns.filter(col => col.as && old.has(col.as))) {
      const was = old.get(c.as);
      if (was !== c.id && !ids.has(was)) (renames[tb.table] ||= {})[was] = c.id;
    }
  }
  return renames;
}

// Colonnes arrivées depuis l'enregistrement, pour le suivi des colonnes nouvelles (voir new-columns.js) : une colonne dont
// le numéro était déjà connu sous un autre nom n'est pas nouvelle. Rend les noms à tenir pour connus.
export function renamedKnown(schema, table, refs = {}) {
  const noted = new Set(Object.values(refs[table] || {}));
  return (schema.columns(table) || []).filter(c => noted.has(c.id)).map(c => c.colId);
}

// Les numéros à noter pour un export : ceux des colonnes connues (`known` : { table: [noms] }, voir new-columns.js), envoyées
// ou lues par le filtre ; ceux de toutes les colonnes d'une table que `known` ne cite pas (Échange, export d'avant le suivi).
// Une colonne ni connue ni envoyée reste « nouvelle » : son numéro n'est pas noté.
export function notedRefs(schema, tables, known = {}) {
  const all = columnRefs(schema, tables);
  return Object.fromEntries(tables.filter(tb => all[tb.table]).map(({ table, columns, filter }) => {
    if (!Array.isArray((known || {})[table])) return [table, all[table]];
    const kept = new Set([...known[table], ...columns.map(c => c.id), ...filterColumns(filter)]);
    return [table, Object.fromEntries(Object.entries(all[table]).filter(([id]) => kept.has(id)))];
  }));
}

// Les colonnes connues d'un export après une réparation : celles d'avant, sous leur nom d'aujourd'hui (une colonne non envoyée
// renommée reste connue ; une colonne envoyée tenue pour supprimée ne l'est plus, et celle qui porterait aujourd'hui son numéro
// redevient « nouvelle » : la personne décide). Une table sans référence garde la règle ordinaire (toutes ses colonnes envoyables).
export function repairedKnown(schema, tables, plan, known = {}, refs = {}) {
  const byTable = new Map(plan.map(p => [p.table, p]));
  return Object.fromEntries(tables.filter(tb => schema.has(tb.table)).map(({ table, columns }) => {
    const exportable = exportableColumns(schema.columns(table)).map(c => c.id);
    if (!Array.isArray((known || {})[table])) return [table, exportable];
    const { renamed = {}, dropped = [] } = byTable.get(table) || {};
    const names = new Set(schema.columns(table).map(c => c.colId));
    const byRef = new Map(schema.columns(table).map(c => [c.id, c.colId]));
    const noted = refs[table] || {};
    const sent = new Set(columns.map(c => c.id));
    const now = id => (names.has(id) ? id : renamed[id] || (sent.has(id) || dropped.includes(id) ? null : byRef.get(noted[id]) || null));
    return [table, [...new Set(known[table].map(now).filter(id => id && exportable.includes(id)))]];
  }));
}
