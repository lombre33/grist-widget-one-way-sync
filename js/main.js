// Démarrage : thème et langue, chargement de l'API des widgets depuis l'instance Grist, choix de
// l'onglet, Réglages.
import { GRIST_ORIGINS, VERSION, widgetUrl } from './config.js';
import { LANG, t, translatePage } from './i18n.js';
import { applyTheme, readPref, wizardAsked, writePref } from './prefs.js';
import { sleep } from './engine/logic/common.js';
import { ownsSync } from './engine/logic/strays.js';
import { clearWebhookQueue, isReadOnly, readSchema } from './grist.js';
import { readSourceNote } from './engine/source/synchro.js';
import { receivedJournals } from './engine/logic/received.js';
import { readLost } from './engine/target/lost.js';
import { confirmDialog, copyField, el, emptyState, errorText, icon, message, noteError, openModal, setOff, unreachable } from './ui.js';
import { startOfferNotice } from './tab-link-ui.js';
import { statusRow } from './target/status.js';
import { diagnostic } from './diagnostic.js';
import { roleGuide } from './guide.js';
import { accessHelp, tutorialView } from './tutorial.js';
import { isOwnerHere, lostSynchro, reinforceFacts, refreshSource, renderSource } from './source/tab.js';
import { markServedToResend, startAutoCatchUp } from './engine/source/resend.js';
import { repairFrozen } from './engine/source/renames.js';
import { receiveOffered, refreshTarget, reinforceReceptions, renderTarget } from './target/tab.js';
import { newsSeen, openNews } from './news.js';
import { consolidateAll, startAutoConsolidation } from './engine/target/loop.js';
import { startEngine } from './engine/index.js';
import { syncPort } from './sync-port.js';
import { installSafetyNet } from './safety-net.js';

const $ = id => document.getElementById(id);
const RETRY_MS = 3000; // Grist injoignable un instant : nouvel essai de l'onglet
const START_MS = 15000; // au démarrage, au-delà : Grist est injoignable
const AUTO_RETRY_MS = 20000; // onglet que Grist ne laisse pas charger : le widget vérifie tout seul si cela a repris
const AUTO_RETRIES = 15; // quinze vérifications (cinq minutes), puis seule la personne relance
let queueCleared = null; // file d'envoi vidée depuis le panneau « ne peut pas se charger » : { at, marked }, redit si l'onglet ne se charge toujours pas

// L'API des widgets vient de l'instance qui affiche le widget, si elle est dans la liste ; sinon
// de la première instance de la liste. Jamais d'une adresse choisie par la page qui encadre.
function loadPluginApi() {
  let origin = GRIST_ORIGINS[0];
  try {
    const parent = new URL(document.referrer).origin;
    if (GRIST_ORIGINS.includes(parent)) origin = parent;
  } catch (e) { /* pas de référent : instance par défaut */ }
  return new Promise((resolve, reject) => {
    const script = el('script', { src: `${origin}/grist-plugin-api.js` });
    script.onload = resolve;
    script.onerror = () => reject(new Error(origin));
    document.head.append(script);
  });
}

function showScreen(...nodes) {
  $('main').replaceChildren(...nodes.filter(Boolean));
}

/** @returns {NodeListOf<HTMLButtonElement>} Les boutons d'onglets de la barre du haut. */
const tabButtons = () => document.querySelectorAll('[data-tab]');

