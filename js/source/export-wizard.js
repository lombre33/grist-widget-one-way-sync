// SOURCE : assistant d'export, en deux étapes (Tables, Contenu). Crée l'export, ou le modifie (`exp`) : ajouter ou retirer des
// tables, changer les colonnes ou le nom vaut pour tous ses destinataires. Le nom se donne en bas de la seconde étape, déjà rempli.
import { isUserTable } from '../engine/logic/common.js';
import { ownsSync } from '../engine/logic/strays.js';
import { elementCounts, exportableColumns, isFileColumn, unsentColumns } from '../engine/logic/exports.js';
import { noteSent } from '../engine/logic/descriptions.js';
import { formulasOffered } from '../engine/logic/column-formulas.js';
import { layoutSent } from '../engine/logic/layout.js';
import { refKey, refOf } from '../engine/logic/links.js';
import { REFUSALS, RULES, exchangeRules } from '../engine/logic/consolidation.js';
import { missingSyncColumns } from '../engine/logic/formulas.js';
import { STATES } from '../engine/logic/journal.js';
import { fetchRows, readSchema } from '../grist.js';
import { finishEdit, saveChosenExport } from '../engine/source/export.js';
import { receivedDests } from '../engine/logic/received.js';
import { recipientWizard } from './recipient-wizard.js';
import { progressTo } from './flow.js';
import { backButton, cancelButton, checkList, closeButtons, confirmDialog, el, laterButton, lockBox, message, openWizard, pickField, run, withHelp } from '../ui.js';
import { filterEditor, filterSummary } from './filter-editor.js';
import { columnLabel, togglePart } from './export-parts.js';
import { linkSection, offersOf, pulledColumns } from './export-links.js';
import { roleGuide } from '../guide.js';
import { stepHelp } from '../tutorial.js';
import { t, typeName } from '../i18n.js';

const cancel = cancelButton();
const DONE = 2; // après les deux étapes : l'écran de fin
const NAMES_SHOWN = 4; // noms cités dans la ligne d'une table, avant « … »

// `onClose` : appelé à la fermeture (l'onglet se redessine). Échap et la croix demandent quoi faire de ce qui a été changé :
// un export modifié peut s'enregistrer tel quel sans passer par les étapes qui restent (`quickSave`) ; un export qu'on crée
// n'a rien d'enregistré, on peut seulement l'abandonner.
export function exportWizard(exp, onClose) {
  const ctx = {
    exp, onClose,
    chosen: exp ? exp.tables.map(tb => tb.table) : [],
    selected: new Map(exp ? exp.tables.map(tb => [tb.table, tb.columns.map(c => c.id)]) : []), // table -> colonnes cochées
    filters: new Map(exp ? exp.tables.map(tb => [tb.table, tb.filter]) : []), // table -> filtre de lignes, ou null
    choices: new Map(), // colonne Référence (refKey) -> garder son lien ? (choix fait dans cette fenêtre)
    extras: new Map(), // table ajoutée pour un lien -> colonnes cochées en plus de celle que le lien affiche (choix « Choisir les colonnes »)
    pulls: new Map(), // table ajoutée pour un lien -> ce qu'elle envoie : 'shown' (d'emblée), 'all' ou 'pick' (voir pull.js)
    saved: savedLinks(exp), // refKey -> la colonne de l'export enregistré gardait son lien
  };
  ctx.wizard = openWizard({
    title: exp ? t('send.edit.title', { name: exp.name }) : t('send.new'),
    steps: ['send.step.tables', 'send.step.content'].map(k => t(k)),
    onClose,
    guard: { save: exp ? () => quickSave(ctx) : null },
    place: 'source',
  });
  ctx.wizard.start(() => showTables(ctx));
}

// Les liens de l'export enregistré, colonne par colonne (voir linkOffers). Rien pour un nouvel export ni un Échange.
const savedLinks = exp => (exp && !exp.echange
  ? new Map(exp.tables.flatMap(tb => tb.columns.filter(c => refOf(c)).map(c => [refKey(tb.table, c.id), Boolean(c.link)]))) : null);

