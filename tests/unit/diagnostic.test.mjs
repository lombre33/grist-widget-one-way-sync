// Diagnostic à copier : ce qu'il dit, et surtout ce qu'il ne dit jamais (adresses, clés, courriels).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catchFact, diagnosticText, exportFacts, hookFacts, journalFacts, progressFact } from '../../js/engine/logic/diagnostic.js';
import { format } from '../../js/i18n.js';

// Le texte comme le port le donnerait, dans une langue, sans les espaces insécables de la typographie française.
const plain = lang => (key, vars) => format(lang, key, vars).replace(/[\u00a0\u202f]/g, ' ');
const t = plain('fr');

const KEY = 'AbCdEfGhIjKlMnOpQrStUv';
const hook = {
  id: 'f00dcafe-1234-5678',
  fields: { enabled: true, url: `https://g.fr/api/s/${KEY}/tables/Journal_x/records?flat=1`, memo: 'ana@exemple.fr · doc123 · Annuaire' },
  usage: { status: 'retrying', numWaiting: 3, lastSuccessTime: 1760000000000, lastFailureTime: 1760000060000, lastHttpStatus: 400,
    lastErrorMessage: `Invalid column "Tel" at https://g.fr/api/s/${KEY}/tables/Journal_x/records`, lastEventBatch: { attempts: 4 } },
};
const exp = {
  id: '0123456789abcdef', name: 'Annuaire', echange: true, renforce: true,
  tables: [{ table: 'Contacts', columns: [{ id: 'Nom' }, { id: 'Tel' }], filter: { conds: [] } }],
  lost: ['Villes'], changed: ['Contacts.Tel'], invitations: [{ secret: 'chut' }], late: ['Contacts'], lists: [], recipients: [hook],
};
const note = {
  export: 'fedcba9876543210', mode: 'echange', name: 'Annuaire', secret: 'chut', pub: 'B'.repeat(80), from: { email: 'bob@exemple.fr', docId: 'docXYZ' },
  tables: [{ table: 'Contacts', dest: 'Annuaire' }], refused: ['Pays'], missing: { Contacts: 2 }, big: {}, suspect: { n: 4, at: 1760000000, flood: 1760000000 },
  sceau: 'abcd1234', reserve: true, renforce: true,
};

test('destinataire : état d\'envoi seulement, erreur sans la clé du formulaire', () => {
  const facts = hookFacts(hook);
  assert.equal(facts.id, 'f00dcafe');
  assert.deepEqual([facts.enabled, facts.status, facts.waiting, facts.http, facts.attempts], [true, 'retrying', 3, 400, 4]);
  assert.equal(facts.success, '2025-10-09T08:53:20Z');
  assert.ok(!JSON.stringify(facts).includes(KEY.slice(4)));
  assert.ok(!JSON.stringify(facts).includes('ana@'));
  assert.deepEqual(hookFacts({ id: 'x', fields: { enabled: false } }), { id: 'x', enabled: false, status: '', waiting: 0, success: '', failure: '', http: 0, error: '', attempts: 0 });
});

test('erreur de Grist : adresse, document, équipe et jeton retirés ; dates absurdes sans exception', () => {
  const error = 'request to https://grist.exemple.fr/o/equipe-x/api/docs/aBcDeFgHiJkLmNoPqRsTuV/tables/T/records?auth=eyJhbGciOiJIUzI1NiJ9.abc failed, Bearer eyJhbGciOiJIUzI1NiJ9 doc aBcDeFgHiJkLmNoPqRsTuV';
  const facts = hookFacts({ id: 'h', fields: { enabled: true }, usage: { lastErrorMessage: error, lastSuccessTime: NaN, lastFailureTime: 1e20 } });
  for (const secret of ['equipe-x', 'aBcDeFgHiJkLmNoPqRsTuV', 'eyJhbGci', 'grist.exemple.fr']) assert.ok(!facts.error.includes(secret), secret);
  assert.ok(facts.error.includes('[adresse]') && facts.error.includes('Bearer …'));
  assert.deepEqual([facts.success, facts.failure], ['', ''], 'une date impossible est omise');
  assert.ok(hookFacts({ id: 'h', usage: { lastErrorMessage: 'x'.repeat(500) } }).error.length <= 160);
});

