// CIBLE : un passage de recopie est-il dû ? Toutes les 10 secondes, la page le demande : à Grist, qui dit les tables changées
// depuis le coup d'œil précédent, ou, quand il ne le dit pas, à la dernière ligne ouverte de chaque journal (voir glance). Rien
// n'est téléchargé au repos, et un journal qu'un autre poste recopie lui est laissé (voir rhythm.js pour les règles, en fonctions pures).
import { APPLIED_COL } from '../logic/common.js';
import { isRaw, touchedTables } from '../logic/journal.js';
import { changeVerdict, idsBeyond, nextCompare, openVerdict, rowMark } from '../logic/rhythm.js';
import { docChanges, pickRows } from '../port.js';
import { IDLE_MS, POLL_MS, YIELD_MS, looks, run, settled, state, watch } from './pass-state.js';

// Quand Grist dit ce qui a changé (voir due), un passage sans changement ne sert qu'aux tâches à
// échéance (marques de refus, fichiers à retenter) : toutes les 5 minutes. Un passage relit chaque
// journal en entier (mesuré : 16 Mo pour deux réceptions de 10 000 lignes).
const QUIET_MS = 300000;
// Sans la comparaison de Grist (tout éditeur qui n'est pas propriétaire) : un coup d'œil sur les journaux (voir glance) toutes les
// POLL_MS tant que des lignes arrivent, puis toutes les LOOK_IDLE_MS. S'il reste sans réponse LOOK_TRIES fois de suite, la page
// reprend pour LOOK_OFF_MS le rythme d'avant (un passage par minute).
const LOOK_IDLE_MS = 30000;
const LOOK_TRIES = 3;
const LOOK_OFF_MS = 600000;
// Onglet en arrière-plan : la page reste en secours et ne regarde les journaux qu'une fois par minute (voir dueHidden).
const HIDDEN_MS = 60000;

export const comparing = () => watch.compare; // pour le diagnostic
const patientFor = (journal, now) => looks.seats.get(journal) !== 'front' && (looks.hidden || looks.seats.get(journal) === 'back' || now < (looks.yields.get(journal) || 0));
export const looking = () => looks.fails === 0 && Date.now() >= looks.offUntil; // pour le diagnostic : le coup d'œil sur les journaux répond

// Un passage est-il dû ? Grist dit quelles tables ont changé depuis le coup d'œil précédent (docChanges) : une destination retouchée
// à la main (elle est alors relue), le schéma, ou un journal. Un journal touché ne vaut pas un passage à lui seul : ce peut être
// l'écriture de cette page, ou le travail d'un autre poste ; la page y jette un coup d'œil (voir glance) et ne passe que si une ligne
// l'attend. Sinon un passage toutes les QUIET_MS. Quand Grist refuse la comparaison (tout éditeur qui n'est pas propriétaire), ou n'y
// répond pas (réponse bloquée en route, réseau coupé : `rhythm.js` ; après COMPARE_TRIES coups d'œil sans réponse de suite, la
// comparaison est laissée), le coup d'œil sur les journaux la remplace (voir withoutCompare). Un lien public, que rien ne signale
// ici, garde son rythme : toutes les POLL_MS tant que des lignes arrivent, puis toutes les minutes.
export async function due() {
  if (run.busy) return false; // un passage en cours : le coup d'œil attend le suivant
  looks.hidden = false;
  if (state.failure) return retryDue(Date.now());
  const now = Date.now();
  const elapsed = now - run.lastPass;
  const steady = elapsed >= (now - run.lastArrival > IDLE_MS ? IDLE_MS : POLL_MS);
  if (watch.compare) {
    const answered = await askChanges(elapsed, steady, now);
    if (answered !== undefined) return answered;
  }
  if (routineDue(elapsed, steady)) return true;
  return withoutCompare(steady, now);
}

// Après un échec : un passage n'est dû qu'une fois l'attente passée, et il relit tout (ce que Grist a signalé depuis l'échec n'a pas été relu).
function retryDue(now) {
  if (now < run.retryAt) return false;
  settled.clear();
  return true;
}

// Le passage de routine : toutes les QUIET_MS, ou à la demande de la page (`looks.again`), ou pour un lien public tant que des lignes arrivent.
const routineDue = (elapsed, steady) => elapsed >= QUIET_MS || looks.again || (watch.pull && steady);

// Demande à Grist ce qui a changé depuis le coup d'œil précédent. Rend si un passage est dû, ou `undefined` quand Grist n'a pas répondu
// (la comparaison est alors laissée ou retentée, voir nextCompare) : c'est au coup d'œil sur les journaux de décider.
async function askChanges(elapsed, steady, now) {
  const changes = await docChanges(watch.hash).catch(() => ({ hash: watch.hash, tables: null }));
  const verdict = changeVerdict(changes, watch.hash);
  ({ fails: watch.fails, keep: watch.compare } = nextCompare(watch.fails, verdict));
  if (verdict !== 'answered') return undefined;
  const touched = changes.hash === watch.hash ? [] : touchedTables(changes.tables, watch.tables);
  const mine = watch.own;
  watch.hash = changes.hash;
  watch.own = false;
  forgetSettled(touched);
  if (touched === null || routineDue(elapsed, steady)) return true;
  return afterCompare(touched, mine, now);
}