// 1. Tables de l'export. Une table introuvable (renommée, effacée) en sort.
async function showTables(ctx) {
  const schema = await readSchema();
  // Les tables de résumé de Grist s'envoient aussi (voir summary.js), sauf dans un Échange : le retour ne pourrait pas s'y recopier.
  const tables = (schema.sourceTableIds || schema.tableIds).filter(isUserTable).filter(id => !(ctx.exp?.echange && schema.summary?.(id)));
  ctx.chosen = ctx.chosen.filter(table => tables.includes(table));
  const report = ctx.report = el('div', { class: 'report' });
  // Sans table cochée, « Continuer » est grisé et dit pourquoi.
  const whyNot = () => (ctx.chosen.length ? '' : t('send.tables.pickFirst'));
  const next = { label: t('common.next'), kind: 'btn-primary', why: whyNot(), onClick: () => run(null, report, () => showContent(ctx)) };
  const list = checkList({
    items: tables.map(id => ({ value: id, label: id, hint: summaryHint(schema, id) })), checked: ctx.chosen, label: t('send.step.tables'),
    onChange: (values) => {
      // Une table cochée ici n'est plus « ajoutée pour un lien » : elle repart de ses colonnes et de son filtre habituels.
      for (const table of values.filter(v => !ctx.chosen.includes(v))) for (const map of [ctx.extras, ctx.pulls, ctx.selected, ctx.filters]) map.delete(table);
      ctx.chosen = values; next.why = whyNot(); ctx.wizard.buttons([cancel, next]);
    },
  });
  ctx.wizard.show(0, [el('p', {}, t(ctx.exp ? 'send.edit.tables' : 'send.tables.help')), list, report, stepHelp(['s-tables']),
    ctx.exp ? null : roleGuide({ you: 'source', current: 0 })], [cancel, next]);
}

// « résumé de Contacts par Ville » à côté d'une table de résumé de Grist, rien pour une autre table.
function summaryHint(schema, table) {
  const summary = schema.summary?.(table);
  return summary ? t('send.tables.summary', { source: summary.source || '?', by: summary.by.join(', ') || '—' }) : undefined;
}

// Quelques noms à la suite, puis « … » s'il y en a d'autres.
const someNames = names => names.slice(0, NAMES_SHOWN).join(', ') + (names.length > NAMES_SHOWN ? ', …' : '');

// La ligne d'une table : ce qui part (colonnes, lignes), ce qui ne part pas, par son nom (colonnes décochées, colonnes que
// Grist ne laisse pas recopier), et ses colonnes Référence (les tables que leurs liens gardés ajoutent, sinon leur nombre).
function tableSummary(ctx, schema, table, { usable, unsent }) {
  const picked = ctx.selected.get(table);
  const rows = filterSummary(ctx.filters.get(table));
  const out = [...usable.filter(c => !picked.includes(c.id)), ...unsent].map(c => c.label);
  const refs = ctx.exp?.echange ? [] : offersOf(ctx, schema).rows.filter(r => r.table === table);
  const kept = [...new Set(refs.filter(r => r.link).map(r => r.target))];
  return [
    picked.length === usable.length ? t('send.columns.all', { n: picked.length }) : t('send.columns.some', { n: picked.length, total: usable.length }),
    rows ? t('send.rows.filtered', { filter: rows }) : t('send.rows.all'),
    out.length ? t('send.sum.out', { cols: someNames(out) }) : '',
    kept.length ? t('send.sum.links', { tables: someNames(kept) }) : refs.length ? t('send.sum.text', { n: refs.length }) : '',
  ].filter(Boolean).join(' · ');
}

