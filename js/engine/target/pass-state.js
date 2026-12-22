// CIBLE : ce que les modules d'un passage de recopie partagent en mémoire de la page (voir loop.js, due.js, unpack.js). Rien
// n'est gardé ailleurs que dans le document : une page rouverte repart de zéro.
// Rythme de la page : un coup d'œil toutes les POLL_MS ; après IDLE_MS sans arrivée, la page est au repos.
export const POLL_MS = 10000;
export const IDLE_MS = 60000;
// Plusieurs pages ouvertes sur le même document : une seule déplie chaque envoi (voir writeUnpacked). Celle qui voit un autre poste
// faire ce travail lui laisse le pas pendant YIELD_MS, renouvelé chaque fois qu'elle le revoit faire : elle ne prend une ligne reçue
// que si l'autre poste ne l'a pas prise (voir openVerdict, TAKEOVER_MS), et son écran ne se met à jour qu'à l'accalmie. Laisser le
// pas à un poste parti ne coûte qu'une attente de TAKEOVER_MS, une fois : d'où une heure, pour qu'un changement isolé après un long
// calme ne fasse pas relire le journal à tous les postes.
export const YIELD_MS = 3600000;
// Ce qu'un passage note dans un journal (ce qui manque, le bilan, ses marques, les fiches des tables) : le passage suivant le
// recalcule, de ce poste ou d'un autre. Écrit sans marque ni vérification (voir note-keeper.js) : le rejouer plus tard
// remettrait une valeur périmée.
export const PASS_NOTE = { light: true };

// Ce que l'onglet montre. `results` : dernier passage par journal ({ at, rows, gaps } ; { at,
// error, text } en cas d'erreur) et par table reçue (clé `journal|table` : { at, text, table,
// stats, recent, dest, copyCols, labelCol, labelCols, types, drift, droppedCols, driftCount,
// driftGone, pending, gaps, files, matching }, ou { at, error, text } ; voir tableResult dans
// logic/report.js). `drift` : les premières lignes retouchées à la main (SHOWN), `droppedCols` :
// les colonnes reçues effacées ici ([colonne du journal, d'ici]), `driftCount` : le nombre de
// retouches en tout (cellules, lignes et colonnes effacées), `driftGone` : celui des lignes
// effacées. Échange administré ici : `pending`, les changements d'un participant à valider ;
// `gaps`, les lignes refusées restées différentes chez lui (voir planConsolidation). `files` :
// pièces jointes attendues, trop grosses ({ waiting, big, public }). `matching` : valeurs répétées à la SOURCE et doublons de la colonne
// de rattachement (null s'il n'y en a pas, voir match-report.js). `offers` : tables proposées
// par journal ([{ table, columns, n }]). `readOnly` : le document refuse l'écriture (lecteur).
// `lastVisit` : date de la visite précédente sur ce document (secondes), ou 0.
// `failure` : le passage de recopie lui-même échoue (hors d'un journal : schéma illisible, Grist injoignable, droits) ; { n (échecs de
// suite), text, at }. Rien d'autre ne le dit à l'écran : un passage qui échoue laisse chaque carte sur son dernier état (« À jour »).
export const state = { results: new Map(), offers: new Map(), readOnly: false, viewer: false, lastVisit: null, failure: null };

// Le passage en cours et les précédents : `busy`, un passage est en cours ; `lastArrival`, dernière arrivée dans un journal (ou
// retour sur la page) ; `lastPass`, début du dernier passage ; `retryAt`, heure du prochain essai après un échec (voir retryDelay) ;
// `plainWrites`, écritures ordinaires du passage d'un journal (voir plainly).
export const run = { busy: false, lastArrival: Date.now(), lastPass: 0, retryAt: 0, plainWrites: 0 };
// Coup d'œil sur le document (voir due) : son état au coup d'œil précédent (`hash`), les journaux
// et destinations du dernier passage (`tables`), ses journaux recopiés (`journals`), un journal en lien public (`pull`) ; `compare`
// passe à faux si Grist refuse la comparaison, ou n'y répond pas trois fois de suite (`fails`). `own` : le dernier passage de cette
// page a écrit dans le document sans que le repère ait pu être remis après ses écritures (voir markOwnWrites) : ce que Grist dira
// changé au coup d'œil suivant vient alors, au moins en partie, d'elle. `owed` : journaux touchés pendant le dernier passage, à
// regarder au coup d'œil suivant.
export const watch = { hash: '', tables: new Set(), journals: [], pull: false, compare: true, fails: 0, own: false, owed: [] };
// Coup d'œil sur les journaux (voir glance) : ce que le dernier passage a laissé de chacun (`known`, voir journalMarks), les versions
// qu'un autre poste est en train de recopier (`waited`), un passage dû au coup d'œil suivant (`again` : le dernier n'a pas tout fini),
// l'heure du prochain passage qui ne sert qu'à mettre l'écran à jour (`refreshAt`, 0 : aucun), celles des derniers coups d'œil sans
// la comparaison de Grist (`at`, et `deepAt` pour celui qui regarde aussi la dernière ligne), et les coups d'œil restés sans réponse.
// `waited` : journal -> { mark, id, since }, la ligne ouverte que cette page laisse à un autre poste, et depuis quand.
// `yields` : les journaux qu'un autre poste recopie (journal -> heure jusqu'à laquelle cette page lui laisse le pas).
// `roles` : journal -> { held, strikes } : cette page y a déplié et n'a laissé le pas à personne depuis (`held`), et combien de
// passages de suite elle y a vu le travail d'un autre poste (voir yieldStep). `forced` : les journaux dont le prochain passage
// reprend une ligne qu'aucun poste n'a prise ; `forcedAll` : le passage en cours a été demandé par la personne (voir
// consolidateAll). `behind` : un passage a laissé un journal à un autre poste sans mettre sa carte à jour : l'écran est à refaire.
// `calm` : coups d'œil de suite sans ligne laissée à un autre poste ; l'écran d'une page qui ne travaille pas n'est refait qu'au
// second (une accalmie : refaire l'écran pendant que l'autre poste recopie, c'est écrire en même temps que lui).
// `hidden` : le dernier coup d'œil a été jeté onglet caché (la page est alors patiente pour tous les journaux), à `hiddenAt`.
// `seats` : réception en lecture seule (voir lockAclRules), où seul un propriétaire recopie : sa page ne laisse le pas à personne
// ('front'), celle d'un autre lui laisse toujours une ligne reçue le temps de TAKEOVER_MS ('back').
export const looks = {
  known: new Map(), waited: new Map(), yields: new Map(), roles: new Map(), forced: new Set(), forcedAll: false, behind: false,
  calm: 0, seats: new Map(), again: false, refreshAt: 0, at: 0, deepAt: 0, fails: 0, offUntil: 0, hidden: false, hiddenAt: 0,
};
export const inflow = new Map(); // journal -> { ids, at } : lignes reçues vues au passage précédent
export const settled = new Map(); // `journal|table` -> { signature, at, dest, deps } : journal déjà recopié sans effet (`deps` : tables visées par ses Références)
export const lastRead = new Map(); // `journal|table` -> { numbers, drift, … matching } : numéros de ligne, retouches et doublons du rattachement, à la dernière lecture
export const blocked = new Map(); // `journal|table` -> lignes gardées par le dernier verrou qui a échoué (voir unchangedGuard)
export const pulled = new Map(); // journal -> empreintes des instantanés publics déjà lus
// Sceaux déjà vérifiés, par journal (voir checkSeals).
export const sealsSeen = new Map();