test('texte : exports, réceptions, erreurs, sans secret, clé, courriel ni document', () => {
  const text = diagnosticText({
    version: '0.12.0', served: 'bêta', origin: 'https://g.fr', access: 'owner', at: 1760000000000, agent: 'Navigateur',
    source: { ownerOnly: false, unsafe: 1, charge: '', kinds: { cles: 1, lot: 1 }, exports: [exportFacts(exp, t), exportFacts({ id: 'e2', name: 'Vide', public: true }, t)] },
    target: { compare: false, journals: [journalFacts({ journal: 'Journal_annuaire', note, signed: 'k', results: [undefined, { table: 'Contacts', error: 'x', text: `HTTP 403 /api/s/${KEY}` }], offers: 1, t })] },
    errors: [{ at: 1760000000000, text: 'Lien refusé' }], t,
  });
  for (const secret of [KEY.slice(4), 'ana@', 'bob@', 'chut', 'docXYZ', 'doc123', 'B'.repeat(20), 'abcd1234']) assert.ok(!text.includes(secret), secret);
  for (const said of ['Diagnostic Sync+ 0.12.0 (bêta)', 'Instance : https://g.fr', 'Export 01234567 « Annuaire » (echange, renforcé)',
    'tables : Contacts (2 col., filtre)', 'tables introuvables : Villes', 'colonnes changées : Contacts.Tel', 'lots coupés : Contacts',
    'destinataire f00dcafe : actif, retrying, file 3', 'HTTP 400, 4 essais, « Invalid column', 'Export e2 « Vide » (public)', 'aucun destinataire',
    'Webhooks sur Synchro sans filtre reconnu : 1', 'Lignes de Synchro : cles 1, lot 1', 'rythme lent',
    'Réception Journal_annuaire (export fedcba98, echange, renforcé)', 'tables : Contacts → Annuaire', 'tables refusées : 1', 'tables proposées : 1',
    'signée : oui, sceau : oui, réservée aux éditeurs : en attente', 'lignes manquantes : Contacts: 2', 'arrivées suspectes : 4 (', ', flot)',
    'erreurs : Contacts: HTTP 403 /api/s/AbCd…', 'Lien refusé']) assert.ok(text.includes(said), said);
  const light = diagnosticText({ version: '0.12.0', origin: '', readOnly: false, owner: false, source: null, target: { compare: false, look: true, journals: [journalFacts({ journal: 'Journal_annuaire', note, signed: 'k', offers: 0, t })] }, errors: [], t });
  assert.ok(light.includes('dernière ligne du journal') && !light.includes('rythme lent'), 'comparaison refusée, coup d\'œil léger en service');
});

test('texte : document sans export ni réception', () => {
  const text = diagnosticText({ version: '1', served: 'officielle', origin: '', access: 'reader', at: 0, agent: '', source: null, target: { journals: [] }, t });
  assert.ok(text.includes('Aucun export (pas de table Synchro).'));
  assert.ok(text.includes('Aucune réception.'));
  assert.ok(text.includes('Instance : inconnue'));
  assert.ok(text.endsWith('Aucune.'));
  const owner = diagnosticText({ version: '1', served: '', origin: '', access: '', at: 0, agent: '', source: { ownerOnly: true, exports: [], charge: 'budget atteint' }, target: null, t });
  assert.ok(owner.includes('lecture réservée aux propriétaires') && owner.includes('Aucun export.') && owner.includes('Renvoi en cours : budget atteint'));
  assert.equal(journalFacts({ journal: 'J', note: { export: 'e' }, t }).reserve, 'non');
  assert.equal(journalFacts({ journal: 'J', note: { export: 'e', reserve: true, reserved: true, ended: 10 }, t }).reserve, 'posée');
});

