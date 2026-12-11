// Essai : la colonne de rattachement d'une table existante (fenêtre de correspondance de la CIBLE, `mappingBlock` de js/target/dest.js).
// Pas de Grist : l'écran réel est chargé dans Chromium avec un schéma d'ici tiré à la main. Il vérifie, comme une personne le ferait, ce que la
// V0.31.4 change : la colonne de rattachement doit RECEVOIR une colonne envoyée ; la liste ne propose que celles-là, se refait quand on range
// autrement une colonne envoyée, retire un choix qui ne tient plus (en le disant) et nomme, au besoin, la colonne qui pose problème.
// Le cas d'Antoine (11 décembre) : des lignes déjà là chez la CIBLE, une clé commune avec la SOURCE, une nouvelle colonne « Montant ».
// Mode d'emploi : node tests/e2e/tools/probe-match-list.mjs   (SHOTS=<dossier> pour des captures)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    const body = path === '/' ? '<!doctype html><html lang="fr"><head><link rel="stylesheet" href="/css/style.css"></head><body><div id="root" style="max-width:640px;padding:16px"></div></body></html>'
      : await readFile(join(root, path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'text/html' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const page = await (await browser.newContext({ locale: 'fr-FR' })).newPage();
const problems = [];
page.on('pageerror', e => problems.push(String(e)));
page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
await page.goto(base);

// Ce que la SOURCE envoie : la clé « Code » (Texte) et « Montant » (Numérique). Ce qu'il y a ici : Code, Libelle, Courriel, Telephone.
await page.evaluate(async () => {
  const { mappingBlock } = await import('/js/target/dest.js');
  const col = (colId, type = 'Text') => ({ colId, type, isFormula: false });
  const schema = { columns: () => [col('Code'), col('Libelle'), col('Courriel'), col('Telephone'), col('id_sync')] };
  const sent = [{ id: 'Code', type: 'Text' }, { id: 'Montant', type: 'Numeric' }];
  window.block = mappingBlock(schema, 'Factures', 'Clients', sent);
  document.getElementById('root').append(window.block.node);
});

const root$ = page.locator('#root');
const pick = async (label, option) => {
  await root$.getByRole('button', { name: new RegExp(`^${label} :`) }).click();
  await root$.getByRole('option', { name: option, exact: true }).click();
};
const options = async (label) => {
  await root$.getByRole('button', { name: new RegExp(`^${label} :`) }).click();
  const names = await root$.getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  return names;
};
const read = () => page.evaluate(() => { try { return { ok: window.block.read() }; } catch (e) { return { error: e.message, vars: e.vars }; } });
const noteText = () => root$.locator('.fit-notes').allTextContents().then(a => a.join(' ').replace(/\s+/g, ' ').trim());
const MATCH = 'Rattacher les lignes déjà là par la colonne';

// 1. D'emblée : « Code » va dans « Code » (même nom), « Montant » dans une nouvelle colonne. Seule « Code » peut rattacher.
assert.deepEqual(await options(MATCH), ['Ne pas rattacher', 'Code'], 'seule la colonne qui reçoit une colonne envoyée est proposée');
let notes = await noteText();
assert.match(notes, /Aucune colonne envoyée ne va pour l.instant dans\s:\sLibelle, Courriel, Telephone/, 'les autres colonnes sont dites');
if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'rattachement-1-propose.png'), fullPage: true });

// 2. Le cas d'Antoine : rattacher par la clé, les montants arrivent dans une nouvelle colonne, sur la bonne ligne.
await pick(MATCH, 'Code');
assert.deepEqual(await read(), { ok: { map: { Code: 'Code', Montant: 'Montant' }, match: 'Code' } });

// 3. Changer où va « Code » : « Code » ne reçoit plus rien, le rattachement est retiré, et c'est dit (plus de piège à l'enregistrement).
await pick('Code', 'Courriel');
assert.deepEqual(await options(MATCH), ['Ne pas rattacher', 'Courriel'], 'la liste suit le rangement');
assert.equal(await root$.getByRole('button', { name: new RegExp(`^${MATCH} :`) }).textContent(), 'Ne pas rattacher', 'le choix qui ne tient plus est retiré');
notes = await noteText();
assert.match(notes, /«\sCode\s»\sne reçoit plus aucune colonne envoyée/, 'le retrait est dit, avec le nom');
assert.deepEqual(await read(), { ok: { map: { Code: 'Courriel', Montant: 'Montant' }, match: '' } }, 'rien à enregistrer qui échoue');
if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'rattachement-2-retire.png'), fullPage: true });

// 4. Une clé qui s'appelle autrement : tant que « Code » (envoyée) ne va pas dans « Telephone », « Telephone » ne rattache rien.
assert.ok(!(await options(MATCH)).includes('Telephone'));
await pick('Code', 'Telephone');
await pick(MATCH, 'Telephone');
assert.deepEqual((await read()).ok, { map: { Code: 'Telephone', Montant: 'Montant' }, match: 'Telephone' });
assert.ok(!/ne reçoit plus/.test(await noteText()), 'un choix fait à la main efface l\'avis de retrait');

// 5. Filet : si le choix ne tenait plus sans que la liste se soit refaite, l'enregistrement nomme la colonne (jamais un message sans nom).
const refused = await page.evaluate(async () => {
  const { t } = await import('/js/i18n.js');
  const fields = window.block.node.querySelectorAll('.pick-field');
  fields[fields.length - 1].setItems([{ value: 'Courriel', label: 'Courriel' }]); // force un choix que rien ne reçoit
  try { window.block.read(); return null; } catch (e) { return { code: e.message, vars: e.vars, text: t(`error.${e.message}`, e.vars) }; }
});
assert.equal(refused.code, 'matchUnmapped');
assert.deepEqual(refused.vars, { col: 'Courriel' });
assert.match(refused.text, /La colonne\s«\sCourriel\s»\sne reçoit aucune colonne envoyée/);
assert.match(refused.text, /Ne pas rattacher/);

assert.deepEqual(problems, [], 'aucune erreur dans la console');
await browser.close();
server.close();
console.log('ok · colonne de rattachement : proposée seulement si elle reçoit une colonne envoyée, retirée et dite sinon');
