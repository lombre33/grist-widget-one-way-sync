// Formules de la table Synchro et colonnes de synchro des tables envoyées (SOURCE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteColumnAction, fillKeyActions, keyTriggerAction, majleAction, missingSyncColumns, prepareSourceActions, syncColumns, syncFormulas } from '../../js/engine/logic/formulas.js';

// Corps d'une formule signée (voir signed dans formulas.js), désindenté ; la signature est
// vérifiée à part.
function bodyOf(formula) {
  const lines = formula.split('\n');
  const end = lines.indexOf('text = body()');
  return lines[0] === 'def body():' && end > 0 ? lines.slice(1, end).map(line => line.slice(2)).join('\n') : formula;
}

test('table Synchro : ses colonnes, et des formules qui nomment les tables des exports', () => {
  assert.deepEqual(syncColumns([]).map(c => c.id),
    ['Synchro_Export', 'Synchro_Table', 'Synchro_Type', 'Synchro_Colonnes', 'Synchro_Renvoi', 'Synchro_Ids', 'Synchro_Lot', 'Sync_Etat', 'Sync_Par']);
  const formulas = syncFormulas(['Villes', 'Contacts', 'Villes', 'mauvais nom']);
  const [keys, lot, { state }] = [bodyOf(formulas.keys), bodyOf(formulas.lot), formulas];
  assert.match(keys, /^if \$Synchro_Type == "empreinte":\n  import zlib\n  c = Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Table=\$Synchro_Table, Synchro_Type="complet"\)\.Synchro_Lot or ""\n  return "%d:%08x" % \(len\(c\), zlib\.crc32\(c\.encode\(\)\)\)\n/,
    'empreinte de l\'instantané public : la CIBLE ne le relit que s\'il change');
  assert.match(keys, /\nif \$Synchro_Type not in \("cles", "suivi"\): return ""\n.*\ntables = \{"Contacts": Contacts, "Villes": Villes\}\nsrc = tables\.get\(\$Synchro_Table\)/);
  assert.match(keys, /\nif \$Synchro_Type == "cles" and Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Type="echange"\)\.id: return ""\n/,
    'Échange : la liste des clés ne part pas');
  assert.match(keys, /  sums = \[zlib\.crc32\(str\(r\.id_sync\)\.encode\(\)\) for r in src\.all if r\.id_sync and keep\(r\)\]\n  return "%d:%08x" % \(len\(sums\), sum\(sums\) & 0xffffffff\)/,
    'suivi : nombre de clés et somme de leurs CRC-32, recalculés à chaque changement des clés');
  assert.match(keys, /s = Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Table=\$Synchro_Table, Synchro_Type="suivi"\)/);
  assert.match(keys, /out = \{"t": state\["t"\], "seaux": state\["seaux"\]\} if state\.get\("seaux"\) else \{\}/, 'seuls les seaux qui ont perdu une clé partent');
  assert.match(keys, /i = bisect\.bisect_right\(have, str\(ask\.get\("apres"\) or ""\)\)/, 'un morceau reprend après la dernière clé du précédent');
  assert.match(keys, /"t": state\["t"\], "cles": have\[i:i \+ 5000\], "fin": i \+ 5000 >= len\(have\)\}/, 'liste complète en morceaux, au renvoi seulement, à l\'heure du suivi');
  for (const formula of [keys, lot, state]) {
    assert.match(formula, /f = Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Table=\$Synchro_Table, Synchro_Type="filtre"\)/, 'filtre de la table lu dans sa ligne');
    assert.match(formula, /  return any\(oks\) if spec\.get\("mode"\) == "any" else all\(oks\)/, 'conditions : toutes, ou au moins une');
    assert.match(formula, /  if "conds" not in spec: return txt\(g\(r, spec\)\) == spec\["value"\]/, 'filtre d\'avant la 0.11 : texte affiché');
  }
  assert.match(lot, /rows = \[r for r in src\.all if r\.id_sync and keep\(r\)\]/, 'seules les lignes du filtre partent');
  assert.match(lot, /tables = \{"Contacts": Contacts, "Villes": Villes\}/);
  assert.match(lot, /asked = \(\$Synchro_Renvoi or ""\)\.split\(":"\)\nagain = set\(int\(i\) for i in asked\[-1\]\.split\(","\)/, 'numéros à renvoyer : la dernière partie, comme avant');
  assert.match(lot, /rest = int\(asked\[1\]\) if len\(asked\) == 3 and asked\[1\]\.isdigit\(\) else None/, 'reste annoncé : marque:reste:numéros');
  assert.match(lot, /if capped and rest is not None: lot\["restant"\] = rest/, 'seul un lot ordinaire annonce le reste');
  assert.match(lot, /if capped and not swap\.id:\n  tr = Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Table=\$Synchro_Table, Synchro_Type="suivi"\)\n  head = str\(tr\.Synchro_Ids or ""\)\.split\(":"\)\[0\]/, 'bilan : nombre de clés lu dans la ligne suivi');
  assert.match(lot, /lot\["bilan"\] = \{"n": int\(head\), "t": int\(st\["t"\]\)\}/, 'annonce : nombre de clés et heure de leur dernier changement, pas en Échange');
  // Les dernières modifications : lues sur les lignes recalculées le plus récemment (une seule lecture de RecalculLe pour toutes les lignes),
  // MajLe seulement sur ces lignes (la lire sur toutes coûtait plus de 100 ms par écriture à 10 000 lignes), début de clé et heure en secondes.
  assert.match(lot, /stamped = \[\(getattr\(r, "RecalculLe", None\) or 0, r\) for r in src\.all\]\n\s+hit = \[r for x, r in stamped if x > c or r\.id in again\]/, 'la fenêtre et les dernières modifications partagent une lecture');
  assert.match(lot, /for x, r in heapq\.nlargest\(24, stamped, key=lambda p: p\[0\]\):/, 'les 24 dernières lignes recalculées');
  assert.match(lot, /last\.append\(\[str\(r\.id_sync\)\[:10\], int\(v\(r\.MajLe\)\)\]\)/, 'début de la clé et heure de MajLe en secondes');
  assert.match(lot, /if last: lot\["bilan"\]\["r"\] = last\[:12\]/, 'douze annonces au plus');
  assert.doesNotMatch(lot.slice(lot.indexOf('stamped')).replace(/for x, r in heapq.*\n/, ''), /for r in src\.all:\n\s+.*MajLe/, 'MajLe n\'est jamais lue sur toutes les lignes');
  // Variables en minuscules : une table nommée T ou D (majuscule, comme toute table Grist) ne
  // les masque pas.
  assert.doesNotMatch(lot, /\b[A-Z] = /);
  assert.match(lot, /  cut = datetime\.datetime\.fromtimestamp\(time\.time\(\) - 5, datetime\.timezone\.utc\)/);
  assert.ok(!/NOW\(\)/.test(lot), 'pas de NOW() dans le lot : Grist le recalculerait toutes les heures');
  assert.match(lot, /lists = Synchro\.lookupRecords\(Synchro_Export=\$Synchro_Export, Synchro_Type="cles"\)/);
  assert.match(lot, /room = 950000 - sum\(len\(r\.Synchro_Ids or ""\) for r in lists\)\nbudget = max\(20000, min\(250000, room \/\/ max\(1, len\(lists\)\)\)\)/,
    'les lots d\'un export se partagent ce que leurs listes des clés laissent');
  assert.match(lot, /if capped and n > max\(budget, room\):\n    big\.append\(r\.id_sync\)\n    continue/, 'une ligne plus grosse qu\'un envoi est signalée');
  assert.match(lot, /if capped and out and size \+ n > budget: break/, 'la première ligne part seule, même au-delà du plafond');
  assert.match(lot, /  if not capped and size > 2000000: return json\.dumps\(\{"lignes": \[\], "total": len\(rows\), "trop": True\}\)/, 'instantané public plafonné');
  assert.match(lot, /  stamped = \[\(getattr\(r, "RecalculLe", None\) or 0, r\) for r in src\.all\]\n  hit = \[r for x, r in stamped if x > c or r\.id in again\]\n  hit = \[r for r in hit if r\.id_sync and keep\(r\)\]\n/,
    'seule RecalculLe (un nombre) est lue sur toutes les lignes, clé et filtre sur les lignes recalculées ou à renvoyer');
  assert.match(lot, /if \$Synchro_Type != "lot": rows = \[r for r in src\.all if r\.id_sync and keep\(r\)\]/, 'instantané et fichiers : toutes les lignes');
  assert.match(lot, /  mine = set\(i for i, x in origins\.items\(\) if mute and x == \$Synchro_Export\)\n  recent = set\(r\.id for r in touched if r\.MajLe and r\.MajLe >= cut and r\.id not in mine\)/,
    'une ligne reçue par l\'Échange ne repart pas vers l\'autre document, même dans les 5 secondes');
  assert.match(lot, /  mute = swap\.id and swap\.Synchro_Colonnes != "plusieurs"\n/,
    'Échange à plusieurs : ce qu\'envoie un participant repart vers les autres');
  assert.match(lot, /  fresh = set\(r\.id for r in touched if r\.id not in recent and r\.id not in mine and origins\[r\.id\] is not None\)/,
    'une ligne reçue d\'un Échange part vers les autres exports (relais), même à deux, à l\'heure de sa version');
  assert.match(lot, /undone = set\(r\.id for r in touched if r\.id not in recent and r\.id not in fresh and origins\[r\.id\] is None\)/,
    'une ligne annulée (RecalculLe récent, MajLe ancienne) repart');
  assert.match(lot, /  for x in Synchro\.lookupRecords\(Synchro_Type="echange"\):\n    e = x\.Sync_Etat\n/, 'recopies récentes de tous les exports');
  assert.match(lot, /    near = \[\(abs\(t - s\), x\) for s, keys, x in stamps if abs\(t - s\) < 1 and m < s and \(keys is None or key in keys\)\]\n    return min\(near\)\[1\] if near else None/,
    'écho : ligne écrite par une recopie (sa clé, son heure), MajLe plus ancienne qu\'elle');
  assert.match(lot, /  swap = Synchro\.lookupOne\(Synchro_Export=\$Synchro_Export, Synchro_Type="echange"\)\n/);
  assert.match(lot, /if len\(touched\) > \(0 if swap\.id else 20\) and len\(touched\) == sum\(1 for r in src\.all if r\.id_sync and keep\(r\)\): undone = set\(\)/, 'un rechargement du document n\'est pas une annulation');
  assert.match(lot, /if r\.id in undone: return v\(getattr\(r, "RecalculLe"\)\)/, 'une annulation part à son heure');
  assert.match(lot, /if r\.id in again and \$Synchro_Type == "lot" and not swap\.id: return max\(v\(r\.MajLe\) or 0, v\(getattr\(r, "RecalculLe", None\)\) or 0\)/,
    'un renvoi part au plus tôt au dernier recalcul, hors Échange');
  assert.match(lot, /lot\.update\(depuis=v\(cut\), renvoi=bool\(again\)\)/, 'un lot coupé dit depuis quand');
  assert.match(lot, /v\(getattr\(r, "Supprime", False\)\)/, 'Supprime part telle quelle : « Non » ne supprime pas');
  assert.match(bodyOf(syncFormulas([]).keys), /tables = \{\}\nsrc = tables\.get/);
  assert.match(lot, /    if s == "Attachments": return \[\[y\.fileIdent, y\.fileName, y\.fileSize\] for y in x\] or None\n/, 'pièces jointes : la liste de leurs fichiers');
  assert.match(lot, /^if \$Synchro_Type not in \("lot", "complet", "fichiers"\): return ""\n/);
  assert.match(lot, /\nif \$Synchro_Type == "fichiers":\n  files = \{\}\n  for r in rows:\n    for c in cols:\n      if c\.get\("source"\) != "Attachments": continue\n/,
    'liste des fichiers : toutes les lignes de l\'export (filtre compris)');
  assert.match(lot, /for y in getattr\(r, c\["id"\]\): files\[y\.fileIdent\] = \[y\.id, y\.fileName, y\.fileSize\]/);
});

