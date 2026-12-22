// SOURCE : colonnes renommées ou supprimées dans les tables d'un export (voir logic/renames.js). Les formules de Synchro ne
// font rien partir d'une table dont une colonne lue manque ; la page d'un propriétaire remet ici l'export d'accord, sans geste :
// une colonne renommée est suivie (elle part sous son nouveau nom et dit l'ancien, la CIBLE la range dans la même colonne),
// une colonne supprimée quitte l'export. Rien n'est renvoyé pour autant : ce qui a changé pendant l'attente repart par la
// marque du lot (voir stateFormula), et seule une Référence dont la colonne affichée a changé renvoie sa table (son texte
// n'est plus le même). Un filtre qui a perdu sa colonne, une table qui a perdu toutes les siennes attendent la personne.
import { exportTables } from '../logic/exports.js';
import { exportFlags } from '../logic/new-columns.js';
import { setExport } from '../logic/notes.js';
import { notedRefs, renamePlan, repairable, repairedKnown, repairedSelection } from '../logic/renames.js';
import { readSchema, withLock } from '../port.js';
import { saveChosenExport } from './export.js';
import { resendTables } from './resend.js';
import { readSourceNote, recordEvent, syncRows, updateSourceNote } from './synchro.js';

const LOCK = 'gristsync-renames';
// L'export de retour d'un Échange se règle dans le document d'où il vient.
const followed = exp => !exp.retour;

// Pose les numéros de colonnes des exports qui n'en ont pas encore (ou dont une table n'y figure pas) ; rend vrai si la note a changé.
export async function baselineColumnRefs(exports) {
  const missing = exp => exp.tables.filter(tb => !(exp.refs || {})[tb.table]);
  // Rien à poser dans le cas courant : le schéma n'est lu que s'il y a des numéros à poser.
  if (!exports.some(exp => followed(exp) && missing(exp).length)) return false;
  const schema = await readSchema();
  const due = exports.filter(exp => followed(exp) && missing(exp).some(tb => schema.has(tb.table)));
  if (!due.length) return false;
  await updateSourceNote(note => due.reduce((next, exp) => {
    const entry = next.exports.find(e => e.id === exp.id) || {};
    const fresh = notedRefs(schema, exp.tables.filter(tb => !(entry.refs || {})[tb.table]), entry.known);
    return setExport(next, exp.id, { refs: { ...(entry.refs || {}), ...fresh } });
  }, note), { light: true });
  return true;
}

// Ce qui est noté dans l'historique : `Table.Ancien.Nouveau` (colonne suivie), `Table.Colonne` (colonne qui a quitté l'export).
async function recordPlan(exportId, plan) {
  for (const { table, renamed, dropped } of plan) {
    for (const [old, id] of Object.entries(renamed)) await recordEvent(exportId, 'colRename', { who: `${table}.${old}.${id}` });
    for (const id of dropped) await recordEvent(exportId, 'colGone', { who: `${table}.${id}` });
  }
}

// Remet l'export `id` d'accord avec ses tables ; rend vrai s'il a été enregistré. Tout est relu sous le verrou : une autre page
// l'a peut-être déjà fait.
function repairExport(id) {
  return withLock(LOCK, async () => {
    const schema = await readSchema();
    const entry = readSourceNote(schema).exports.find(e => e.id === id);
    if (!entry || !followed(entry)) return false;
    const tables = exportTables(await syncRows(schema), id);
    const plan = renamePlan(schema, tables, entry.refs);
    if (!repairable(tables, plan)) return false;
    const { selection, renames, links } = repairedSelection(schema, tables, plan);
    const known = repairedKnown(schema, tables, plan, entry.known, entry.refs);
    const after = selection.map(sel => ({ table: sel.table, columns: sel.columns.map(id => ({ id })), filter: sel.filter }));
    await saveChosenExport({
      exp: { ...entry, tables }, name: entry.name || id, selection, ...exportFlags(tables), links, renames,
      autoCols: Boolean(entry.autoCols), noted: { known, refs: notedRefs(schema, after, known) },
    });
    await recordPlan(id, plan);
    // Le texte d'une Référence a changé pour toutes ses lignes : sa table repart.
    const retold = plan.filter(p => p.shown.length).map(p => p.table);
    if (retold.length) await resendTables(id, retold, null);
    return true;
  });
}

// Exports dont une table attend une colonne (`ids`, voir startAutoCatchUp) : remis d'accord ; rend vrai si l'un d'eux a été enregistré.
export async function repairFrozen(ids) {
  let repaired = false;
  for (const id of ids) repaired = (await repairExport(id)) || repaired;
  return repaired;
}

// Remet d'accord les exports dont une colonne a été renommée ou supprimée ; rend vrai si l'un d'eux a été enregistré.
// `renames` (calculé par l'écran avec le schéma qu'il vient de lire) évite de relire celui d'un export qui n'a rien à suivre.
export async function repairRenames(exports) {
  let repaired = false;
  for (const exp of exports.filter(e => followed(e) && (e.renames === undefined || e.renames.length))) repaired = (await repairExport(exp.id)) || repaired;
  return repaired;
}