// Démarrage impossible : ce qu'il faut faire, le réglage d'accès à montrer en images, l'adresse du
// widget (hors de Grist) ou un bouton pour recharger. Les onglets restent visibles, grisés, et disent pourquoi.
function showStartProblem(text, { withAddress = false, reload = false, access = false, outside = false } = {}) {
  for (const button of tabButtons()) setOff(button, t(outside ? 'start.tabs.outside' : 'start.tabs.stopped'));
  // Hors de Grist, rien n'est en panne : il n'y a rien à montrer ici. Même forme que les autres écrans vides.
  if (outside) return showScreen(emptyState({ icon: 'link', title: t('start.outside.title'), text, action: copyField(widgetUrl()) }));
  return showScreen(message('warn', text), access ? accessHelp() : null, withAddress ? copyField(widgetUrl()) : null,
    reload ? el('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, t('start.reload')) : null);
}

async function select(tab, retry = true) {
  for (const button of tabButtons()) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  const view = el('div', { class: 'view' });
  showScreen(view);
  if (tab === 'help') return view.append(tutorialView(el('div', { class: 'form' }, el('p', { class: 'small' }, t('guide.install')), copyField(widgetUrl()))));
  try {
    await (tab === 'send' ? renderSource(view) : renderTarget(view));
  } catch (e) {
    // Grist injoignable un instant : un nouvel essai, puis le message ; la console n'en garde que
    // la trace.
    if (!unreachable(e)) console.error(e);
    else console.warn(e);
    noteError(e);
    if (unreachable(e) && retry) {
      await sleep(RETRY_MS);
      return view.isConnected ? select(tab, false) : undefined;
    }
    view.replaceChildren(unreachable(e) ? unreachablePanel(tab, view, e) : message('err', errorText(e)));
  }
  return undefined;
}

// Un onglet que Grist ne laisse pas charger : sa requête n'a pas de réponse lisible (jeton refusé, mandataire ou pare-feu qui bloque
// ou redirige : cas réel, un `GET …/webhooks` qui rend un 302 sans en-tête CORS). Jamais une impasse : ce que cela
// veut dire, un bouton pour réessayer, une vérification toute seule (onglet Envoyer : la liste des webhooks), ce qui se règle quand
// même dans Grist (ses réglages ne passent pas par le widget), de quoi lire le code d'état, et le diagnostic à copier.
function unreachablePanel(tab, view, e) {
  const status = el('p', { class: 'muted small', role: 'status', 'data-unreachable-status': '' }, tab === 'send' ? t('unreachable.auto', { s: AUTO_RETRY_MS / 1000 }) : null);
  const done = el('p', { class: 'small', role: 'status', 'data-queue-result': '' }, queueCleared
    ? t(queueCleared.marked ? 'unreachable.queue.done' : 'unreachable.queue.doneUnmarked', { time: queueCleared.at.toLocaleTimeString(LANG) }) : null);
  const retry = el('button', { class: 'btn', type: 'button', onclick: () => select(tab) }, icon('refresh'), t('unreachable.retry'));
  // Le geste que la personne ferait dans Grist, sans la liste des webhooks (il n'en a pas besoin : la file est celle du document).
  const unblock = tab === 'send'
    ? el('button', { class: 'btn', type: 'button', 'data-clear-queue': '', onclick: ev => clearQueueFrom(ev.currentTarget, done, tab) }, icon('unblock'), t('unreachable.queue.button'))
    : null;
  const list = keys => el('ol', { class: 'small' }, keys.map(key => el('li', {}, t(key))));
  const fold = (title, ...nodes) => el('details', {}, el('summary', { class: 'small' }, t(title)), ...nodes);
  // Les réglages d'envoi de Grist (webhooks) ne passent pas par le widget : seul l'onglet Envoyer a de quoi les montrer. Ouvert d'emblée :
  // c'est ce qui débloque la personne en attendant.
  const inGrist = tab === 'send' ? fold('unreachable.grist.title', list(['unreachable.grist.1', 'unreachable.grist.2', 'unreachable.grist.3'])) : null;
  if (inGrist) inGrist.open = true;
  const admin = fold('unreachable.admin.title', el('p', { class: 'small' }, t('unreachable.admin.body')));
  if (tab === 'send') watchWebhooks(view, status);
  return el('div', { 'data-unreachable': tab },
    message('err', errorText(e), t('unreachable.title')), el('div', { class: 'card-actions' }, retry, unblock), status, done, inGrist, admin,
    el('div', { class: 'form' }, diagnosticBlock()));
}

// « Débloquer la file d'envoi » depuis le panneau : la file d'envoi de Grist est commune au document, un envoi en échec (réception
// supprimée, webhook effacé à la main : Grist ne l'arrête pas pour autant) retient tous les autres, et ses requêtes de gestion
// (liste des webhooks comprise) attendent la même serrure du document, 15 secondes au plus chacune. Vider cette file ne demande
// pas la liste des webhooks : une seule requête. Après, les lots des exports servis sont marqués à renvoyer (ce qui était en
// attente est perdu pour les destinataires qui existent encore), puis l'onglet est rechargé. Rien n'est tu : un refus ou un
// silence de Grist est dit, la file reste comme elle est.
async function clearQueueFrom(button, done, tab) {
  const asked = { title: t('unreachable.queue.title'), body: t('unreachable.queue.body.1'), details: [t('unreachable.queue.body.why'), t('unreachable.queue.body.2')] };
  if (!(await confirmDialog({ ...asked, confirmLabel: t('unreachable.queue.confirm') }))) return;
  button.disabled = true;
  done.textContent = t('unreachable.queue.running');
  try {
    await clearWebhookQueue();
  } catch (e) {
    noteError(e);
    done.textContent = t('unreachable.queue.failed', { cause: errorText(e) });
    button.disabled = false;
    return;
  }
  let marked = true;
  try { await markServedToResend(); } catch (e) { noteError(e); marked = false; }
  queueCleared = { at: new Date(), marked };
  await select(tab);
}

// Onglet Envoyer : relit la liste des webhooks toutes les AUTO_RETRY_MS ; dès qu'elle revient, l'onglet se charge. S'arrête quand
// l'écran n'est plus celui-ci, ou après AUTO_RETRIES essais. Une page cachée n'essaie pas (et ne compte pas).
function watchWebhooks(view, status, tries = 0) {
  setTimeout(async () => {
    if (!view.isConnected) return;
    if (document.hidden) return watchWebhooks(view, status, tries);
    const back = (await isOwnerHere()) !== null;
    if (!view.isConnected) return;
    if (back) return select('send');
    status.textContent = tries + 1 < AUTO_RETRIES
      ? t('unreachable.last', { time: new Date().toLocaleTimeString(LANG), s: AUTO_RETRY_MS / 1000 })
      : t('unreachable.stopped');
    if (tries + 1 < AUTO_RETRIES) watchWebhooks(view, status, tries + 1);
  }, AUTO_RETRY_MS);
}

function showHome(notOwner = false) {
  for (const button of document.querySelectorAll('[data-tab]')) button.setAttribute('aria-selected', 'false');
  const tile = (tab, title, desc) => el('button', { class: 'tile', type: 'button', onclick: () => select(tab) },
    el('span', { class: 'tile-title' }, title), el('span', { class: 'tile-desc' }, desc));
  showScreen(el('h2', { class: 'home-title' }, t('home.title')),
    notOwner ? message('info', t('home.notOwner')) : null,
    el('div', { class: 'tiles' }, tile('send', t('home.send'), t('home.send.desc')), tile('receive', t('home.receive'), t('home.receive.desc'))),
    roleGuide({}));
}

// Réglages, en deux groupes : ce qui ne vaut que pour la personne sur ce navigateur (langue, thème), puis ce qui touche le
// document (table d'état, diagnostic). Une ligne par réglage, son nom à gauche ; les crédits sont repliés en bas.
const settingRow = (name, ...content) => el('div', { class: 'set-row' }, el('span', { class: 'set-name' }, name), content);

function openSettings() {
  const radios = (name, title, values, current, onPick) => el('div', { class: 'radios', role: 'radiogroup', 'aria-label': title }, values.map(([value, label]) =>
    el('label', {}, el('input', { type: 'radio', name, value, checked: value === current, onchange: e => onPick(value, e.target) }), label)));
  // Langue non retenue (stockage refusé) : le choix revient à la langue en cours.
  const lang = radios('lang', t('settings.lang'), [['fr', 'Français'], ['en', 'English']], LANG, (picked, input) => {
    if (writePref('lang', picked)) location.reload();
    else { input.checked = false; /** @type {HTMLInputElement} */ (document.querySelector(`input[name="lang"][value="${LANG}"]`)).checked = true; }
  });
  const theme = radios('theme', t('settings.theme'), [['system', t('settings.theme.system')], ['light', t('settings.theme.light')], ['dark', t('settings.theme.dark')]],
    readPref('theme') || 'system', (picked) => { writePref('theme', picked); applyTheme(); });
  openModal({
    title: t('settings.title'), width: 400,
    body: el('div', { class: 'form settings' },
      el('h3', { class: 'set-group' }, t('settings.group.me')),
      settingRow(t('settings.lang'), lang), settingRow(t('settings.theme'), theme),
      el('h3', { class: 'set-group' }, t('settings.group.doc')),
      statusRow(), diagnosticBlock(), creditsFold()),
  });
}

function creditsFold() {
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const credits = [
    [t('settings.credits.author'), 'Grist Factory'],
    [t('settings.credits.site'), link('https://grist-factory.fr', 'grist-factory.fr')],
    [t('settings.credits.license'), link('https://www.gnu.org/licenses/gpl-3.0.html', 'GNU GPL v3.0')],
    [t('settings.credits.version'), VERSION],
  ];
  return el('details', { class: 'set-credits' }, el('summary', {}, t('settings.credits.fold', { version: VERSION })),
    el('dl', { class: 'fiche small' }, credits.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
}

// Diagnostic à copier (voir diagnostic.js) : relu à l'ouverture des Réglages, visible avant d'être copié, avec ce qu'il
// contient et ne contient pas. Copie refusée par le navigateur : le texte s'ouvre, sélectionné.
function diagnosticBlock() {
  const area = el('textarea', { class: 'code', readonly: true, rows: 8, spellcheck: 'false', 'aria-label': t('settings.diag') });
  const shown = el('details', { class: 'set-diag' }, el('summary', { class: 'small' }, t('settings.diag.show')),
    el('p', { class: 'muted small' }, t('settings.diag.help')), area);
  const out = el('div', { class: 'out' });
  const text = diagnostic().catch((e) => { out.append(message('err', errorText(e))); return ''; });
  text.then((value) => { area.value = value; });
  const copy = el('button', { class: 'btn btn-small', type: 'button', title: t('settings.diag.help'), onclick: async () => {
    const value = await text;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      copy.lastChild.textContent = t('common.copied');
      setTimeout(() => { copy.lastChild.textContent = t('settings.diag.copy'); }, 1500);
    } catch (e) {
      shown.open = true;
      area.select();
    }
  } }, icon('copy'), t('settings.diag.copy'));
  return [settingRow(t('settings.diag'), copy), out, shown];
}

async function start() {
  document.getElementById('boot')?.remove(); // le texte de secours d'index.html : ce module tourne, il n'a plus lieu d'être
  installSafetyNet();
  startEngine({ port: syncPort, version: VERSION }); // le moteur parle à Grist par ce port (js/sync-port.js), noms de tables d'avant
  applyTheme();
  translatePage();
  $('settings').addEventListener('click', openSettings);
  // Les onglets, grisés dans index.html tant que personne ne les écoute, sont rendus ici.
  for (const button of tabButtons()) {
    button.addEventListener('click', () => { picked = button.dataset.tab; if (ready) select(picked); });
    setOff(button, '');
  }

  if (window.parent === window) return showStartProblem(t('start.outside'), { outside: true });
  try {
    await loadPluginApi();
  } catch (e) {
    return showStartProblem(t('start.network', { origin: e.message }), { reload: true });
  }
  grist.ready({ requiredAccess: 'full' });
  // Sans accès complet, Grist refuse la lecture ; sans réponse du tout, Grist est injoignable.
  try {
    await Promise.race([grist.docApi.fetchTable('_grist_Tables'), sleep(START_MS).then(() => { throw new Error('timeout'); })]);
  } catch (e) {
    return showStartProblem(t(e.message === 'timeout' ? 'start.slow' : 'start.access'), { reload: true, access: true });
  }

  startAutoConsolidation(refreshTarget);
  startAutoCatchUp(refreshSource, { frozen: repairFrozen });
  startOfferNotice($('offer'), useOffer);
  try {
    await openFirstScreen();
  } catch (e) {
    // Document illisible juste après la sonde (rechargé par Grist, réseau) : rien ne s'affiche
    // sinon. L'erreur est montrée, la console n'en garde que la trace.
    console.warn(e);
    showStartProblem(t('start.failed', { detail: errorText(e) }), { reload: true });
  }
}

// Une invitation arrivée d'un autre onglet du navigateur (tab-link.js) : l'onglet Recevoir, puis l'assistant sur son
// code. Rend faux, sans rien ouvrir, quand un assistant l'est déjà (l'avis reste affiché).
async function useOffer(code) {
  await select('receive');
  if (document.querySelector('.scrim')) return false;
  receiveOffered(code);
  return true;
}

// Onglet choisi pendant le démarrage : il est ouvert à la place du premier écran (vu au test : le
// premier écran, choisi plus tard, l'écrasait).
let picked = null;
let ready = false;

// L'onglet du rôle que le document tient déjà, null s'il n'en tient aucun (l'accueil).
async function roleTab(schema, journals) {
  if (wizardAsked('reception')) return 'receive'; // « Accepter une invitation » demandé juste avant le rechargement des règles
  if (wizardAsked('export') && ownsSync(schema)) return 'send'; // « Nouvel export » demandé juste avant le rechargement des règles
  // Échange dont le formulaire de retour vient d'être publié : l'assistant reprend dans Envoyer.
  // Le journal de retour d'un Échange fait partie de l'envoi : il n'ouvre pas Recevoir.
  const backLink = readSourceNote(schema).invitations.some(inv => inv.journal && !inv.ready);
  if (!backLink && journals.some(r => !r.note.retour)) return 'receive';
  // Une table Synchro sans export (posée par protectSync, puis l'assistant fermé) ne dit pas que ce document envoie : l'accueil.
  if ((ownsSync(schema) && readSourceNote(schema).exports.length) || await lostSynchro(schema)) return 'send';
  return (await readLost()).length ? 'receive' : null;
}

// Premier écran : l'onglet choisi, sinon celui du rôle que le document tient déjà, sinon l'accueil.
// Tout ce qui se lit dans Grist passe AVANT `ready` : de là au dessin, plus aucune attente. Vu au parcours complet, serveur
// chargé : un onglet cliqué pendant ces lectures (la liste des webhooks) était dessiné par son clic, puis recouvert par l'accueil.
async function openFirstScreen() {
  const schema = await readSchema();
  const journals = receivedJournals(schema);
  const tab = picked || await roleTab(schema, journals);
  const notOwner = !picked && !tab && await isOwnerHere() === false;
  ready = true;
  if (picked || tab) await select(picked || tab);
  else showHome(notOwner);
  if (journals.length) consolidateAll();
  await showNews(schema, journals);
}

// Les nouveautés, une fois par version : seulement dans un document déjà installé (reçoit ou envoie), jamais pendant un
// assistant ni sans pouvoir écrire (un lecteur ne renforce rien).
async function showNews(schema, journals) {
  const installed = journals.length || (ownsSync(schema) && readSourceNote(schema).exports.length);
  if (!installed || newsSeen() || document.querySelector('.scrim') || isReadOnly()) return;
  const [source, receptions] = await Promise.all([reinforceFacts().catch(() => ({})), reinforceReceptions().catch(() => 0)]);
  if (document.querySelector('.scrim')) return;
  openNews({ facts: { exports: 0, people: 0, invitations: 0, ...source, receptions }, onGo: tab => select(tab) });
}

start();
