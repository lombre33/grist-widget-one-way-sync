// Table d'état des réceptions, dans le document qui reçoit : une ligne par réception, que Grist calcule lui-même à chaque arrivée
// dans le journal, page du widget ouverte ou non. Elle dit hors du widget (sur la page que la personne veut) si tout ce qui est
// arrivé est recopié, quand le dernier envoi est arrivé et quand la dernière recopie a eu lieu. Logique pure : formules et plans
// d'écritures ; les écritures sont dans `target/status-table.js`.
//
// Vérifié dans Grist 1.7.23 : une arrivée par la clé du formulaire recalcule ces formules sans être refusée (elles sont calculées
// par Grist, pas écrites par l'expéditeur) ; les dates ne bougent ni au rechargement du document ni pour une écriture ailleurs.
import { APPLIED_COL, SYNC_TABLE, TYPE_COL, isSafeId } from './common.js';

export const statusTableId = () => `${SYNC_TABLE}_Etat`;

// Colonnes montrées : réception, tables reçues, état, lignes en attente, dernier envoi reçu, dernière recopie. Colonnes
// techniques (retirées de la page) : le journal de la ligne, le nombre de lignes reçues pas encore dépliées, et le suivi.
export const STATUS = {
  name: 'Reception', tables: 'Tables', state: 'Etat', waiting: 'En_attente', arrival: 'Dernier_envoi', copy: 'Derniere_recopie',
  journal: 'Journal', raw: 'Bruts', track: 'Suivi',
};
export const STATUS_HIDDEN = [STATUS.journal, STATUS.raw, STATUS.track];

// Le journal de la ligne. Une formule ne peut nommer une table que par son nom écrit : un dictionnaire, réécrit quand les
// réceptions changent (voir formulaActions), comme dans les formules de Synchro. Chaque table est lue dans une fonction : un
// journal supprimé à la main ne met en erreur que sa ligne (None), pas toute la table.
const pickLines = journals => [
  `tables = {${journals.filter(isSafeId).map(journal => `${JSON.stringify(journal)}: lambda: ${journal}`).join(', ')}}`,
  `pick = tables.get($${STATUS.journal})`,
  'try:',
  '  journal = pick() if pick else None',
  'except NameError:',
  '  journal = None',
  'if journal is None:',
  '  return None',
];
const open = `journal.lookupRecords(${APPLIED_COL}=False)`;
// Lignes du journal pas encore recopiées : envois reçus à déplier, versions dépliées à recopier ou à valider, morceaux de fichiers.
export const waitingFormula = journals => [...pickLines(journals), `return len(${open})`].join('\n');
// Parmi elles, les lignes telles que la SOURCE les a déposées (leur type est rempli) : leur nombre ne monte qu'à une arrivée.
export const rawFormula = journals => [...pickLines(journals), `return len(${open}) - len(journal.lookupRecords(${APPLIED_COL}=False, ${TYPE_COL}=""))`].join('\n');

// Suivi (formule de déclenchement, recalculée quand un des deux comptes l'est) : les comptes vus la fois d'avant et deux heures,
// en JSON. `a` : dernière arrivée (le nombre de lignes reçues a monté) ; `c` : dernière recopie (le nombre de lignes en attente a
// baissé). L'heure est lue par `time.time()`, jamais `NOW()` : Grist recalculerait la formule toutes les heures.
export const TRACK_FORMULA = [
  'import json, time',
  'try:',
  '  old = json.loads(value) if value else {}',
  'except Exception:',
  '  old = {}',
  `n, r = $${STATUS.waiting}, $${STATUS.raw}`,
  'if n is None:',
  '  return value',
  'new = {"n": n, "r": r or 0, "a": old.get("a"), "c": old.get("c")}',
  'now = round(time.time(), 3)',
  'if new["r"] > (old.get("r") or 0):',
  '  new["a"] = now',
  'if n < (old.get("n") or 0):',
  '  new["c"] = now',
  'return json.dumps(new)',
].join('\n');

export const dateFormula = part => [
  'import json, datetime',
  'try:',
  `  at = json.loads($${STATUS.track}).get(${JSON.stringify(part)})`,
  'except Exception:',
  '  at = None',
  'return datetime.datetime.fromtimestamp(at, datetime.timezone.utc) if at else None',
].join('\n');

// L'état en clair. `texts` : { ok, waiting, lost }, dans la langue de la personne qui crée la table.
export const stateFormula = texts => [
  `n = $${STATUS.waiting}`,
  'if n is None:',
  `  return ${JSON.stringify(texts.lost)}`,
  `return ${JSON.stringify(texts.ok)} if not n else ${JSON.stringify(texts.waiting)}`,
].join('\n');