// Fiche d'une table à l'étape Contenu : une ligne dit ce qui part et nomme ce qui ne part pas (voir tableSummary) ; deux boutons
// ouvrent le choix des colonnes, avec les colonnes Référence de la table (`refs`, voir export-links.js), et le filtre des lignes.
// Tout est replié à l'ouverture : l'étape tient en une ligne par table. Une colonne Pièces jointes ne part que cochée (ses
// fichiers partent page ouverte, et peuvent peser lourd).
function columnsBlock(ctx, schema, table, relayed) {
  const usable = exportableColumns(schema.columns(table));
  if (!ctx.selected.has(table)) ctx.selected.set(table, usable.filter(c => !isFileColumn(c)).map(c => c.id));
  const files = usable.filter(isFileColumn).map(c => c.label);
  const unsent = unsentColumns(schema.columns(table));
  const summary = el('p', { class: 'small table-sum' });
  const describe = () => { summary.textContent = tableSummary(ctx, schema, table, { usable, unsent }); };
  ctx.describes.push(describe);
  const refs = el('div', { class: 'ref-slot' });
  ctx.refSlots.set(table, refs);
  const columns = el('div', { class: 'form' },
    checkList({ items: usable.map(c => ({ value: c.id, label: columnLabel(c), hint: typeName(c.source), keywords: typeName(c.source) })), wide: true,
      checked: ctx.selected.get(table), label: table, onChange: (values) => { ctx.selected.set(table, values); describe(); if (ctx.refresh) ctx.refresh(); } }),
    files.length ? el('p', { class: 'muted small' }, t('send.columns.files', { cols: files.join(', ') })) : null,
    unsent.length ? message('info', t('send.columns.unsent', { cols: unsent.map(c => `${c.label} · ${typeName(c.type)}`).join(', ') })) : null,
    refs);
  const editor = filterEditor({
    table, columns: usable, current: ctx.filters.get(table), labelOf: columnLabel,
    onChange: (filter) => { ctx.filters.set(table, filter); describe(); },
  });
  return el('div', { class: 'form table-block' }, el('h3', {}, table),
    relayed ? message('info', t('send.columns.relay')) : null,
    schema.summary?.(table) ? message('info', t('send.columns.summary', { by: schema.summary(table).by.join(', ') })) : null, summary,
    el('div', { class: 'block-actions' }, togglePart(columns, t('send.columns.pick'), false), togglePart(editor.node, t('send.rows.pick'), false, editor.load)),
    columns, editor.node);
}

// Case « Envoyer aussi les futures colonnes que j'ajouterai » (voir new-columns.js) : décochée d'emblée, telle que l'export l'est pour un export
// modifié, jamais en Échange. Sans elle, une colonne ajoutée plus tard ne part pas : la carte de l'export le dit, avec un bouton pour l'envoyer.
function autoColsBlock(ctx) {
  if (ctx.exp?.echange) {
    ctx.autoCols = false;
    return null;
  }
  if (ctx.autoCols === undefined) ctx.autoCols = Boolean(ctx.exp?.autoCols);
  const box = el('input', { type: 'checkbox', checked: ctx.autoCols, onchange: () => { ctx.autoCols = box.checked; ctx.tellAdvanced(); } });
  return el('div', { class: 'opts auto-cols' }, withHelp(el('label', { class: 'check' }, box, t('send.autoCols')), t('send.autoCols.help'), t('send.autoCols')));
}

// Ce qui accompagne les données, chaque élément sa case, tout visible (`ctx.elements`) : la mise en forme (voir options.js,
// rules.js, docformat.js : en-têtes, règles conditionnelles simples, monnaie résolue, langue du document, en plus des
// formats que la CIBLE reprend déjà), les descriptions des colonnes et celle de chaque table (voir descriptions.js), l'ordre et
// les colonnes cachées de la page de chaque table (voir layout.js : décochée d'emblée, elle change l'affichage chez le destinataire).
// Chaque case dit combien de colonnes (de tables) sont concernées. Toutes décochées d'emblée pour un nouvel export (ce que la
// personne ne coche pas ne quitte pas le document, y compris les descriptions, qui peuvent porter des notes internes) ; pour un export
// modifié, telles que l'export l'est déjà. Jamais en Échange (les colonnes y vont dans les deux sens). Les formules (voir
// column-formulas.js) ferment la liste : décochées d'emblée, avec un message qui demande si l'on est sûr (c'est du Python qu'un
// destinataire exécutera chez lui), et une pastille qui le dit avant le clic.
const ELEMENTS = [
  ['style', 'send.el.style', 'send.el.style.count'], ['notes', 'send.el.notes', 'send.el.notes.count'],
  ['tableNote', 'send.el.tableNote', 'send.el.tableNote.count'], ['layout', 'send.el.layout', 'send.el.layout.count'],
];
async function elementsBlock(ctx, schema) {
  if (ctx.exp?.echange) {
    ctx.elements = { style: false, notes: false, tableNote: false, layout: false, formulas: false };
    return null;
  }
  if (!ctx.elements) {
    const sent = ctx.exp ? noteSent(ctx.exp.tables.flatMap(tb => tb.columns)) : null;
    ctx.elements = ctx.exp
      ? {
        style: ctx.exp.tables.some(tb => tb.columns.some(c => c.fmt)), notes: sent.notes, tableNote: sent.table,
        layout: layoutSent(ctx.exp.tables.flatMap(tb => tb.columns)), formulas: formulasOffered(ctx.exp.tables.flatMap(tb => tb.columns)),
      }
      : { style: false, notes: false, tableNote: false, layout: false, formulas: false };
  }
  const counts = elementCounts(schema, ctx.chosen, await fetchRows('_grist_Views_section'));
  const boxes = ELEMENTS.map(([key, name, count]) => {
    const box = el('input', { type: 'checkbox', checked: ctx.elements[key], onchange: () => { ctx.elements[key] = box.checked; ctx.tellAdvanced(); } });
    return withHelp(el('label', { class: 'check' }, box, t(name), el('span', { class: 'muted small' }, ` · ${t(count, { n: counts[key] })}`)), t(`${name}.help`), t(name));
  });
  return el('div', { class: 'opts' }, ...boxes, formulasBox(ctx, counts.formulas));
}

