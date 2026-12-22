// Vider d'un journal reçu ce qu'il garde en plus de ce qu'il faut pour recopier (voir logic/clean.js) : les écritures, communes au
// bouton « Effacer l'historique » (clean.js) et à la durée de conservation d'une réception, que suit un passage de recopie (loop.js).
import { BEFORE_COL, DATA_COL, SEAL_COL, chunk, nowS } from '../logic/common.js';
import { cleanPlan, retainCutoff } from '../logic/clean.js';
import { sealRows } from '../logic/trust.js';

// Les écritures qui vident ce que dit `plan` (voir cleanPlan) dans les lignes `rows` du journal, rescellées avec `seal`.
export async function blankActions(journal, note, rows, plan, seal) {
  const byId = new Map(rows.map(r => [r.id, r]));
  const emptied = plan.values.map(id => ({ ...byId.get(id), [DATA_COL]: '' }));
  const blanked = seal ? await sealRows(emptied, note.export, seal) : emptied;
  return [
    ...chunk(plan.before).map(part => ['BulkUpdateRecord', journal, part, { [BEFORE_COL]: part.map(() => '') }]),
    ...chunk(blanked).map(part => ['BulkUpdateRecord', journal, part.map(r => r.id), {
      [DATA_COL]: part.map(() => ''),
      ...(seal ? { [SEAL_COL]: part.map(r => r[SEAL_COL]) } : {}),
    }]),
  ];
}

// Durée de conservation (option de la réception, `oubli` jours dans la note) : un passage de recopie vide, dans les lignes du journal
// qu'il a déjà lues (`rows`), l'avant des modifications et les valeurs des lignes supprimées arrivés depuis plus longtemps. Regardé
// au plus une fois par heure et par journal dans une page (`FORGET_MS`) : rien n'est lu pour cela, et le plus souvent rien n'est
// écrit. Rien en Échange (ses valeurs servent à comparer), ni sans durée choisie. `write` applique les écritures.
// Rend ce qui a été vidé, ou null si rien n'était dû.
export const FORGET_MS = 3600000;
const forgotAt = new Map();
export async function forgetOld(journal, note, rows, seal, write) {
  const until = retainCutoff(note, nowS());
  if (!until || note.mode === 'echange' || Date.now() - (forgotAt.get(journal) || 0) < FORGET_MS) return null;
  forgotAt.set(journal, Date.now());
  const plan = cleanPlan(rows, { until });
  const actions = await blankActions(journal, note, rows, plan, seal);
  if (!actions.length) return null;
  await write(actions);
  return { before: plan.before.length, values: plan.values.length };
}
// Pour les essais : la page n'a encore rien regardé.
export const resetForgetting = () => forgotAt.clear();