// Une table que Grist dit changée n'est plus tenue pour réglée (`touched` null : toutes).
function forgetSettled(touched) {
  if (touched === null) settled.clear();
  else for (const [key, was] of settled) if ([was.dest, ...(was.deps || [])].some(table => touched.includes(table))) settled.delete(key);
}

// Onglet en arrière-plan : la page reste en secours. Une fois par HIDDEN_MS, elle demande à Grist la plus récente ligne ouverte de
// chaque journal (une ligne), toujours patiente (voir patientFor) : elle ne passe que si une ligne reçue attend depuis TAKEOVER_MS
// (WAIT_MS pour une version dépliée) sans qu'une page visible s'en soit chargée, et son passage ne laisse alors le pas à personne.
// Ni passage de routine, ni lien public, ni écran à refaire : personne ne la regarde. Sans réponse de Grist, ou avec un port qui ne
// sait pas lire quelques lignes, elle ne fait rien. Le navigateur peut ralentir ou endormir un onglet caché :
// ce secours n'est pas une promesse.
export async function dueHidden() {
  const now = Date.now();
  if (run.busy || now - looks.hiddenAt < HIDDEN_MS) return false;
  looks.hiddenAt = now;
  looks.hidden = true;
  if (state.failure) return retryDue(now);
  if (!watch.journals.length) return false;
  const verdicts = await Promise.all(watch.journals.map(journal => glance(journal, false)));
  return verdicts.includes('work');
}

// Coup d'œil sur un journal (voir openVerdict, rhythm.js) : la plus récente de ses lignes ouvertes, une seule ligne demandée à Grist.
// Si cette page laissait une ligne à un autre poste et qu'elle n'est plus la plus récente, une seconde demande dit si elle est encore
// ouverte : traitée, l'autre poste travaille, le pas lui est laissé (voir YIELD_MS) ; encore là après le délai, cette page s'en charge
// (`forced` : son passage ne laisse alors le pas à personne). `deep` : quand rien n'a changé parmi les lignes ouvertes, la page demande
// aussi les lignes qui suivraient la dernière qu'elle connaît (voir idsBeyond) : un autre poste a pu tout déplier et recopier depuis
// son dernier passage, et son écran est alors en retard ('changed'). 'mute' : Grist n'a pas répondu, ou le port ne sait pas lire
// quelques lignes.
async function glance(journal, deep) {
  const open = await pickRows(journal, { filter: { [APPLIED_COL]: [false] }, sort: '-id', limit: 1 });
  if (!open) return 'mute';
  const known = looks.known.get(journal);
  const newest = open[0] || null;
  const now = Date.now();
  const waited = await waitedRow(journal, newest);
  if (waited === undefined) return 'mute';
  // La ligne que cette page attendait n'est plus ouverte : un autre poste l'a traitée, il travaille.
  if (looks.waited.has(journal) && !waited) looks.yields.set(journal, now + YIELD_MS);
  const verdict = openVerdict(known, newest, { waited, patient: patientFor(journal, now), now });
  keepWaiting(journal, verdict, waited, newest, now);
  if (verdict !== 'same' || !deep) return verdict;
  const beyond = await pickRows(journal, { filter: { id: idsBeyond(known.topId) }, limit: 1 });
  return beyond && beyond.length ? 'changed' : 'same';
}

// La ligne que cette page laissait à un autre poste, si elle est encore ouverte ; null sinon. `undefined` : Grist n'a pas répondu.
async function waitedRow(journal, newest) {
  const waited = looks.waited.get(journal) || null;
  if (!waited || waited.mark === rowMark(newest)) return waited;
  const still = newest ? await pickRows(journal, { filter: { id: [waited.id], [APPLIED_COL]: [false] }, limit: 1 }) : [];
  if (!still) return undefined;
  return still.some(row => rowMark(row) === waited.mark) ? waited : null;
}

// Ce que le verdict change à l'attente de cette page : elle laisse la ligne ('wait'), la prend ('work', `forced`), ou n'attend plus.
function keepWaiting(journal, verdict, waited, newest, now) {
  if (verdict === 'wait') looks.waited.set(journal, waited || { mark: rowMark(newest), id: newest.id, since: now, raw: isRaw(newest) });
  else looks.waited.delete(journal);
  if (verdict === 'work' && waited) looks.forced.add(journal);
}