// Colonnes de la table à sa création. `texts` : libellés et états ; `zone` : fuseau du document ; `format` : écriture des dates.
/** @param {string[]} journals @param {{ texts: any, zone?: string, format?: { date?: string, time?: string } }} options */
export function statusColumns(journals, { texts, zone = 'UTC', format = {} }) {
  const date = { widget: 'TextBox', dateFormat: format.date || 'YYYY-MM-DD', timeFormat: format.time || 'HH:mm', isCustomDateFormat: false, isCustomTimeFormat: false, alignment: 'left' };
  const stamp = (id, part, label) => ({ id, type: `DateTime:${zone}`, isFormula: true, formula: dateFormula(part), label, widgetOptions: JSON.stringify(date) });
  return [
    { id: STATUS.name, type: 'Text', isFormula: false, label: texts.name },
    { id: STATUS.tables, type: 'Text', isFormula: false, label: texts.tables },
    { id: STATUS.state, type: 'Text', isFormula: true, formula: stateFormula(texts), label: texts.state },
    { id: STATUS.waiting, type: 'Int', isFormula: true, formula: waitingFormula(journals), label: texts.count },
    stamp(STATUS.arrival, 'a', texts.arrival),
    stamp(STATUS.copy, 'c', texts.copy),
    { id: STATUS.journal, type: 'Text', isFormula: false, label: STATUS.journal },
    { id: STATUS.raw, type: 'Int', isFormula: true, formula: rawFormula(journals), label: STATUS.raw },
    { id: STATUS.track, type: 'Text', isFormula: false, formula: TRACK_FORMULA, recalcWhen: 0, label: STATUS.track },
  ];
}

// Les réceptions qui ont leur ligne : celles qu'un webhook alimente (pas un lien public, que seule une page ouverte lit).
export const statusReceptions = received => received.filter(({ note }) => !note.base)
  .map(({ journal, note }) => ({ journal, name: String(note.name || note.export || journal), tables: note.tables.map(tb => tb.dest).filter(Boolean).join(', ') }));

// Lignes à ajouter, corriger ou retirer pour qu'il y ait une ligne par réception (`rows` : les lignes de la table, avec `id`).
export function rowActions(tableId, rows, receptions) {
  const wanted = new Map(receptions.map(r => [r.journal, r]));
  const kept = new Map();
  const extra = [];
  for (const row of rows) {
    if (wanted.has(row[STATUS.journal]) && !kept.has(row[STATUS.journal])) kept.set(row[STATUS.journal], row);
    else extra.push(row.id);
  }
  const added = receptions.filter(r => !kept.has(r.journal));
  const changed = receptions.filter(r => kept.has(r.journal) && (kept.get(r.journal)[STATUS.name] !== r.name || kept.get(r.journal)[STATUS.tables] !== r.tables));
  return [
    extra.length ? ['BulkRemoveRecord', tableId, extra] : null,
    added.length ? ['BulkAddRecord', tableId, added.map(() => null), {
      [STATUS.name]: added.map(r => r.name), [STATUS.tables]: added.map(r => r.tables), [STATUS.journal]: added.map(r => r.journal),
    }] : null,
    ...changed.map(r => ['UpdateRecord', tableId, kept.get(r.journal).id, { [STATUS.name]: r.name, [STATUS.tables]: r.tables }]),
  ].filter(Boolean);
}

// Formules des deux comptes à réécrire quand les journaux ne sont plus ceux qu'elles nomment (`columns` : les colonnes de la
// table d'état, voir schema.columns). Écrire une formule demande le droit de structure : la personne qui ne l'a pas reçoit le refus
// de Grist, et la ligne d'une réception que la formule ne nomme pas encore dit « journal introuvable » jusqu'au passage d'une
// personne qui l'a.
export function formulaActions(tableId, columns, journals) {
  const want = { [STATUS.waiting]: waitingFormula(journals), [STATUS.raw]: rawFormula(journals) };
  return columns.filter(c => Object.hasOwn(want, c.colId) && c.formula !== want[c.colId])
    .map(c => ['ModifyColumn', tableId, c.colId, { formula: want[c.colId] }]);
}

// Après la création : la formule de suivi se recalcule quand un des deux comptes l'est (`recalcDeps` ne se pose pas dans AddTable,
// vérifié), et le nom des colonnes ne suit pas leur libellé.
export function settleActions(columns) {
  const ref = id => (columns.find(c => c.colId === id) || {}).id;
  const deps = [ref(STATUS.waiting), ref(STATUS.raw)].filter(Boolean);
  return columns.filter(c => Object.values(STATUS).includes(c.colId)).map(c => ['UpdateRecord', '_grist_Tables_column', c.id, {
    untieColIdFromLabel: true, ...(c.colId === STATUS.track && deps.length === 2 ? { recalcWhen: 0, recalcDeps: ['L', ...deps] } : {}),
  }]);
}

// La table est-elle celle du widget ? (Une table de ce nom faite à la main n'est ni reprise ni effacée.)
export const ownsStatus = columns => Boolean(columns) && [STATUS.journal, STATUS.waiting, STATUS.track].every(id => columns.some(c => c.colId === id));
