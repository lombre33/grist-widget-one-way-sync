// CIBLE : les colonnes d'une table reçue, avant sa recopie. Celles qui manquent sont créées, puis ce que la SOURCE envoie avec
// elles est décidé dans l'ordre : listes de choix et formats, Références, mise en forme, descriptions, ordre de la page, formules.
import { ARCHIVE_COL, isBlank, nowS } from '../logic/common.js';
import { currentRows, destColumns, hasSchema } from '../logic/journal.js';
import { copyColumns, destRefs, droppedColumns, receivedColumns } from '../logic/consolidation.js';
import { decideLinks, linkActions, planLinks, textFill, unlinkActions } from '../logic/links.js';
import { acknowledged, structureChanges } from '../logic/structure.js';
import { addDestColumnsActions, missingColumns, optionActions, restyleOptionActions, valueChoiceActions } from '../logic/received.js';
import { apply, fetchRows, readSchema, t } from '../port.js';
import { formulaColumns } from './formulas.js';
import { styleColumns } from './style.js';
import { describeColumns } from './describe.js';
import { layoutColumns } from './layout.js';

// Colonnes d'une table reçue, avant sa recopie : celles qui arrivent (voir receivedColumns),
// celles effacées ici (notées ; l'Échange les recrée, comme avant : la destination repart vers
// l'autre document), et celles qui manquent à la destination, ajoutées tout de suite. Rend
// l'entrée à jour (correspondance, colonnes effacées, numéros des colonnes, Références décidées),
// les colonnes recopiées, leurs types, les colonnes de pièces jointes et celles qui sont des
// Références vers une table reçue (`links`, voir linkColumns).
export async function prepareColumns(ctx, noted, tableRows) {
  const base = await addColumns(ctx, noted, tableRows);
  const { received, dropped, made, own } = base;
  await refreshColumnOptions(ctx, base, tableRows);
  const { linked, laid, formulas } = await decideColumns(ctx, base, tableRows);
  const structure = ctx.exchange ? null : structureChanges({ ...laid, own }, {
    held: received.held, all: received.all, described: hasSchema(tableRows), here: ctx.schema.columns(received.entry.dest),
  });
  // Un clic sur « Appliquer » : les avis sont vus (voir acknowledged), et les colonnes créées à l'instant se remplissent.
  const ack = ctx.approve ? acknowledged(laid, structure) : laid.ack;
  const entry = {
    ...laid, ...(ack ? { ack } : {}), sends: received.sends.length ? received.sends : undefined, ...(received.doc ? { sourceDoc: received.doc } : {}),
    refs: destRefs(ctx.schema, received.entry.dest), dropped: dropped.length ? dropped.map(([, to]) => to) : undefined,
  };
  const copyCols = copyColumns(received.sent.map(c => c.id), ctx.schema.columns(entry.dest), entry.map);
  const types = Object.fromEntries(received.sent.map(c => [c.id, c.type]));
  const created = ctx.approve ? made.map(id => ({ from: id, to: (received.entry.map || {})[id] || id })) : [];
  return {
    entry, dropped, copyCols, types, formulas, structure: ctx.approve ? null : structure, created,
    fileCols: copyCols.filter(([from]) => types[from] === 'Attachments'), links: linked.specs, relinkable: linked.text,
  };
}

// Les colonnes qui arrivent, celles effacées ici et celles qui manquent à la destination, ajoutées tout de suite.
async function addColumns(ctx, noted, tableRows) {
  // La réception demande l'accord (`ask`) : les colonnes arrivées après coup attendent un clic (voir structure.js).
  const received = receivedColumns(noted, tableRows, ctx.schema, ctx.allowedFor(noted.dest), Math.floor(nowS()), { hold: ctx.ask && !ctx.approve, aliases: ctx.aliasesFor(noted.dest) });
  const dropped = ctx.exchange ? [] : droppedColumns(received.entry, received.sent, ctx.schema.columns(received.entry.dest).map(c => c.colId));
  const kept = received.sent.filter(c => !dropped.some(([from]) => from === c.id));
  const added = [...addDestColumnsActions(ctx.schema, received.entry.dest, kept, received.entry.map), ...archiveColumn(ctx, received.entry.dest)];
  const made = missingColumns(ctx.schema, received.entry.dest, kept, received.entry.map);
  const own = received.entry.own && made.length ? [...new Set([...received.entry.own, ...made])] : received.entry.own;
  if (added.length) {
    await apply(added);
    ctx.schema = await readSchema();
  }
  return { received, dropped, kept, made, own };
}