// Passage qui ne sert qu'à mettre l'écran à jour (un autre poste a recopié) : rien ne presse, et jamais plus d'un par minute.
function scheduleRefresh(now) {
  looks.refreshAt ||= Math.max(now + POLL_MS, run.lastPass + IDLE_MS);
}
const refreshDue = now => looks.refreshAt > 0 && now >= looks.refreshAt;

// Grist a dit ce qui a changé (`touched`) ; `mine` : le dernier passage de cette page a écrit. Une destination ou le schéma changés
// sans qu'un journal le soit : une retouche à la main, relue tout de suite (sauf si c'est l'écriture de cette page). Un journal
// changé : un coup d'œil dit si une ligne attend cette page ; si c'est le travail d'un autre poste, l'écran suit plus tard.
// `watch.owed` : journaux que le dernier passage de cette page a touchés ; une ligne a pu s'y déposer pendant lui, un coup d'œil le dit.
async function afterCompare(touched, mine, now) {
  const owed = watch.owed;
  watch.owed = [];
  const journals = watch.journals.filter(journal => touched.includes(journal) || looks.waited.has(journal));
  if (looks.behind) scheduleRefresh(now);
  if (!journals.length && !mine && touched.length > 0) return true;
  const looked = watch.journals.filter(journal => journals.includes(journal) || owed.includes(journal));
  if (!looked.length) return calmRefresh([], now);
  const verdicts = await Promise.all(looked.map(journal => glance(journal, true)));
  if (verdicts.some(v => v === 'work' || v === 'mute')) return true;
  if ((journals.length && !mine) || verdicts.includes('changed')) scheduleRefresh(now);
  return calmRefresh(verdicts, now);
}

// Ce passage a écrit : l'état de Grist d'après ses écritures devient le repère des coups d'œil (une comparaison de plus, quelques
// millisecondes). Sans cela, Grist disait au coup d'œil suivant « la table a changé » sans que la page sache si c'était elle, et une
// retouche faite à la main dans les secondes qui suivaient une écriture de la page n'était relue qu'au passage de routine (QUIET_MS).
// Ce que Grist dit changé depuis le repère précédent mêle les écritures du passage et ce qui est arrivé pendant lui : un journal est
// regardé au coup d'œil suivant (`owed`), une destination que le passage a laissée telle quelle (`settled` ne garde que celles-là)
// a été retouchée par quelqu'un d'autre : elle est relue au coup d'œil suivant. Sans réponse de Grist : comme avant (`own`).
export async function markOwnWrites(wrote) {
  watch.own = wrote;
  if (!wrote || !watch.compare || !watch.hash) return;
  const changes = await docChanges(watch.hash).catch(() => null);
  const touched = changes && changes.hash ? touchedTables(changes.tables, watch.tables) : null;
  if (!touched) return;
  Object.assign(watch, { hash: changes.hash, own: false, owed: watch.journals.filter(journal => touched.includes(journal)) });
  for (const [key, was] of settled) {
    const retouched = touched.includes(was.dest);
    if (!retouched && !(was.deps || []).some(table => touched.includes(table))) continue;
    settled.delete(key);
    if (retouched) looks.again = true;
  }
}

// L'écran est-il à refaire maintenant ? Pas tant qu'une ligne est laissée à un autre poste : il travaille, et un passage de cette
// page écrirait en même temps que lui. L'écran attend l'accalmie : deux coups d'œil de suite sans ligne laissée.
function calmRefresh(verdicts, now) {
  looks.calm = verdicts.includes('wait') ? 0 : looks.calm + 1;
  return looks.calm >= 2 && refreshDue(now);
}

// Sans la comparaison de Grist : un coup d'œil sur chaque journal. Tant qu'il n'a pas de réponse, la page garde le rythme d'avant
// (`steady` : toutes les POLL_MS tant que des lignes arrivent, puis toutes les minutes).
async function withoutCompare(steady, now) {
  if (now < looks.offUntil || !watch.journals.length) return steady;
  const recent = now - run.lastArrival <= IDLE_MS;
  if (!recent && !looks.waited.size && now - looks.at < LOOK_IDLE_MS) return looks.calm >= 2 && refreshDue(now);
  looks.at = now;
  const deep = now - looks.deepAt >= IDLE_MS;
  if (deep) looks.deepAt = now;
  const verdicts = await Promise.all(watch.journals.map(journal => glance(journal, deep)));
  if (verdicts.includes('mute')) {
    looks.fails = verdicts.every(v => v === 'mute') ? looks.fails + 1 : 0;
    if (looks.fails >= LOOK_TRIES) Object.assign(looks, { fails: 0, offUntil: now + LOOK_OFF_MS });
    return steady;
  }
  looks.fails = 0;
  if (verdicts.includes('work')) return true;
  if (looks.behind || verdicts.includes('changed')) scheduleRefresh(now);
  return calmRefresh(verdicts, now);
}