// La case des formules : jamais cochée sans que la personne ait lu le message. Rien à envoyer (aucune colonne
// de formule) : grisée, sauf si l'export les envoie déjà (on peut alors la décocher).
function formulasBox(ctx, count) {
  const box = el('input', {
    type: 'checkbox', checked: ctx.elements.formulas,
    onchange: async () => {
      if (box.checked && !(await formulasWarning())) box.checked = false;
      ctx.elements.formulas = box.checked;
      ctx.tellAdvanced();
    },
  });
  const label = el('label', { class: 'check' }, box, t('send.el.formulas'), el('span', { class: 'muted small' }, ` · ${t('send.el.formulas.count', { n: count })}`),
    el('span', { class: 'pill pill-pending badge' }, t('send.el.formulas.badge')));
  return el('div', { class: 'form formulas-box' },
    withHelp(lockBox(label, box, !count && !ctx.elements.formulas ? t('send.el.formulas.none') : ''), t('send.el.formulas.help'), t('send.el.formulas')));
}

// Le message avant d'envoyer des formules : du Python, que seul un propriétaire du document destinataire peut poser, après les
// avoir lues.
const formulasWarning = () => confirmDialog({
  title: t('send.formulas.title'), confirmLabel: t('send.formulas.confirm'), kind: 'btn-primary',
  body: [el('p', {}, t('send.formulas.intro')), el('p', {}, t('send.formulas.own'))],
  details: el('ul', { class: 'small' }, ['run', 'refused', 'initial', 'sandbox', 'slow'].map(k => el('li', {}, t(`send.formulas.${k}`)))),
});

// Une section de l'étape Contenu : un titre, sa phrase, puis ses blocs.
const section = (title, sub, nodes) => el('section', { class: 'sec' },
  el('div', {}, el('h3', { class: 'sec-title' }, t(title)), sub ? el('p', { class: 'sec-sub' }, t(sub)) : null), ...nodes);

// L'introduction de l'étape, avec à droite le lien qui déplie l'aide en images (juste dessous : on la voit s'ouvrir).
function stepIntro() {
  const help = stepHelp(['s-columns']);
  help.classList.add('linked');
  help.id = 'gristsync-columns-help';
  const link = el('button', { class: 'linkish', type: 'button', 'aria-expanded': 'false', 'aria-controls': help.id, onclick: () => {
    help.open = !help.open;
    link.setAttribute('aria-expanded', String(help.open));
  } }, t('tuto.step'));
  return [el('div', { class: 'step-intro' }, el('p', {}, t('send.columns.help')), link), help];
}

// « Réglage avancé » : ce qui accompagne les données et ce qui vaudra pour la suite. Rien n'y est coché d'emblée : replié, son
// titre dit combien de réglages sont cochés (`ctx.tellAdvanced` le remet à jour) ; ouvert d'emblée quand l'export modifié en a.
function advancedFold(ctx, elementsNode, auto) {
  const count = el('span', { class: 'muted small' });
  const ticked = () => Object.values(ctx.elements).filter(Boolean).length + (ctx.autoCols ? 1 : 0);
  ctx.tellAdvanced = () => { count.textContent = ticked() ? t('send.adv.some', { n: ticked() }) : t('send.adv.none'); };
  ctx.tellAdvanced();
  return el('details', { class: 'adv', open: ticked() > 0 }, el('summary', {}, el('span', { class: 'adv-title' }, t('send.adv')), ' ', count),
    section('send.sec.with', 'send.sec.with.sub', [elementsNode]), section('send.sec.next', null, [auto]));
}

