// Ce que partagent le parcours complet (run.mjs), l'outillage des autres essais (harness.mjs) et les outils de
// diagnostic (tools/) : le widget servi en local, et la préparation d'un document SOURCE ou CIBLE avec le widget
// posé, avec le formulaire publié qu'on y retrouve. Un seul texte pour chacun : un correctif vaut pour tous les essais.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };

// Le widget servi en local. L'instance de test est ajoutée à la liste des instances autorisées (config.js) et à la
// politique de sécurité (index.html), comme le ferait une instance qui héberge sa propre copie. `adjust(chemin,
// corps)` rend le corps à servir : un essai y change une constante (un budget, un délai) quand son scénario l'exige.
// `root` : le dossier servi (le dépôt d'ici par défaut ; l'essai de montée de version y met l'Alpha extraite de git).
export async function serveWidget({ env, port, root = ROOT, adjust = (path, body) => body, news = () => false }) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    try {
      let body = await readFile(join(root, path));
      if (path === '/index.html') body = String(body).replaceAll('https://grist.numerique.gouv.fr', `${env.grist} https://grist.numerique.gouv.fr`);
      if (path === '/js/config.js') body = String(body).replace('GRIST_ORIGINS = [', `GRIST_ORIGINS = ['${env.grist}', `);
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      // La fenêtre des nouveautés (js/news.js) s'ouvre une fois par version dans un document installé : elle gênerait tous les
      // essais, sauf celui qui la regarde (`news()` vrai).
      if (path === '/js/news.js' && !news()) body = String(body).replace("readPref('news') === NEWS_VERSION", 'true');
      res.end(adjust(path, body));
    } catch (e) {
      res.writeHead(404); res.end();
    }
  });
  await new Promise(resolve => server.listen(port, resolve));
  return server;
}

// Choisit un onglet du widget (`frame` : le cadre du widget). Juste après l'ouverture de la page, la barre d'onglets
// est déjà là (elle est dans index.html) alors que les modules du widget se chargent encore : un clic donné à ce
// moment n'est entendu par personne, et le premier écran du widget reste affiché (vu le 11 novembre : l'essai
// attendait un texte de Recevoir devant l'onglet Envoyer). L'onglet est donc cliqué jusqu'à ce qu'il soit choisi.
export async function pickTab(frame, name, timeout = 30000) {
  const tab = frame.getByRole('tab', { name });
  const chosen = async () => await tab.getAttribute('aria-selected', { timeout }).catch(() => null) === 'true';
  const end = Date.now() + timeout;
  while (!(await chosen())) {
    if (Date.now() > end) throw new Error(`Onglet « ${name} » jamais choisi`);
    await tab.click({ timeout });
    for (let i = 0; i < 20 && !(await chosen()); i++) await new Promise(resolve => setTimeout(resolve, 100));
  }
}