// Choix ajoutés à la SOURCE, format d'une colonne créée avant l'arrivée de sa description ; ou, sur
// demande (« Reprendre la mise en forme »), le style de chaque colonne reçue remis sur celui de la SOURCE.
async function refreshColumnOptions(ctx, { received, kept, own }, tableRows) {
  const again = ctx.restyle || {}; // « Reprendre depuis la SOURCE » : les éléments à reprendre ({ style, notes, table, formulas })
  const options = (again.style ? restyleOptionActions : optionActions)(ctx.schema, { ...received.entry, own }, kept);
  if (options.length) {
    await apply(options);
    ctx.schema = await readSchema();
  }
  // Pas de liste envoyée (export filtré) : les choix sont les valeurs reçues.
  const values = valueChoiceActions(ctx.schema, { ...received.entry, own }, kept, () => currentRows(tableRows));
  if (values.length) {
    await apply(values);
    ctx.schema = await readSchema();
  }
}

// Ce que la SOURCE décide pour les colonnes reçues, dans l'ordre : références, mise en forme, descriptions, ordre de la page, formules.
async function decideColumns(ctx, { received, kept, own }, tableRows) {
  const again = ctx.restyle || {};
  const linked = await linkColumns(ctx, { ...received.entry, own }, kept, tableRows, { relink: Boolean(again.links) });
  // Règles de mise en forme conditionnelle de la SOURCE (reconstruites, jamais copiées), et sa langue.
  const styled = await styleColumns(ctx, linked.entry, kept, { replace: Boolean(again.style) });
  // Descriptions des colonnes et de la table, envoyées par la SOURCE si l'export les porte.
  const described = await describeColumns(ctx, styled, destColumns(kept), { tableNote: received.tableNote, replace: Boolean(again.notes), replaceTable: Boolean(again.table) });
  // Ordre et colonnes cachées de la page de la table (voir layout.js) : décidés une fois pour les colonnes créées ici, puis sur « Reprendre depuis la SOURCE ».
  const laid = await layoutColumns(ctx, described, destColumns(kept), { replace: Boolean(again.layout) });
  // Formules de colonne : lues à chaque passage (la carte les montre), posées seulement sur « Reprendre depuis la SOURCE ».
  const formulas = await formulaColumns(ctx, laid, kept, { replace: Boolean(again.formulas) });
  return { linked, laid, formulas };
}

// Références conservées (voir links.js) : une colonne que la SOURCE envoie comme Référence ou Liste de références
// vers une autre table de l'export, créée ici en texte et encore vide, devient une Référence (une Liste de références)
// vers la table reçue (affichant la même colonne). Une colonne déjà remplie reste du texte ; dans les deux cas le sort
// est noté (`linked`) et la destination n'est plus relue pour cela. Jamais en Échange (les colonnes y vont dans les
// deux sens, par nom). Rend l'entrée à jour, les colonnes qui sont des Références (`specs`) et celles qui sont restées
// du texte (`text`, que « Refaire les références » convertit sur demande : `relink` les convertit toutes, remplies
// comprises, et leurs cellules reprennent la SOURCE). Une colonne dont la SOURCE ne garde plus le lien redevient du texte.
async function linkColumns(ctx, noted, sent, tableRows, { relink = false } = {}) {
  if (ctx.exchange) return { entry: noted, specs: [], text: [] };
  const plan = planLinks(ctx.schema, noted, sent, ctx.dests, { relink });
  let entry = noted;
  if (plan.undo.length) {
    await apply(unlinkActions(entry.dest, plan.undo));
    await apply(textFill({ journalRows: tableRows, destRows: await fetchRows(entry.dest), specs: plan.undo, destTable: entry.dest }));
    ctx.schema = await readSchema();
    entry = { ...entry, linked: (entry.linked || []).filter(id => !plan.undo.some(s => s.from === id)) };
  }
  if (!plan.todo.length) return { entry, specs: plan.ready, text: plan.text };
  const destRows = await fetchRows(entry.dest);
  const { convert, decided } = decideLinks(plan.todo, to => destRows.every(r => isBlank(r[to])), { all: relink });
  if (convert.length) {
    await apply(convert.flatMap(spec => linkActions(entry.dest, spec)));
    ctx.schema = await readSchema();
  }
  return {
    entry: { ...entry, linked: [...new Set([...(entry.linked || []), ...decided])] },
    specs: [...plan.ready, ...convert.map(spec => (relink ? { ...spec, relink: true } : spec))],
    text: [...plan.text, ...plan.todo.filter(spec => !convert.includes(spec))],
  };
}

// Réception en archive : la case des lignes parties de la SOURCE, ajoutée à la destination qui ne
// l'a pas (aussi quand l'option est choisie après coup).
const archiveColumn = (ctx, dest) => (ctx.archive && !ctx.schema.columns(dest).some(c => c.colId === ARCHIVE_COL)
  ? [['AddVisibleColumn', dest, ARCHIVE_COL, { type: 'Bool', label: t('recv.archive.col'), isFormula: false }]] : []);