// Le nom de l'export, en bas de l'étape Contenu : déjà rempli (le nom enregistré, sinon celui des tables), il suit les tables
// cochées tant que la personne n'y a pas écrit (`ctx.name`).
function nameField(ctx) {
  const input = ctx.nameInput = el('input', {
    type: 'text', class: 'input', id: 'gristsync-export-name', value: ctx.name ?? (ctx.exp ? ctx.exp.name : ctx.chosen.join(' + ')),
    oninput: () => { ctx.name = input.value; },
  });
  return el('div', { class: 'form name-field' }, el('label', { for: 'gristsync-export-name' }, t('send.name')), input, el('p', { class: 'muted small' }, t('send.name.help')));
}

// Ce que le widget ajoute aux tables de l'export, celles ajoutées pour un lien comprises : la ligne suit les choix.
function addsLine(schema) {
  const node = el('p', { class: 'muted small' });
  const show = (tables) => {
    const adds = tables.flatMap(table => missingSyncColumns(schema.columns(table)).map(col => `${table}.${col}`));
    if (!ownsSync(schema)) adds.push(t('send.check.sync'));
    node.textContent = adds.length ? t('send.check.missing', { items: adds.join(', ') }) : '';
    node.classList.toggle('hidden', !adds.length);
  };
  return { node, show };
}

// 2. Contenu, puis création (ou enregistrement) : c'est ici seulement que le widget écrit. Une ligne par table (ce qui part, ce
// qui ne part pas ; colonnes, lignes et Références se déplient), le réglage avancé replié, le nom. Un Échange n'a pas de réglage
// avancé (ses colonnes vont dans les deux sens) ; celui que ce document administre règle ici ce qu'il fait des changements reçus.
async function showContent(ctx) {
  const schema = await readSchema();
  const relays = receivedDests(schema).map(d => d.dest);
  const report = ctx.report = el('div', { class: 'report' });
  ctx.refresh = null;
  ctx.refSlots = new Map(); // table de l'export -> emplacement de ses colonnes Référence, dans sa fiche
  ctx.describes = []; // la ligne de chaque fiche, à redire quand un choix de Référence change
  const blocks = ctx.chosen.map(table => columnsBlock(ctx, schema, table, relays.includes(table)));
  const adds = addsLine(schema);
  const onTables = (tables) => { adds.show(tables); for (const describe of ctx.describes) describe(); };
  if (!linkSection(ctx, schema, onTables)) onTables(ctx.chosen);
  const removed = ctx.exp ? ctx.exp.tables.map(tb => tb.table).filter(table => !ctx.chosen.includes(table)) : [];
  const elementsNode = await elementsBlock(ctx, schema);
  const auto = autoColsBlock(ctx);
  const hub = ctx.exp && ctx.exp.echange && !ctx.exp.retour;
  const name = nameField(ctx);
  const done = async () => {
    if (ctx.chosen.some(table => !(ctx.selected.get(table) || []).length)) throw new Error('noColumn');
    await save(ctx, ctx.nameInput.value.trim() || ctx.chosen.join(' + '), report);
  };
  ctx.wizard.show(1, [...stepIntro(), removed.length ? message('warn', t('send.edit.removed', { tables: removed.join(', ') })) : null, ...blocks,
    hub ? rulesBlock(ctx) : null, elementsNode ? advancedFold(ctx, elementsNode, auto) : null, name, adds.node, report], [
    backButton(() => showTables(ctx)), cancel,
    { label: ctx.exp ? t('common.save') : t('send.create'), kind: 'btn-primary', onClick: () => run(null, report, done) }],
  blocks[0] && blocks[0].querySelector('.block-actions button'));
}