test('suivi des clés et envoi coupé : une colonne de déclenchement, nommée comme une colonne des journaux', () => {
  const { state } = syncFormulas(['Contacts']);
  const mark = syncColumns(['Contacts']).find(c => c.id === 'Sync_Etat');
  assert.deepEqual(mark, { id: 'Sync_Etat', type: 'Any', isFormula: false, formula: state, recalcWhen: 0 });
  assert.match(state, /^import json\nif \$Synchro_Type == "echange":\n  now = NOW\(\)\.timestamp\(\)\n/, 'echange : l\'heure de la recopie');
  assert.match(state, /  return json\.dumps\(\[e for e in old if e\[0\] > now - 10\] \+ \[\[now, wrote\]\]\)\nif \$Synchro_Type == "lot":\n  lot = json\.loads\(\$Synchro_Lot or "\{\}"\)\n  held = isinstance\(value, \(int, float\)\) and value < 0\n  if lot\.get\("absentes"\):\n    import time\n    return value if held else -\(value or time\.time\(\) - 5\)\n  if held: value = -value\n  if lot\.get\("depuis"\) and not lot\.get\("renvoi"\):\n/,
    'echange : les recopies des deux dernières fenêtres ; lot : un renvoi coupé ne pose pas de marque');
  assert.match(state, /    return min\(value, lot\["depuis"\]\) if value else lot\["depuis"\]\n  return value\nif \$Synchro_Type != "suivi": return value\n/, 'la plus ancienne date reste');
  assert.match(state, /  b = h \* 256 >> 32\n  sums\[b\] = \(sums\[b\] \+ h\) & 0xffffffff\n  if r\.id > top: fresh\[b\] = \(fresh\[b\] \+ h\) & 0xffffffff/,
    'une somme par seau, et celle des lignes nouvelles (numéro au-delà de top)');
  assert.match(state, /if was == sums: return value/, 'clés inchangées : la cellule ne bouge pas');
  assert.match(state, /moved = set\(b for b in range\(256\) if \(was\[b\] \+ fresh\[b\]\) & 0xffffffff != sums\[b\]\)/,
    'un seau qui n\'a fait que gagner des lignes nouvelles ne part pas');
  assert.match(state, /if sum\(len\(x\) for x in left\.values\(\)\) > 5000: state\["trop"\] = str\(t\)\n  elif left: state\["seaux"\] = /,
    'trop de clés à envoyer : la liste complète sera renvoyée');
  assert.match(state, /if old\.get\("trop"\) and old\["trop"\] != \$Synchro_Renvoi and "trop" not in state: state\["trop"\] = old\["trop"\]\nreturn json\.dumps\(state\)$/,
    'la demande reste jusqu\'à ce que le widget ait renvoyé la liste');
});