test('avancement, rattrapage et arrivées : en une phrase, sans adresse ni identifiant entier', () => {
  assert.equal(progressFact(null, 100, t), '');
  const prog = { exp: '0123456789abcdef', table: 'Contacts', done: 12400, total: 30000, lots: 62, lotsTotal: 150, last: 1000 };
  assert.equal(progressFact(prog, 1042.4, t), 'export 01234567, 12400 sur 30000 lignes, 62 lots sur environ 150, dernier lot il y a 42 s');
  assert.equal(catchFact({ at: 0, why: '', running: false }, t), 'pas encore passé');
  assert.equal(catchFact({ at: 1760000000000, why: 'blocked', running: false }, t), 'dernier passage 2025-10-09T08:53:20Z (bloqué : un destinataire est en erreur)');
  assert.equal(catchFact({ at: 1760000000000, why: 'sent', running: true }, t), 'dernier passage 2025-10-09T08:53:20Z (a renvoyé), en cours');
  const facts = journalFacts({ journal: 'Journal_x', note, stats: { n: 412, last: 1760000000, raw: 3 }, t });
  assert.equal(facts.arrival, '412 lignes, dernière arrivée 2025-10-09T08:53:20Z, 3 envois bruts pas encore recopiés');
  assert.equal(journalFacts({ journal: 'Journal_x', note, t }).arrival, '', 'journal illisible : rien');
  const text = diagnosticText({
    version: '0.12.3', served: 'x', origin: 'https://g.fr', access: 'owner', at: 1760000000000, agent: 'test',
    source: { ownerOnly: false, exports: [], unsafe: 0, charge: '', progress: progressFact(prog, 1042, t), catchUp: 'pas encore passé', kinds: {} },
    target: { journals: [facts], compare: true, visible: false }, t,
  });
  assert.match(text, /Avancement : export 01234567, 12400 sur 30000 lignes/);
  assert.match(text, /Rattrapage : pas encore passé/);
  assert.match(text, /journal : 412 lignes, dernière arrivée/);
  assert.match(text, /Page visible : non \(la recopie attend\)/);
});

test('texte en anglais : mêmes lignes, aucun mot de français laissé, mêmes secrets absents', () => {
  const en = plain('en');
  const text = diagnosticText({
    version: '0.12.0', served: 'beta', origin: 'https://g.fr', access: 'editor', at: 1760000000000, agent: 'Browser',
    source: { ownerOnly: true, unsafe: 0, charge: '', kinds: {}, exports: [exportFacts(exp, en)] },
    target: { compare: true, visible: true, journals: [journalFacts({ journal: 'Journal_annuaire', note, signed: 'k', offers: 0, stats: { n: 5, last: 0, raw: 1 }, t: en })] },
    errors: [], t: en,
  });
  for (const said of ['Sync+ diagnostic 0.12.0 (beta)', 'Access: editor', '== Send', '== Receive', '== Recent errors', 'Export 01234567 “Annuaire” (exchange, reinforced)',
    'tables: Contacts (2 cols, filter)', 'changed columns: Contacts.Tel', 'recipient f00dcafe: active, retrying, queue 3', '5 rows, no arrival date, 1 raw sends not copied yet',
    'Reception Journal_annuaire (export fedcba98, exchange, reinforced)', 'signed: yes, seal: yes, reserved for editors: waiting', 'Page visible: yes', 'None.']) assert.ok(text.includes(said), said);
  for (const french of ['destinataire', 'Aucun', 'colonnes', 'réservée', 'Droits', 'Navigateur']) assert.ok(!text.includes(french), french);
  for (const secret of [KEY.slice(4), 'ana@', 'bob@', 'chut', 'docXYZ', 'doc123', 'B'.repeat(20), 'abcd1234']) assert.ok(!text.includes(secret), secret);
});
