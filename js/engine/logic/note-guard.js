// Marque des écritures d'une note (logique pure). Une note du widget (un JSON dans les options d'une colonne, voir columnNote) se
// lit, se change et s'écrit en entier : quand deux postes l'écrivent au même instant, la seconde écriture, partie d'une note
// lue avant la première, l'efface. Grist n'offre pas d'écriture « seulement si rien n'a changé » sur une note : la garde des
// tables de données (unchangedGuard) y est refusée (« Can only combine AddOrUpdateRecord and BulkAddOrUpdateRecord with simple
// data changes », vérifié en 1.7.23), et une ligne témoin ne peut vivre ni dans un journal (le nettoyage l'efface) ni dans une
// colonne de Synchro (le webhook l'enverrait). Une écriture qui compte (un choix de la personne) laisse donc sa marque dans la
// note ; la page la relit un peu plus tard (note-keeper.js) : si sa marque n'y est plus, un autre poste a écrit par-dessus sans
// l'avoir lue, et le changement est refait sur la note du moment.

// Clé de la note qui garde les marques des dernières écritures, la plus récente d'abord. Une écriture faite par-dessus une note
// lue APRÈS une marque la reprend avec le reste de la note (les changements gardent les clés qu'ils ne connaissent pas) : une
// marque absente dit donc une note lue AVANT elle.
export const WRITES_KEY = 'ecrit';
export const WRITES_KEPT = 8;
const MARK = /^[0-9a-f]{4,16}$/;

export const writesOf = note => (note && Array.isArray(note[WRITES_KEY]) ? note[WRITES_KEY].filter(m => typeof m === 'string' && MARK.test(m)).slice(0, WRITES_KEPT) : []);

// La note, avec la marque de cette écriture en tête.
export const stamp = (note, mark) => ({ ...note, [WRITES_KEY]: [mark, ...writesOf(note).filter(m => m !== mark)].slice(0, WRITES_KEPT) });

// L'écriture `mark` est-elle encore dans la note ?
export const holds = (note, mark) => writesOf(note).includes(mark);