// Échange administré ici : ce que ce document fait de chaque type de changement reçu des
// participants (`ctx.rules`, voir exchangeRules), et d'un refus. Le choix du refus ne se montre
// que si un type n'est pas accepté d'office.
function rulesBlock(ctx) {
  const rules = exchangeRules(ctx.exp) || { ajout: RULES[0], modif: RULES[0], suppression: RULES[0], refus: REFUSALS[0] };
  ctx.rules = { ...rules, ...ctx.rules };
  const refusal = el('div', { class: 'form', role: 'radiogroup', 'aria-labelledby': 'gristsync-refusal-title' },
    withHelp(el('p', { class: 'field-title', id: 'gristsync-refusal-title' }, t('send.refusal.title')), t('send.refusal.help')),
    REFUSALS.map(value => el('label', { class: 'check' },
      el('input', { type: 'radio', name: 'gristsync-refusal', value, checked: ctx.rules.refus === value, onchange: () => { ctx.rules.refus = value; } }),
      t(`send.refusal.${value}`))));
  const showRefusal = () => refusal.classList.toggle('hidden', STATES.every(st => ctx.rules[st] === RULES[0]));
  const pickers = el('div', { class: 'rules-grid' }, STATES.map(st => [el('span', {}, t(`send.rules.${st}`)), pickField({
    items: RULES.map(value => ({ value, label: t(`send.rules.${value}`) })), value: ctx.rules[st], label: t(`send.rules.${st}`),
    onChange: (value) => { ctx.rules[st] = value; showRefusal(); },
  })]));
  showRefusal();
  return el('div', { class: 'form table-block' }, withHelp(el('h3', {}, t('send.rules.title')), t('send.rules.help')), pickers, refusal);
}

// Les choix de la personne : par table, ses colonnes cochées et son filtre (saveChosenExport les écrit), les tables ajoutées
// pour un lien (avec ce que la personne y prend : la colonne affichée seule, toute la table ou ses colonnes cochées) et les colonnes qui gardent leur lien.
async function choicesOf(ctx) {
  const schema = await readSchema();
  const offers = ctx.exp?.echange ? null : offersOf(ctx, schema);
  const added = offers ? [...offers.pulled].map(([table, required]) => ({ table, columns: pulledColumns(ctx, schema, table, required), filter: ctx.filters.get(table) || null })) : [];
  const explicit = ctx.chosen.map(table => ({ table, columns: ctx.selected.get(table), filter: ctx.filters.get(table) || null }));
  return { selection: [...explicit, ...added], links: new Set(offers ? offers.rows.filter(r => r.link).map(r => r.key) : []) };
}

// « Enregistrer » de la fenêtre « Quitter ? » : ce qui est choisi à cet instant, sans passer par les étapes qui restent. Les choix
// des étapes jamais ouvertes sont ceux de l'export enregistré (`showContent` les pose). Une erreur reste affichée dans la fenêtre,
// qui reste « à enregistrer ».
async function quickSave(ctx) {
  await run(null, ctx.report, async () => {
    if (!ctx.elements) await showContent(ctx);
    if (!ctx.chosen.length || ctx.chosen.some(table => !(ctx.selected.get(table) || []).length)) throw new Error('noColumn');
    await save(ctx, (ctx.nameInput && ctx.nameInput.value.trim()) || ctx.exp.name, ctx.report);
  });
}

async function save(ctx, name, report) {
  const { exp } = ctx;
  const { selection, links } = await choicesOf(ctx);
  const saved = await saveChosenExport({ exp, name, selection, links, ...ctx.elements, rules: ctx.rules, autoCols: Boolean(ctx.autoCols) });
  ctx.wizard.clean(); // enregistré : plus rien à perdre en fermant
  return exp ? showEdited(ctx, { name, changed: saved.changed, report }) : showCreated(ctx, { name, created: saved.created });
}

// Export créé : la fenêtre propose d'ajouter tout de suite une personne.
async function showCreated({ wizard, onClose }, { name, created }) {
  wizard.show(DONE, [message('ok', t('send.created', { name })), el('p', {}, t('send.created.next'))], [
    laterButton(),
    { label: t('send.action.addPerson'), kind: 'btn-primary', onClick: () => { wizard.close(); recipientWizard(created, null, onClose); } }]);
}

// Export modifié : webhooks renommés, tables changées renvoyées. Fenêtre fermée pendant le
// renvoi, qui continue : l'onglet se redessine à la fin.
async function showEdited({ exp, wizard, onClose }, { name, changed, report }) {
  if (changed.length) wizard.show(DONE, [report, el('p', { class: 'muted small' }, t('send.load.background'))], closeButtons());
  const n = await finishEdit(exp, { name, changed }, progressTo(report));
  if (changed.length && !report.isConnected) return onClose && onClose();
  const saved = n === null ? message('info', t('send.load.queued')) : message('ok', n ? t('send.edit.saved', { n }) : t('send.edit.savedNone'));
  return wizard.show(DONE, saved, closeButtons());
}