test('MajLe suit les colonnes envoyées, leur texte affiché et Supprime', () => {
  const cols = [
    { id: 1, colId: 'id_sync' }, { id: 2, colId: 'MajLe', recalcWhen: 2, recalcDeps: null }, { id: 3, colId: 'Nom' },
    { id: 4, colId: 'Lieu', displayCol: 9 }, { id: 5, colId: 'Supprime' }, { id: 6, colId: 'Interne' }, { id: 9, colId: 'gristHelper_Display' },
  ];
  const action = ['UpdateRecord', '_grist_Tables_column', 2, { recalcWhen: 0, recalcDeps: ['L', 3, 4, 5, 9] }];
  assert.deepEqual(majleAction(cols, ['Lieu', 'Nom']), action);
  cols[1] = { ...cols[1], recalcWhen: 0, recalcDeps: ['L', 3, 4, 5, 9] };
  assert.equal(majleAction(cols, ['Nom', 'Lieu']), null, 'déjà à jour');
  assert.deepEqual(majleAction(cols, ['Nom'])[3].recalcDeps, ['L', 3, 5], 'une colonne retirée de l\'export');
  assert.equal(majleAction(cols, ['Nom'], { keep: true }), null, 'table en attente : rien ne sort de la liste (témoin d\'un renommage)');
  assert.deepEqual(majleAction(cols, ['Nom', 'Interne'], { keep: true })[3].recalcDeps, ['L', 3, 4, 5, 6, 9], 'elle peut grandir');
  assert.equal(majleAction(cols.filter(c => c.colId !== 'MajLe'), ['Nom']), null);
  assert.equal(majleAction(cols.filter(c => c.colId !== 'Supprime'), ['Absente']), null);
});

