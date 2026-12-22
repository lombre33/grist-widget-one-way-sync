// Nettoyage d'un journal reçu : sur demande (bouton « Effacer l'historique ») ou, si la réception a une durée de conservation
// (option, « Sans limite » par défaut), passé cette durée (voir target/clean.js). Logique pure.
//
// Ce que le journal garde en plus de ce qu'il faut pour recopier : l'avant de chaque modification et le numéro de ligne d'une
// suppression (`Sync_Avant`, qui nourrit l'historique de la carte) et les valeurs de la dernière version d'une clé supprimée ou
// partie de la SOURCE (la ligne n'est plus ici : sa version ne sert plus qu'à ordonner une version qui arriverait en retard).
// Les deux partent ; la clé, l'heure, la case Supprime et l'état de la version restent, ils décident encore.
import { BEFORE_COL, DATA_COL, RECEIVED_COL, STATE_COL, isBlank } from './common.js';
import { STATES, latestByKey, rowsByTable } from './journal.js';

// États dont la dernière version d'une clé n'a plus besoin de ses valeurs : la ligne est partie d'ici.
export const GONE_STATES = ['suppression', 'partie'];

// Ce qui est à vider : `before` (numéros de lignes dont `Sync_Avant` n'est pas vide, états montrés dans l'historique seulement :
// celui d'un changement refusé en Échange sert à le corriger) et `values` (numéros des dernières versions d'une clé partie dont
// les valeurs ne sont pas vides). `hub` : Échange (les lignes cochées Supprime y sont recopiées cochées, leurs valeurs servent
// à comparer : rien n'y est vidé). `until` (secondes) : seulement ce qui est arrivé avant cette heure (`Sync_Recu`, l'heure que
// Grist écrit à l'arrivée, et que la recopie récrit quand une liste dit une ligne supprimée) ; une ligne sans heure lisible reste.
export function cleanPlan(journalRows, { hub = false, until = Infinity } = {}) {
  const old = row => until === Infinity || (Number.isFinite(row[RECEIVED_COL]) && row[RECEIVED_COL] < until);
  const before = journalRows.filter(r => !isBlank(r[BEFORE_COL]) && STATES.includes(r[STATE_COL]) && old(r)).map(r => r.id);
  const values = [];
  if (!hub) {
    for (const rows of rowsByTable(journalRows).values()) {
      for (const version of latestByKey(rows).values()) {
        if (GONE_STATES.includes(version.row[STATE_COL]) && !isBlank(version.row[DATA_COL]) && old(version.row)) values.push(version.id);
      }
    }
  }
  return { before, values };
}

// Durées de conservation proposées (jours) ; la note du journal garde `oubli` (rien : sans limite, comme avant).
export const RETAIN_DAYS = [7, 30, 90, 365];
// La durée que dit une note (0 : sans limite). Une note retouchée à la main ne vaut que pour un nombre entier de jours plausible.
export const retainDays = note => (Number.isInteger(note && note.oubli) && note.oubli >= 1 && note.oubli <= 3650 ? note.oubli : 0);
// L'heure (secondes) avant laquelle le journal n'a plus à garder l'historique ni les valeurs des lignes supprimées ; 0 sans durée.
export const retainCutoff = (note, now) => (retainDays(note) ? now - retainDays(note) * 86400 : 0);