// L'API REST de Grist (préparation et vérifications seulement) : `api(méthode, chemin, corps)` et `applyActions(doc, actions)`.
export function gristApi(env) {
  const team = `${env.grist}/o/${env.team}`;
  const api = async (method, path, body) => {
    const res = await fetch(`${team}/api${path}`, {
      method, headers: { Authorization: `Bearer ${env.apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  return { api, applyActions: (doc, actions) => api('POST', `/docs/${doc}/apply`, actions) };
}

// Les gestes d'une personne dans le widget, partagés par le parcours complet et l'essai de montée de version : les repères de la
// page (cadre du widget, boutons, fenêtre), l'ouverture de la page, le test d'un lien de formulaire, la réponse collée côté SOURCE,
// l'invitation acceptée côté CIBLE.
export async function openMore(frame) {
  const closed = frame.locator('details.more-actions:not([open]) > summary');
  for (let left = await closed.count(); left > 0; left = await closed.count()) await closed.first().click();
}

export function gestures({ page, env }) {
  const widget = () => page.frameLocator('iframe').first();
  const button = name => widget().getByRole('button', { name, exact: true });
  const dialog = () => widget().getByRole('dialog');
  const dialogButton = name => dialog().getByRole('button', { name, exact: true });
  // Ouvre « Plus d'actions » de chaque carte de réception (boutons rares : refaire le lien, effacer l'historique, copier l'état,
  // arrêter). Le widget garde ce choix d'un dessin à l'autre : on n'y clique que s'il est fermé.
  const moreActions = () => openMore(widget());
  // Étape « Contenu » de l'assistant d'export : tout y est replié. `openColumns` déplie le choix des colonnes (avec les colonnes
  // Référence) de chaque table, `openAdvanced` le réglage avancé (ce qui part avec les données, les futures colonnes).
  // L'étape se dessine après des lectures : on attend qu'elle soit là avant de compter ce qui est replié.
  async function openColumns() {
    await dialog().locator('.table-block > .block-actions > button', { hasText: 'Choisir les colonnes' }).first().waitFor({ timeout: 30000 });
    const closed = dialog().locator('.table-block > .block-actions > button[aria-expanded="false"]', { hasText: 'Choisir les colonnes' });
    for (let left = await closed.count(); left > 0; left = await closed.count()) await closed.first().click();
  }
  async function openAdvanced() {
    await dialog().locator('details.adv > summary').waitFor({ timeout: 30000 });
    const closed = dialog().locator('details.adv:not([open]) > summary');
    if (await closed.count()) await closed.click();
  }
  async function openWidget(url) {
    await page.goto(url);
    await widget().locator('.topbar').waitFor({ timeout: 30000 });
  }
  // Colle un lien de formulaire dans la fenêtre, le teste et rend le code à transmettre.
  async function testLink(label, link, ok) {
    await dialog().getByLabel(label).fill(link);
    await dialogButton('Tester le lien').click();
    await dialog().getByText(ok).waitFor();
    return dialog().locator('textarea.code').first().inputValue();
  }
  // SOURCE : « Coller la réponse », vérifiée (la fiche donne l'adresse de la personne qui a répondu).
  async function pasteReply(reply) {
    await button('Coller la réponse').click();
    await dialog().locator('textarea.code').first().fill(reply);
    await dialogButton('Vérifier').click();
    await dialog().getByText(env.email).waitFor();
  }
  // CIBLE : « Accepter une invitation », code collé, table reçue nommée.
  async function acceptInvitation(code, table = 'Annuaire') {
    await button('Accepter une invitation').click();
    await dialog().locator('textarea.code').first().fill(code);
    await dialogButton('Continuer').click();
    await dialog().getByLabel('Nom de la nouvelle table pour Contacts').fill(table);
    await dialogButton('Continuer').click();
  }
  return { widget, button, dialog, dialogButton, moreActions, openColumns, openAdvanced, openWidget, testLink, pasteReply, acceptInvitation };
}

// Documents et formulaires, au-dessus de l'API de Grist de l'essai : `api`, `applyActions`, `records` et `waitFor`
// viennent de l'essai ; `widgetUrl` est l'adresse du widget servi par `serveWidget`.
export function docTools({ env, api, applyActions, records, waitFor, widgetUrl }) {
  const team = `${env.grist}/o/${env.team}`;
  const tableRef = async (doc, tableId) => (await records(doc, '_grist_Tables')).find(t => t.tableId === tableId).id;

  // Document avec le widget posé sur sa table Table1 (page « Synchro »). `access` : niveau déjà accordé au widget
  // ('none' : Grist demande l'accès complet, que le widget réclame).
  async function newDocWithWidget(name, setup, access = 'full') {
    const workspace = (await api('GET', `/orgs/${env.team}/workspaces`))[0].id;
    const doc = await api('POST', `/workspaces/${workspace}/docs`, { name });
    if (setup) await applyActions(doc, setup);
    const view = (await applyActions(doc, [['CreateViewSection', await tableRef(doc, 'Table1'), 0, 'record', null, null]])).retValues[0];
    await applyActions(doc, [
      ['UpdateRecord', '_grist_Views', view.viewRef, { name: 'Synchro' }],
      ['UpdateRecord', '_grist_Views_section', view.sectionRef, {
        parentKey: 'custom', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: widgetUrl, access, renderAfterReady: false }) }),
      }],
    ]);
    return { doc, url: `${team}/doc/${doc}/p/${view.viewRef}` };
  }

  const pageOf = async (doc, viewRef) => (await records(doc, '_grist_Pages')).find(p => p.viewRef === viewRef);
  const publishedForms = async doc => (await records(doc, '_grist_Views_section')).filter(sc => JSON.parse(sc.shareOptions || '{}').publish);
  // Clé de la page d'un formulaire (une par page partagée), lue dans la base du serveur de test ; Grist l'enregistre
  // juste après le partage.
  async function formKey(doc, form) {
    const { shareRef } = await pageOf(doc, form.parentId);
    const share = (await records(doc, '_grist_Shares')).find(sh => sh.id === shareRef);
    return waitFor(() => {
      try {
        return execFileSync('docker', ['exec', env.container, 'python3', '-c',
          `import sqlite3;print(sqlite3.connect('/persist/home.sqlite3').execute("select key from shares where link_id=?",("${share.linkId}",)).fetchone()[0])`]).toString().trim();
      } catch (e) {
        return null;
      }
    }, 'clé du formulaire enregistrée', 10000);
  }
  const formLink = async (doc, form) => `${team}/forms/${await formKey(doc, form)}/${form.id}`;
  return { tableRef, newDocWithWidget, pageOf, publishedForms, formKey, formLink };
}