test('préparation de la SOURCE : colonnes manquantes et clés des lignes existantes', () => {
  assert.deepEqual(prepareSourceActions('T', ['MajLe']), [
    ['AddColumn', 'T', 'MajLe', { type: 'DateTime:UTC', isFormula: false, formula: 'NOW()', recalcWhen: 2 }],
  ]);
  assert.match(prepareSourceActions('T', ['RecalculLe'])[0][3].formula, /^\$MajLe\nimport time\nreturn time\.time\(\)$/,
    'RecalculLe sans NOW() : Grist ne la recalcule pas toutes les heures');
  let n = 0;
  const actions = fillKeyActions('T', [{ id: 1, id_sync: '' }, { id: 2, id_sync: 'x' }, { id: 3 }], () => `u${++n}`);
  assert.deepEqual(actions, [['BulkUpdateRecord', 'T', [1, 3], { id_sync: ['u1', 'u2'] }]]);
});

// Cas limites.

test('colonnes de la synchro : clé posée à la création, case Supprime', () => {
  assert.deepEqual(missingSyncColumns([{ colId: 'id_sync' }]), ['MajLe', 'RecalculLe']);
  assert.deepEqual(keyTriggerAction('T', [{ colId: 'id_sync', isFormula: false, formula: '' }]), ['ModifyColumn', 'T', 'id_sync', { formula: 'UUID()', recalcWhen: 0 }]);
  assert.equal(keyTriggerAction('T', [{ colId: 'id_sync', isFormula: false, formula: 'UUID()' }]), null, 'déjà posée');
  assert.equal(keyTriggerAction('T', [{ colId: 'id_sync', isFormula: true, formula: '$x' }]), null, 'une formule de la personne n\'est pas touchée');
  assert.equal(keyTriggerAction('T', []), null);
  assert.deepEqual(deleteColumnAction('T', []), ['AddColumn', 'T', 'Supprime', { type: 'Bool', isFormula: false }]);
  assert.equal(deleteColumnAction('T', [{ colId: 'Supprime' }]), null);
});
