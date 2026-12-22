// Version du moteur. Elle ne suit pas celle de syncPlus : elle change quand le moteur change ce qu'il
// attend du port, ce qu'il écrit dans les documents, ou le sens d'un champ des codes (CODE_FORMAT).
// Mineure : une fonction ou un réglage de plus, sans rien casser. Majeure : un port, un nom de table
// ou un format qui ne se lisent plus comme avant. Elle est dite dans GFS-ETAT.md avec le commit.
// 1.0.0 : le moteur sort de l'écran de syncPlus 0.13.2 (port, préfixe de tables, dossier à part).
// 2.0.0 (9 novembre 2026) : le port exige quatre fonctions de plus (`shareInfo`, `publicAccess`, `renameWebhook`, `journalStats`),
//         donc un port écrit pour 1.0.0 est refusé par `setPort` tant qu'il ne les a pas : c'est une version
//         majeure au sens ci-dessus. Elles sont toutes dans `createRestPort` (rest-port.js), qui écrit les
//         requêtes REST une fois pour tous les hôtes (l'hôte ne donne que `http`). S'y ajoutent les
//         enchaînements des assistants sans fenêtre (source/export.js, source/invite.js, target/receive.js),
//         le contrôle des webhooks (source/hook-check.js), le diagnostic (diagnostic.js, textes `diag.*` par
//         `port.text`), `version` dans startEngine, et le jugement d'un lien collé tout entier dans le moteur (consigne 005 :
//         `approveReply` et `createReception` exigent `compared` en sécurité renforcée, `invitationState`).
// 2.1.0 (9 novembre 2026) : la CIBLE est passive, elle applique toutes les suppressions de la SOURCE (la retenue des
//         grosses suppressions, `WAVE`, `WAVE_STRICT`, `decideWave`, `held`, est retirée) ; la SOURCE en est avertie après
//         coup (`watchRows`, événement `shrink`, `lignes` dans la note SOURCE). Ni port, ni nom de table, ni format de code
//         ne changent : mineure, mais un hôte qui montrait la carte « Appliquer / Ignorer » n'en a plus l'usage.
// 2.2.0 (9 novembre 2026) : le document de la SOURCE est dit à la CIBLE : l'invitation porte `from.team` et `from.docName` (le nom
//         saisi une fois par la personne, `rememberDocName` de `source/synchro.js` : un widget ne peut pas lire le nom de son
//         document), la note du journal les garde, et `docUrl` (`logic/codes.js`) refait l'adresse du document pour que l'hôte en
//         fasse un lien. Champs facultatifs, ignorés par une version d'avant : ni port, ni nom de table, ni `CODE_FORMAT` ne changent.
// 2.3.0 (9 novembre 2026) : les pièces jointes vont dans les deux sens d'un Échange. L'export de retour garde les
//         colonnes Pièces jointes (`exchangeTables`) ; un fichier reçu du partenaire ne lui est pas renvoyé (`o` dans
//         le suivi `fichiers`, `holdFiles`, `noteHeldFiles`) ; en Échange, une version attend ses fichiers avant
//         d'être recopiée (`waitingVersions`, `plan.waiting`). Ni port, ni nom de table, ni format de code ne changent.
// 2.4.0 (10 novembre 2026) : deux ajouts facultatifs, que l'hôte demande ou non. `createReception(…, { arrange: true })` range la
//         page du formulaire sous celle de la destination (`ensureForm(…, { below })`, `placeBelow`) et note la réception dans la
//         `description` du partage du formulaire (`receptionMark`) ; `markReceptions`, `readLost` et `dismissLost` (`target/lost.js`)
//         disent qu'une réception a existé quand son journal est supprimé. Sans `arrange`, rien ne change : ni port, ni nom de table,
//         ni format de code.
// 2.5.0 (10 novembre 2026) : `docUrl(origin, team, docId, name)` (`logic/codes.js`) écrit l'adresse d'un document comme Grist
//         l'écrit, `<instance>[/o/<équipe>]/<identifiant>/<nom>` (nom facultatif, `docSlug`), au lieu de `/doc/<identifiant>` que
//         l'instance DINUM n'ouvrait pas ; un espace personnel `docs-<numéro>` s'écrit `docs`. Seule l'adresse rendue change : ni port,
//         ni nom de table, ni format de code. Un hôte qui montrait l'adresse de `docUrl` l'obtient sous la nouvelle forme.
// 2.6.0 (10 novembre 2026, consigne GFS 006) : cinq fonctions du moteur passaient les seuils de l'outil d'audit (81 lignes ou plus,
//         complexité au-dessus de 15) : `createRestPort` (226 lignes), `lotFormula` (87), `journalFacts` (complexité 22),
//         `diagnosticText` (18) et `docUrl` (16, depuis la 2.5.0). Elles sont découpées en petites fonctions, **sans changer ce
//         qu'elles rendent** : le texte de `syncFormulas` (`keys`, `lot`, `state`), celui du diagnostic, ce que `docUrl` rend et les
//         requêtes que `createRestPort` fait sont identiques (tests/unit/formulas-golden.test.mjs, garde du texte octet pour octet ;
//         comparaison avant/après sur des milliers de cas pour le reste). La forme du port que rend `createRestPort` (ses vingt noms,
//         dans le même ordre) ne change pas. Aucune formule à réécrire dans les documents déjà partagés. Mineure par convention :
//         rien n'est ajouté ni retiré au port, aux tables ou aux codes.
// 2.6.1 (11 novembre 2026, audit avant la Bêta) : correctif, sans ajout ni retrait. `addEvent` (`logic/notes.js`) ne lève plus
//         d'erreur quand l'historique d'une note SOURCE retouchée à la main n'est pas une liste (il repart d'une liste vide) ; cinq
//         variables locales renommées (`logic/journal.js`, `logic/lost.js`, `logic/notes.js`, `source/estimate.js`,
//         `source/resend.js`). Port, tables, codes et texte des formules inchangés ; essai `tests/unit/robustness.test.mjs`
//         (lectures de données abîmées : aucune exception imprévue).
// 2.7.0 (11 novembre 2026, retour du porteur : une page de budget dupliquée gardait l'écriture américaine et la devise USD) : la
//         mise en forme des colonnes peut partir avec l'export (`saveChosenExport({ …, style: true })`, marque `fmt` par colonne et
//         `doc` sur la première dans la description signée des colonnes) : en-têtes, couleurs, alignement, monnaie résolue (celle
//         de la langue du document quand la colonne n'en a pas) et règles de mise en forme conditionnelle simples. Une règle n'est
//         **jamais copiée** : `logic/rules.js` la lit par une grammaire stricte (comparaisons, et/ou/non, listes littérales,
//         arithmétique, `$Col`), la CIBLE la réécrit avec ses propres noms de colonnes (`printRule`), ce qui sort de la grammaire
//         est abandonné. CIBLE : `target/style.js` (`styleColumns`, `readDocFormat`, `alignDocFormat`), `restyle(journal)`
//         (`target/loop.js`) pour reprendre la mise en forme sur demande ; langue et devise du document (`logic/docformat.js`) :
//         l'écart est dit, le réglage du document n'est écrit que par `alignDocFormat`, sur un geste d'un propriétaire. Lit
//         `_grist_DocInfo` (SOURCE et CIBLE). Ni port, ni nom de table, ni `CODE_FORMAT`, ni texte des formules ne changent : un
//         export sans `style` envoie exactement la description d'avant (essai `engine-format`, `formulas-golden`), une version
//         d'avant ignore les champs en plus.
// 2.8.0 (12 novembre 2026, demande du porteur : « les éléments de mise en forme, plus globalement tout ce qu'il serait bien de reprendre »,
//         d'après le widget d'import/export de structure) : les descriptions des colonnes et des tables peuvent partir avec l'export
//         (`saveChosenExport({ …, notes, tableNote })`, clés `desc` et `tdesc` de la description signée des colonnes, nettoyées et
//         bornées par `logic/descriptions.js`). CIBLE : `target/describe.js` les pose sur les colonnes créées par le moteur, une
//         fois, et sur la table si sa description est vide ; `restyle(journal, elements)` reprend sur demande les éléments choisis
//         (`style`, `notes`, `table`) ; la note de chaque table garde `sends`, `described`, `tabled`. Le moteur lit
//         `_grist_Views_section` (`fetchRows`). Ni port, ni nom de table, ni `CODE_FORMAT`, ni texte des formules ne changent.
// 2.9.0 (12 novembre 2026, demande du porteur : « également prévoir de pouvoir sync les formules […] une case à part et un message
//         qui demande si l'user est sûr de le vouloir avec les risques de passer du python ») : les formules des colonnes peuvent partir
//         avec l'export (`saveChosenExport({ …, formulas })`, clé `fx` de la description signée des colonnes, nettoyée et bornée par
//         `logic/column-formulas.js`). CIBLE : un passage ne pose jamais une formule, il les lit (`formulas` dans le résultat de chaque
//         table) ; `restyle(journal, { formulas: true })`, sur le clic d'un propriétaire après lecture, transforme en colonnes de formule
//         celles que le moteur a créées et dont la formule n'a pas d'objection (`target/formulas.js`). Ni port, ni nom de table, ni
//         `CODE_FORMAT`, ni texte des formules de `Synchro` ne changent.
// 3.0.0 (12 novembre 2026, vérification du lien public demandée par le porteur : « regarder si un user qui arrive sur le lien voit les
//         tables gérées par le widget », puis choix « Notes à l'abri, complet ») : les notes du widget (SOURCE : `Synchro_Export` ;
//         CIBLE : `Synchro_Ids` du journal et clé de signature d'`id_sync`) ne sont plus dans la description des colonnes mais dans leurs
//         options (`widgetOptions`, clé `syncNote`, voir `columnNote` de `logic/common.js`) : Grist vide les options d'une colonne qu'un
//         lecteur ne lit pas, pas sa description, et `_grist_Tables_column` se lit en anonyme sur un document public. Les documents
//         d'avant sont lus tels quels puis déplacés (`moveNotes` de `note-move.js`, appelé par `ensureSyncTable` et par chaque passage de
//         recopie, `legacyNoteActions` de `logic/note-store.js`) ; une règle d'accès de plus (`keyAclRules`, mémo `KEY_MEMO`) cache la
//         colonne `id_sync` des tables qui portent une clé de signature aux lecteurs, posée par `syncRules`. Majeure au sens ci-dessus :
//         un moteur 2.x ne lit pas les notes d'un document 3.x (il les croit vides et pourrait les réécrire), donc tous les onglets d'un
//         même document doivent avoir le moteur 3 (recharger les onglets ouverts). Ni port, ni nom de table, ni `CODE_FORMAT`, ni texte
//         des formules de `Synchro` ne changent.
// 4.0.0 (12 novembre 2026, audit des fuites d'information demandé par le porteur : « vérifier toutes les approches possibles qui seraient
//         exploitées pour accéder à la donnée en récupérant des infos mal protégées ») : MAJEURE parce que le mémo d'un webhook ne dit plus
//         rien du destinataire. Grist montre `_grist_Triggers` (mémo compris) à toute personne qui lit le document, lien public compris :
//         le mémo n'est plus qu'un jeton (`r-` et douze chiffres hexadécimaux), la fiche « e-mail · document · équipe/nom » est dans la note
//         de la SOURCE (`dest`, `putDest`, `identifyHooks` de `logic/notes.js`), remise dans les webhooks que lit le moteur (`readHooks`) ;
//         `rememberDest` la range avant de créer un webhook, `protectMemos` (propriétaires, à l'affichage) donne un jeton aux webhooks
//         d'avant et retire les fiches des destinataires partis. Un moteur 3.x lit le jeton comme un nom de destinataire et écrit encore la
//         fiche dans le mémo : `protectMemos` la reprend. Sont aussi dans cette version : (1) les règles d'accès de `Synchro` se posent AVANT la
//         première donnée d'un export (`protectSync` de `acl.js` : table créée vide, règles posées même pendant un assistant, le document se
//         recharge avant que l'assistant s'ouvre ; `syncUnprotected` pour un Échange reçu ; `createSyncTable` de `source/synchro.js`) ; (2) un
//         refus de Grist à poser les règles n'est plus tu (`ruleRefusal`, `syncRules({ strict })`) ; (3) sans Échange, `ownerAclRules` n'est plus
//         qu'un refus sans condition de ligne pour qui n'est pas propriétaire, ce qui cache aussi la note de la SOURCE aux éditeurs (Grist vide
//         les options d'une colonne illisible) ; avec un Échange, les règles d'avant restent. Port : `renameWebhook(id, nom, mémo?)` prend un
//         mémo facultatif (`createRestPort`), `PORT_SHAPE` ne change pas. Ni nom de table, ni `CODE_FORMAT`, ni texte des formules de `Synchro` ne
//         changent. Tous les onglets d'un même document doivent avoir le moteur 4 : un onglet 3.x resté ouvert repose les règles d'avant à
//         chaque affichage (le document se recharge) et réécrit la fiche dans le mémo ; recharger les onglets.
// 4.1.0 (12 novembre 2026, demande du porteur après la carte « Combien de temps garder les valeurs d'une ligne supprimée dans le journal de la CIBLE ? »,
//         réponse « Comme aujourd'hui » : « un bouton pour effacer manuellement l'historique et nettoyer les journaux, côté CIBLE et SOURCE ») :
//         deux fonctions de plus, sur demande seulement (aucun passage ne purge seul). `cleanJournal(journal)` (`target/clean.js`) vide dans un
//         journal reçu l'avant des modifications et le numéro des lignes supprimées (`Sync_Avant`) ainsi que les valeurs de la dernière version
//         d'une clé supprimée ou partie (`Synchro_Donnees`, rescellée avec la clé de signature de l'export), et note `histo` dans la note du
//         journal : avant cette heure, l'historique de la carte ne montre plus rien (`tableResult`). Rien n'est vidé en Échange (les valeurs y
//         servent à comparer) ni pour un changement refusé. `clearExportHistory(exportId)` (`source/history.js`) efface l'historique des envois de la
//         note SOURCE (`clearEvents` de `logic/notes.js` : des repères d'ajout et de retrait restent, sans nom ni nombre, pour les destinataires
//         disparus et les clés de signature) et nettoie les journaux de retour de cet export. Ni port, ni nom de table, ni `CODE_FORMAT`, ni texte
//         des formules de `Synchro` ne changent ; la note du journal gagne une clé facultative, ignorée d'un moteur plus ancien.
// 4.2.0 (12 novembre 2026, réponse du porteur au point 14 de l'audit de sécurité : sur DINUM les webhooks sont limités à l'instance ; ailleurs,
//         il faut demander à l'administrateur d'être dans la liste autorisée) : un code d'erreur de plus. Grist refuse par 403 « Provided url is
//         forbidden » un webhook dont l'adresse n'est pas dans la liste des domaines autorisés de l'instance (`ALLOWED_WEBHOOK_DOMAINS`, vérifié sur
//         Grist 1.7) ; le moteur rendait `ownerOnly` pour tout 403, donc « réservé aux propriétaires » à un propriétaire. `restOf` (rest-port.js) rend
//         maintenant `webhookForbidden` pour ce refus (reconnu au texte que l'`http` de l'hôte met dans `message`), `ownerOnly` pour les autres 403.
//         Un hôte ajoute le texte `error.webhookForbidden` ; sans lui, la phrase générique cite le code. Ni port, ni table, ni code, ni formule ne changent.
// 4.3.0 (12 novembre 2026, demande du porteur : « ajouter sur la carte de réception un bouton « Ajouter le widget à la page de la table
//         reçue » ») : deux fonctions de plus, que l'hôte appelle ou non (`pages.js`). `widgetSpots(tables, url)` dit, pour chaque table, la page
//         qui la montre et si le widget d'adresse `url` y est déjà ; `addWidgetToPage(table, url)` ajoute à cette page une section
//         « Personnalisée » sur `url`, **sans l'accès accordé** (`access: 'none'` : Grist le demande à la personne, le moteur ne se le donne
//         jamais), une seule fois (verrou `gristsync-widget-page`), et lève `noPageForTable` ou `badWidgetUrl`. L'adresse est donnée par l'hôte
//         (le moteur ne lit pas `location`) et reprise telle que la personne l'a écrite si une section du document est déjà ce widget
//         (`logic/page-widget.js` : `widgetAddress`, `customUrl`, `widgetSpot`, `sectionUrl`, `customOptions`). Ni port, ni nom de table, ni
//         `CODE_FORMAT`, ni texte des formules de `Synchro` ne changent.
// 4.4.0 (12 novembre 2026, syncPlus 0.21.0, validé par le porteur : « Renforcer la sécurité » d'un partage branché avant les clés de signature,
//         option B du 6 novembre : jamais imposé) : mineure, rien n'est ajouté au port ni aux tables, aucun `CODE_FORMAT` : la CIBLE reconnaît
//         un renforcement à « réception connue, sans clé » et la SOURCE à une invitation qui porte `replaces` (le webhook remplacé). Moteur :
//         `logic/reinforce.js` (`renfState`, `graceOpen`, `startRenf`, `finishRenf`, `canRevert`, `revertedNote`, `unsignedHooks`) ; note du
//         journal `renf` (`{ at }` en attente, `{ at, done }` fini) ; `checkSigned(..., { grace })` tolère les envois SANS signature (jamais
//         une mauvaise signature, jamais une ligne `fin`) tant que la première livraison signée n'est pas vue, 7 jours au plus (`GRACE_S`) ;
//         `unpack` finit le renforcement à la première livraison signée. SOURCE : `startReinforcement`, `canReinforce`, `controlResend`,
//         `approveReply` remplace le webhook (`replaces`, sans avis de fin, événement `reinforce` au lieu de `join`). CIBLE : `relinkReception`
//         démarre l'attente, `revertReinforcement` (« Revenir à l'ancien fonctionnement », retire clé publique, sceau et attente),
//         `isUnsignedReception`. Délai passé : les envois sans signature sont refusés comme avant (la carte dit « Renforcement interrompu »).
// 4.5.0 (12 novembre 2026, syncPlus 0.21.1, demande du porteur : « si le type Blob existe il faut qu'il transite sans souci », puis, sur la carte
//         « Choisir comment une colonne Blob arrive dans la CIBLE » : « Ne pas envoyer les Blob ») : mineure, rien n'est ajouté au port ni aux
//         tables, `CODE_FORMAT` inchangé, texte des formules de `Synchro` inchangé. **Constat** (Grist 1.7, vérifié) : aucune API n'écrit d'octets dans
//         une colonne Blob (texte, liste ou `['B', …]` refusés ; seule une formule Python en fabrique), la CIBLE ne peut donc pas recevoir un Blob
//         fidèlement. **Défaut corrigé** : un export qui portait une colonne d'un type que `SENT_TYPE` ne connaît pas (Blob, rang, identifiant
//         de ligne), cochée d'emblée, rendait l'invitation illisible chez la CIBLE (`codeInvalid`, sans explication). Maintenant `sentType`
//         (`logic/exports.js`) dit sous quel type une colonne part : Référence et liste de références en texte (comme avant), `PositionNumber`
//         en `Numeric`, `Id` en `Int`, ou `null` (Blob et tout type inconnu : la colonne ne part pas et n'est pas proposée) ; `unsentColumns`
//         les liste pour que l'hôte le dise (`send.columns.unsent`). `SENT_TYPE` passe de `codes.js` à `common.js`. Un export d'avant qui
//         envoyait un Blob est signalé par l'écart habituel (`exportDrift`), « Modifier » le retire.
// 4.6.0 (12 novembre 2026, syncPlus 0.22.0, demande du porteur : « boîte des changements de structure côté CIBLE, réglage appliquer
//         automatiquement / me demander à l'installation, désactivé par défaut ») : mineure, rien n'est ajouté au port ni aux tables,
//         `CODE_FORMAT` inchangé, texte des formules de `Synchro` inchangé. Une réception **demande** (`ask: true` dans la note du journal,
//         `optionsNote`) ou applique tout seule ; **une note sans `ask` applique** (réceptions d'avant, et `createReception` du moteur, donc GFS,
//         n'ont pas changé). Quand elle demande : une colonne ajoutée à l'export n'est ni créée ni recopiée (`freshColumns`, `held` de
//         `receivedColumns`) ; ses valeurs restent dans le journal. `approveStructure(journal, { auto })` (`target/loop.js`) la crée puis la
//         remplit depuis la dernière version de chaque clé (`backfillActions`, `logic/structure.js`, seulement les cellules vides) et, avec
//         `auto`, lève `ask`. Les autres changements ne se décident pas ici et sont seulement dits (`structureChanges` : `gone` colonne que la
//         SOURCE n'envoie plus, `retyped` type changé pour une colonne créée par le widget), acquittés dans `ack`. `tableResult` rend
//         `structure`. Ni Échange ni lien public.
// 4.7.0 (12 novembre 2026, syncPlus 0.23.0, demande du porteur : « si je choisis une table existante déjà avec les bonnes colonnes ou mapping avec
//         déjà de la data, que se passe-t-il ? » puis « aperçu, contrôle de type, alerte ») : mineure, rien n'est ajouté au port ni aux tables,
//         `CODE_FORMAT` et texte des formules de `Synchro` inchangés. `logic/adopt.js` : `typeFit` / `fitIssues` (le type de chaque colonne d'ici qui
//         reçoit une colonne envoyée : 'same', 'fine', 'risky', 'bad'), `adoptionStep` / `adoptionPreview`. Une réception qui demande l'accord (`ask`)
//         note `adopt: true` dans l'entrée d'une destination qui existait avant elle (`receptionNote` ; `offerDialog` pour une table rangée plus
//         tard) ; sa première recopie n'écrit rien (`copyTable`, 'hold') quand elle ajouterait ou modifierait des lignes dans une table qui a déjà
//         des lignes : `structure.adoption` du résultat de la table dit ce qui arriverait (lignes ajoutées, rattachées par `match`, valeurs remplacées,
//         cellules remplies, lignes qui ne bougent pas, exemples). `approveStructure` écrit et note `adopted: true` (`noted` de `saveEntries`) ; une
//         réception qui applique seule, ou une destination vide, note `adopted` à la première recopie sans rien retenir. Une note sans `ask` ou sans
//         `adopt` ne change pas (réceptions d'avant, GFS qui ne passe pas `options.ask`). `planConsolidation` rend aussi `attached`, `sameValue` est exportée.
// 4.8.0 (12 novembre 2026, syncPlus 0.24.0, point 5 de la liste du porteur : « colonnes non envoyées, renommages, type changé ») : mineure, rien n'est
//         ajouté au port ni aux tables, `CODE_FORMAT` et texte des formules de `Synchro` inchangés. `logic/new-columns.js` (`knownColumns`, `newColumns`,
//         `exportFlags`, `widenedSelection`) et `source/new-columns.js` (`baselineNewColumns`, `pendingColumns`, `sendNewColumns`, `dismissNewColumns`,
//         `autoSendNewColumns`) : l'entrée d'un export dans la note SOURCE garde `known` (les colonnes envoyables de chaque table à l'enregistrement ou au
//         dernier choix) et `autoCols` ; une colonne ajoutée depuis, ni envoyée ni connue, est « nouvelle » (jamais pour un Échange). `saveChosenExport`
//         accepte `autoCols` et écrit `known`. `logic/exports.js` : `driftDetails` dit chaque colonne changée (`gone` avec `to` quand un seul pendant du
//         même type reste, `retyped` avec `was`/`now`, `shown`) ; `exportDrift` ne change pas.
// 4.9.0 (12 novembre 2026, syncPlus 0.25.0, point 6 de la liste du porteur : « valeurs par défaut et formules de déclenchement, mêmes garde-fous que les
//         formules ») : mineure, rien n'est ajouté au port ni aux tables, `CODE_FORMAT` et texte des formules de `Synchro` inchangés. Dans la description
//         signée des colonnes, `fd` (formule par défaut d'une colonne de données : formule de déclenchement « sur les nouvelles lignes », `recalcWhen` 0
//         sans colonne suivie, `sourceDefault` de `logic/column-formulas.js`) à côté de `fx`, sous la même case et le même plafond de longueur. Une formule qui se
//         recalcule quand une colonne change, ou à toute modification, ne part pas. `planFormulas` rend `kind` ('column' ou 'default') sur chaque ligne et pose une
//         formule par défaut par `ModifyColumn { isFormula: false, formula, recalcWhen: 0 }` (colonne créée par le widget seulement, jamais une colonne de formule
//         ici : `formulaHere`), sous les mêmes garde-fous et le même clic de propriétaire (`restyle(journal, { formulas: true })`).
// 4.10.0 (12 novembre 2026, syncPlus 0.26.0, point 7 de la liste du porteur : « option SOURCE pour l'ordre, les colonnes cachées et les vues ») : mineure, rien n'est
//         ajouté au port ni aux tables, `CODE_FORMAT` et texte des formules de `Synchro` inchangés. `logic/layout.js` (`modelSection`, `withLayout`, `layoutSent`,
//         `planLayout`, `isPos`) et `target/layout.js` (`layoutColumns`) : dans la description signée des colonnes, `pos` (rang de la colonne parmi les colonnes
//         envoyées et montrées par la page de la table, -1 si la page la cache) quand l'export l'envoie (`saveChosenExport({ …, layout })`, case décochée d'emblée,
//         jamais en Échange). La SOURCE le lit dans la première section de type tableau d'une page de la table (`_grist_Views_section`, `_grist_Views_section_field`)
//         et le tient à jour (`refreshOptions`, sans renvoi de ligne). La CIBLE (`planLayout`) ne touche que les colonnes créées par le widget : une fois chacune
//         (`laid` dans l'entrée de la note), puis sur `restyle(journal, { layout: true })` ; elle retire le champ d'une colonne cachée et répartit les places des champs
//         entre les colonnes montrées (les autres champs ne bougent pas). Seuls les champs de la section de page sont écrits : jamais une donnée, un droit, un tri
//         ni un filtre. `sentElements` rend 'layout'.
// 4.11.0 (12 novembre 2026, syncPlus 0.27.0, demande du porteur : « lorsqu'il y a des références dans les tables envoyées, côté source, peut-on l'indiquer ?
//         et demander si l'user veut envoyer le contenu uniquement en valeur ou ajouter la table/colonnes utilisées pour conserver les relations ?
//         et dans ce cas il faut que côté cible on refasse les références fonctionnelles », puis choix « Par colonne, tables ajoutées ») : le
//         lien d'une colonne Référence ou Liste de références se décide colonne par colonne. SOURCE : `linkOffers` (`logic/links.js`) dit pour
//         chaque colonne cochée ce qu'elle vise, si le lien est possible et quelles tables s'ajoutent à l'export (avec leur seule colonne
//         affichée, en cascade) ; `saveChosenExport({ links })` accepte maintenant un ensemble de `refKey` (« Table.Colonne ») en plus de `true`
//         (toutes les Références, comme avant : `linkTables(tables, true)` ne touche pas aux listes) ; une Liste de références qui garde son lien
//         porte `list: true` à côté de `link` dans la description signée des colonnes (le lot porte la liste des clés des lignes visées dans
//         `Synchro_Cle_<colonne>` : le texte des formules de `Synchro` ne change pas, `getattr(r, id).id_sync` rend la liste pour une Liste de
//         références). CIBLE : une colonne texte créée par le moteur devient une Liste de références comme une Référence (`RefList:<table>`),
//         ses cellules reçoivent `['L', numéros…]` et sont complétées à l'arrivée d'une ligne visée (`fillLinks`) ; une colonne restée du texte
//         parce qu'elle était remplie quand le lien est arrivé est dite dans le résultat de la table (`relinkable`) et `relink(journal)`
//         (nouveau, sur le clic d'un propriétaire) la convertit et reprend le lien de la SOURCE dans ses cellules. Ni port, ni nom de table, ni
//         `CODE_FORMAT`, ni texte des formules de `Synchro` ne changent. Une CIBLE d'avant la 4.11 qui reçoit une colonne `list` en ferait une
//         Référence simple : à ne pas mélanger après la publication (relever `CODE_FORMAT` alors).
// 4.12.0 (13 novembre 2026) : le nom du document de la SOURCE peut se lire dans l'adresse de la page collée par la personne (un widget ne
//         peut pas lire le sien, voir 2.2.0). `parsePageAddress` et `docNameFrom` (`logic/codes.js`, purs) lisent l'équipe, l'identifiant et le
//         nom que Grist écrit dans l'adresse (« Donnees-Ministere-2026-v2 » : sans accent ni ponctuation) et refusent une adresse d'une autre
//         instance ou d'un autre document (`otherSite`, `otherDoc`) : seul le nom en sort, jamais l'adresse. Ni port, ni nom de table, ni
//         `CODE_FORMAT` ne changent ; l'hôte qui a un champ « nom du document » peut s'en servir avant `rememberDocName`.
// 5.0.0 (13 novembre 2026, syncPlus 0.28.2, avant la sortie de la Bêta ; demande du porteur : relever `CODE_FORMAT` comme la 4.11.0 l'annonçait) :
//         **majeure**, par la règle ci-dessus (un format de code que le moteur d'avant ne lit plus). `CODE_FORMAT` passe de 1 à 2
//         (`logic/codes.js`, désormais exporté) : une CIBLE d'avant la 4.11.0 (Liste de références, `list` dans la description des colonnes)
//         recevrait sinon une invitation d'une SOURCE plus récente et ferait d'une colonne `list` une Référence simple sans rien dire. Elle
//         refuse maintenant le code : `codeNewer`, avec la version du code et la sienne (essayé contre le vrai lecteur de la 4.11.0 : refus des deux
//         côtés, invitation et réponse). **Aucun champ des codes n'a changé de sens ni de contenu** : seule la valeur de `f` change. Les codes de
//         forme 1 déjà faits (invitation en attente, réponse) sont lus tels quels ; une SOURCE d'avant refuse la réponse d'une CIBLE à la forme 2
//         (même message, du côté de la SOURCE). Texte `error.codeNewer` (fr et en) : dit que le widget de ce document est en retard, que rien
//         n'est à refaire dans l'autre document, et de recharger la page. Ni port, ni nom de table, ni texte des formules de `Synchro` ne
//         changent. Une liaison déjà branchée n'est pas concernée (les lots se lisent dans le journal, pas dans un code) : deux documents qui
//         veulent se lier de nouveau doivent avoir la même version du widget, comme toujours.
// 5.0.1 (16 novembre 2026, syncPlus 0.30.2, refonte de fond avant la Bêta) : correctif, sans ajout ni retrait. Douze fonctions du moteur
//         (et quatre de l'écran) passaient les seuils de l'outil d'audit (81 lignes ou plus, complexité au-dessus de 15) : elles sont découpées sans rien changer à ce
//         qu'elles rendent : `exportSchema`, `parsePageAddress`, `schemaText`, `planNotes`, `planFormulas`, `planRules`, `fillable`,
//         `prepareColumns`, `copyTable` et le lecteur de règles de mise en forme (`tokens`, `parser`, `body` de `logic/rules.js`).
//         Deux exports qu'aucun code n'appelait (`deadLink`, `linkable`) sont retirés. Les plans d'une destination (mise en page,
//         descriptions, formules, formats) partagent `destContext` (`logic/schema.js`) au lieu de six copies des mêmes lignes. Port, tables,
//         codes et texte des formules inchangés (`formulas-golden`) ; comparaison avant/après sur des centaines de milliers de cas
//         (`exportSchema` 40 000, règles 200 000).
// 5.0.2 (17 novembre 2026, syncPlus 0.30.4, audit de sécurité avant la Bêta) : correctif, sans ajout ni retrait au port, aux tables ni aux
//         codes (`CODE_FORMAT` 2, texte des formules de `Synchro` inchangé : `formulas-golden`). **La lecture d'une formule reçue refuse plus**
//         (`logic/column-formulas.js`, `formulaProblems`) : tout nom qui commence par un tiret bas (les modules permis gardent `os` et `sys` sous
//         un nom privé : `random._os`), tout caractère hors ASCII hors des textes et les mots lus après la normalisation NFKC de Python (un
//         `eval` en pleine largeur), `operator`, `attrgetter`, `Formatter`, `get_field`, `REQUEST` (la fonction de Grist qui appelle une adresse
//         du réseau), `grist`, `docmodel`, `engine`, `while`, `sleep`, `exit` ; `string` et `fractions` quittent `SAFE_MODULES` ; toute table d'ici
//         qui n'est pas dans l'export est refusée quelle que soit la façon de la lire (`schemaFrom` rend `everyTableId`, résumés compris ; un
//         port qui bâtit son schéma sans lui retombe sur `tableIds`). Les noms, adresses électroniques, identifiants de documents, libellés de
//         colonnes et noms de fichiers que les codes et les listes de fichiers portent sont nettoyés comme les autres textes dits par l'autre
//         document (`cleanLabel`, `safeName`). Un hôte qui montre les objections d'une formule reçoit des noms de plus dans `unsafe` (un nom privé,
//         un caractère hors ASCII) ; rien d'autre ne change pour lui.
// 5.0.3 (18 novembre 2026, syncPlus 0.30.5, recopie de la CIBLE quand la comparaison est bloquée) : correctif, sans ajout ni retrait au port, aux
//         tables ni aux codes (`CODE_FORMAT` 2, texte des formules de `Synchro` inchangé : `formulas-golden`). **Cas vécu sur DINUM** : la
//         comparaison de Grist (`GET /compare`, par `docChanges`) est refusée en route par un 403 sans en-tête CORS (un mandataire ou un
//         pare-feu entre le navigateur et Grist) : `fetch` lève une erreur sans code, `docChanges` rend `{ hash, tables: null }` (contrat
//         inchangé, voir `tests/unit/doc-changes.test.mjs`). La boucle (`due` de `target/loop.js`) le lisait comme « rien n'a changé » : le
//         passage de recopie n'avait plus lieu que toutes les 5 minutes (`QUIET_MS`), au lieu de 10 secondes (mesuré dans un vrai Grist, requêtes
//         coupées : 221 s pour une cellule vidée, 301 s pour une ligne supprimée). Maintenant `changeVerdict` et `nextCompare` (`logic/rhythm.js`)
//         distinguent une réponse, une comparaison sans réponse et un refus : sans réponse, la boucle garde le rythme d'avant la comparaison (10 s
//         tant que des lignes arrivent, puis une minute) et, après `COMPARE_TRIES` (3) coups d'œil sans réponse de suite, laisse la comparaison
//         (`comparing()` dit faux au diagnostic, comme pour un refus de droits). Un hôte n'a rien à changer.
// 5.0.4 (18 novembre 2026, syncPlus 0.30.6, retour d'une personne sur DINUM) : correctif, sans ajout ni retrait au port, aux tables ni aux
//         codes (texte des formules de `Synchro` inchangé : `formulas-golden`). **Les deux requêtes SQL de lecture n'ont plus de `case when`**
//         (`keyCountSql` de `logic/keys.js`, `journalStats` de `rest-port.js` : `iif` et une somme de booléens, mêmes nombres, comparés sur un
//         vrai Grist). Le pare-feu devant le Grist de la DINUM (Incapsula) refuse en 403, sans en-tête CORS, toute demande dont l'adresse ou le
//         corps contient `case when`, `or 1=1`, `drop table` : le navigateur disait « CORS manquant » et le moteur recevait `null` (comptage des
//         clés et résumé du journal perdus, lecture des tables entières à la place). `tests/unit/sql-firewall.test.mjs` garde les requêtes sans ces
//         mots. Un hôte qui écrit lui-même du SQL pour une instance derrière un pare-feu de ce genre doit s'en garder aussi.
// 5.0.5 (18 novembre 2026, syncPlus 0.30.7, ordre des lignes à l'arrivée) : correctif, sans ajout ni retrait au port, aux tables ni aux codes
//         (`CODE_FORMAT` 2, texte des formules de `Synchro` inchangé : `formulas-golden`). **Les lignes arrivaient à l'envers dans la destination**
//         (retour d'Antoine : Bob, Alice, Henri IV, Jacques à la SOURCE, Jacques, Henri IV, Alice, Bob à la CIBLE). Le lot de la SOURCE range ses
//         lignes de la plus récente à la plus ancienne (`lotPackLines` : un lot coupé garde les dernières) et `planVersions`
//         (`logic/consolidation.js`) les écrivait dans l'ordre du journal, donc du lot. Maintenant `inArrivalOrder` les prend de la plus ancienne
//         à la plus récente (`compareVersion` : date de MajLe, puis ordre d'arrivée au journal, qui garde l'ordre du lot à date égale) : les
//         lignes nouvelles se rangent dans la destination dans l'ordre où la SOURCE les a créées (première recopie, envoi de l'existant, paquets
//         d'ajouts, ajouts coup sur coup). La lecture d'une SOURCE d'avant la 0.30.7 n'y change rien : le tri est fait à la recopie. Une ligne qui
//         existe déjà ici n'est pas déplacée par une modification. **Limite** : l'ordre suivi est celui des dates de création ou d'envoi, pas la
//         position (`manualSort`) de la SOURCE : une ligne glissée ou insérée au milieu de la SOURCE n'est pas replacée (changer l'ordre n'envoie
//         rien), elle arrive à la fin si elle est nouvelle. Un hôte n'a rien à changer.
// 5.1.0 (19 novembre 2026, retour d'un testeur : « j'avais renommé la table du journal » ; le porteur : « peut-on avoir un message
//         d'erreur qui se déclenche dans ce cas ») : un journal renommé n'est plus pris pour un journal supprimé. Ajouts, rien de
//         retiré : `shareTables`, `renamedSince` (`logic/lost.js`), `lostReceptions(schema, shares, onTable)` rend de plus `renamedTo`
//         (le journal existe encore sous un autre nom, retrouvé par la table du formulaire de la réception et sa note) et `recognized`
//         (son nom commence encore par le préfixe des journaux) ; `readLost` les remplit ; `markReceptions` ne réécrit plus la marque
//         d'un journal renommé (elle garde le nom que la SOURCE vise encore) ; `hookJournal(h)` (`logic/exports.js`) lit dans l'adresse
//         du webhook le journal visé ; `autoPauseKind` rend 'journal' (et non plus 'link') pour « Table not found », donc la note SOURCE
//         d'une pause d'office porte `why: 'journal'` (un hôte qui ne connaît que 'link' et 'slow' montre son texte général). Port,
//         tables, codes et texte des formules inchangés. Un hôte qui montrait la carte « Réception supprimée » en montre une
//         « Journal renommé » (sans bouton : retirer l'avis effacerait le lien) quand `renamedTo` n'est pas vide.
// 5.2.0 (25 novembre 2026, issue d'un utilisateur de l'Alpha : « synchronisation de tables calculées (summary tables) » ; l'exclusion venait
//         de `schemaFrom`, sans raison de sécurité) : une table de résumé de Grist peut être envoyée comme une table ordinaire. Ajouts, rien de
//         retiré : `schemaFrom` rend `sourceTableIds` (toutes les tables visibles, résumés compris ; `tableIds`, les destinations possibles
//         d'une CIBLE, ne change pas), `summary(table)` (`{ source, by }` ou null) et, par colonne d'un résumé, `summaryBy` et `summaryGroup`
//         (la colonne `group`, liste des lignes du groupe, ne part jamais) ; `logic/summary.js` (`summaryActions`, `summaryKeyFormula`,
//         `summaryMajleFormula`, `summaryTables`) et `source/summary.js` (`refuseSummaryExchange`, erreur `exchangeSummary`) ; `readTables(tables,
//         schema)` compte la table que résume un résumé (lien public). **Constat** (Grist 1.7.22) : un résumé refuse toute colonne de données
//         (« cannot add a non-formula column to a summary table »), donc ni la clé `id_sync` (UUID) ni `MajLe` (formule de déclenchement) ne
//         peuvent y vivre : ce sont deux colonnes de FORMULE (clé = empreinte des valeurs du regroupement, MajLe = heure du recalcul de la
//         ligne, formule qui lit la clé et les colonnes envoyées), que les formules de `Synchro` lisent comme les autres : **leur texte ne change
//         pas** (`formulas-golden`). Pas d'Échange avec un résumé (rien à y écrire en retour : `startReturn` et `saveChosenExport` refusent) ; chaque
//         ligne repart une fois à chaque chargement du document (Grist recalcule alors toutes les formules ; sans effet chez le destinataire). Un
//         hôte dont le port bâtit son propre schéma sans `sourceTableIds` retombe sur `tableIds` (aucun résumé, comme avant). Port, tables, codes
//         (`CODE_FORMAT` 2) et texte des formules de `Synchro` inchangés.
// 5.3.0 (25 novembre 2026, audit de fiabilité demandé par le porteur : « pas d'erreur silencieuse, y compris en edge case ») : la recopie ne s'arrête
//         plus sans le dire. Ajouts, rien de retiré : la boucle de recopie (`startAutoConsolidation`) survit à un `onChange` (le dessin de
//         l'hôte) qui échoue, un passage en échec est gardé dans `state.failure` (`{ n, text, at }`, remis à null au premier passage
//         réussi) avec un nouvel essai espacé (`retryDelay` : 10 s, 20 s, 40 s… 2 minutes ; `FAILURE_SHOWN` = 2 échecs avant de le dire),
//         `onChange` est rappelé quand le dit change ; `logic/lost.js` : `unreadableJournals(schema, shares)` (un journal dont la note est
//         effacée ou abîmée : le moteur ne le reconnaît plus, le formulaire reste publié et la SOURCE continue d'y déposer sans erreur) et
//         `readLost` (`target/lost.js`) rend ces entrées en plus (`unreadable: true`). **Pour un hôte** : afficher `state.failure` s'il
//         veut le dire (syncPlus : bandeau « La recopie des données reçues dans vos tables échoue ») et traiter `unreadable` comme une
//         carte d'erreur sans bouton (le partage du formulaire est encore en service : ne pas l'effacer). Le comportement de la boucle
//         change pour tout hôte : un passage qui échoue est réessayé de plus en plus tard (au plus toutes les 2 minutes) au lieu de
//         toutes les 10 secondes ; un hôte dont le dessin échouait ne perd plus sa boucle. Port, tables, codes (`CODE_FORMAT` 2) et
//         texte des formules de `Synchro` inchangés (`formulas-golden`).
// 5.4.0 (26 novembre 2026, suite de l'audit de fiabilité du 25 : une modification perdue est dite) : le texte de la formule du lot change, d'où la
//         mineure. Cas visé : un webhook coupé à la main dans Grist, une ligne modifiée, le webhook rallumé : Grist ne met rien en file pendant
//         la coupure, la modification n'arrive jamais et rien ne le disait (le bilan ne compte que les clés). **SOURCE** : la formule du lot
//         (ligne `lot`, hors Échange) ajoute à `bilan` la clé `r` : les `RECENT_MAX` (12) dernières lignes modifiées, `[début de clé (KEY_PREFIX,
//         10 caractères), heure de MajLe]`, prises parmi les `RECENT_CANDIDATES` (24) lignes au `RecalculLe` le plus récent (`heapq.nlargest`) et
//         passées au filtre de l'export ; la colonne `RecalculLe` (un nombre) est déjà lue sur toutes les lignes, `MajLe` (une date, lue cinq fois plus
//         lentement par Grist) ne l'est que sur ces 24 lignes. **Mesuré** (vrai Grist 1.7.22, 10 000 lignes, écriture d'une cellule : 33 ms sans
//         widget) : l'ancienne formule 50 à 58 ms, la nouvelle 59 à 60 ms (+2 à +9 ms) ; la piste d'un maximum de `MajLe` par seau de clés (lu sur toutes
//         les lignes) ajoutait 90 à 130 ms et a été écartée (`tests/e2e/tools/probe-bilan-cost.mjs`). **CIBLE** (`logic/tally.js`) : `parseLot` lit `bilan.r`
//         (entrées illisibles écartées, douze au plus), `planUnpack` rend `recent` par table ; `nextLate`, `lateEntries` gardent dans la note
//         (`tally.<table>.late`, `{ début de clé: heure }`, `LATE_MAX` = 24) les lignes d'ici dont la dernière version est PLUS ANCIENNE que
//         l'heure annoncée (jamais « différente » : une version peut dater après MajLe, Ctrl+Z, renvoi, petite table au chargement) ; une clé absente
//         d'ici n'est pas en retard (c'est un manque, dit par le compte), une ligne partie de la SOURCE non plus ; `tallyGap` rend
//         `{ late, keys }` quand le compte est bon, et `tallyDue` le dit au bout du même délai de grâce que le compte (`TALLY_GRACE_S`, 600 s de
//         page ouverte). Pas d'alerte en Échange, par lien public, en archive, ni quand le bilan n'a pas de `r` (SOURCE d'avant : rien ne change
//         pour elle ; une CIBLE d'avant ignore la clé `r`). **Pour un hôte** : `state.results.get(journal).tally[table]` peut valoir `{ late, keys }`
//         au lieu de `{ expected, got, gap }` : le dire (syncPlus : `recv.late`). **Limites dites** : une modification perdue puis suivie de plus de
//         douze autres avant qu'un lot n'arrive n'est vue que si un lot qui la porte arrive tant qu'elle est dans la fenêtre (elle reste ensuite dans la
//         note) ; deux modifications d'une même ligne dans la même seconde ne se distinguent pas ; une annulation (Ctrl+Z) perdue n'est pas vue ; la
//         détection demande la page de la CIBLE ouverte. Port, tables, codes (`CODE_FORMAT` 2) inchangés ; `formulas-golden` mis à jour.
// 5.5.0 (14 décembre 2026, rattachement par une colonne commune : plus de doublon pour ce qui se lit pareil, et ceux qui restent sont dits) :
//         Antoine (« certaines fois ça me crée des doublons alors que les valeurs semblent être les mêmes ») : trois causes, toutes rejouées
//         (`tests/unit/engine-match.test.mjs`, `match-report.test.mjs`). (1) **Comparaison trop stricte** : `indexDest` rangeait les lignes d'ici sans clé
//         par la valeur BRUTE de la colonne de rattachement ; une espace insécable ou finale, une espace de largeur nulle, un accent décomposé (NFD),
//         une apostrophe courbe, une autre casse, un nombre contre le même nombre en texte donnaient une ligne de plus. `logic/match-key.js`
//         (`matchKey`, `candidatePool`) : la valeur identique à l'octet d'abord, puis celle qui se lit pareil (NFKC, invisibles retirés, espaces
//         réduites, casse, apostrophes et tirets typographiques) ; une valeur vide ne rattache jamais. (2) **Plusieurs lignes de la SOURCE pour une
//         même valeur** : une seule ligne d'ici peut être rattachée, les autres sont ajoutées (inchangé, voulu) mais maintenant DIT (`matching.repeated`).
//         (3) **Valeur corrigée après la première arrivée** (colonne de formule de la SOURCE vide ou différente au premier envoi) : le rattachement
//         ne se fait qu'à l'arrivée d'une clé NOUVELLE ici (`!here`), la ligne arrive donc ajoutée, puis la valeur corrigée la met à jour elle seule : la
//         ligne d'ici d'origine reste, deux lignes se lisent pareil. Rien ne se rattache après coup, **par choix** (une ligne d'ici qui partage
//         une valeur sans en être le pendant, ou qui porte des données d'ici, serait perdue). `matchReport` (`logic/match-report.js`) le relève au
//         passage (résultat de la table : `matching: { col, repeated, duplicates }`, null sans rattachement ou en Échange) ; `mergeActions` /
//         `mergeDuplicates(journal, table)` (loop.js, sur clic d'un propriétaire après confirmation, jamais seul) gardent la ligne d'ici avec la clé et
//         les valeurs reçues et retirent la ligne reçue. Pour un hôte : `state.results.get(journal).tables[…].matching` peut valoir cet objet (syncPlus :
//         `recv.matching.*`). Port, tables, codes (`CODE_FORMAT` 2) et texte des formules de `Synchro` inchangés.
// 5.6.0 (22 décembre 2026, Échange à plusieurs : modifications croisées et plusieurs partages sur la même table) :
//         trois pertes rejouées dans un vrai Grist, toutes en Échange. (1) **La recopie changeait l'heure des versions reçues** : toute action
//         après l'écriture d'une ligne (marques du journal) faisait recalculer la formule `MajLe`, qui prenait l'heure de la recopie : une
//         saisie faite ailleurs entre-temps devenait « plus ancienne » et se perdait. Les heures sont réécrites en dernier (`keepTimes`).
//         (2) **Deux exports en Échange sur la même table ne se relayaient pas**, et une suppression reçue de l'un effaçait la ligne : l'autre
//         ne l'apprenait jamais. La ligne `echange` garde un historique `[heure, débuts de clé]` (lu par `origin` dans la formule du lot), et le
//         document qui administre traite une table partagée comme à plusieurs (`copyContext().shared`). **Le texte des formules de `Synchro`
//         change** (`formulas-golden` mis à jour) ; une ancienne valeur (un nombre) reste lue, et les formules se réécrivent à l'ouverture.
//         (3) **Une saisie faite entre la lecture et l'écriture de la recopie était écrasée** : `unchangedGuard` fait échouer toute l'écriture
//         si une ligne touchée n'a plus l'heure lue ; le passage suivant relit. Port, tables, codes (`CODE_FORMAT` 2) inchangés. Tous les
//         documents d'un Échange doivent recharger la nouvelle version.
// 5.7.0 (22 décembre 2026, audit externe, lot 1 : horloge du poste, verrous par document, refus de `/sql` retenu) :
//         (1) **Un poste dont l'horloge retarde détruisait les envois reçus** (rejoué dans un vrai Grist : poste en retard de 20 minutes, la
//         modification suivante était écartée comme « datée du futur », sa ligne effacée du journal, et un poste à l'heure ne la retrouvait
//         plus). `planUnpack(…, { sure })` juge maintenant une ligne **dont la signature est vérifiée** (`checkSigned` rend `sure`, les numéros
//         de ces lignes) à son heure d'arrivée, celle que Grist écrit lui-même dans le journal (`Sync_Recu`), plus les 600 s de `FUTURE_S` ;
//         une ligne non vérifiée (réception sans clé) que seule l'horloge du poste refuse n'est **ni dépliée ni effacée** : elle attend
//         (`HELD_MAX` = 1000 au plus, un jour d'écart au plus, `CLOCK_MAX_S`), un poste à l'heure la traite. Une version datée après sa propre
//         arrivée reste rejetée. Le résultat porte `clock: { late, held }` (`clockNotice` : dit à partir de 120 s de retard, gardé une heure),
//         que `state.results.get(journal).clock` rend à l'hôte (syncPlus : `recv.clock.late`, `recv.clock.held`), et `left` (lignes brutes pas
//         encore lues). (2) **Verrous par document** : `withLock(nom, fn)` du moteur passe au port `nom:<12 premiers caractères de
//         l'identifiant du document>` ; deux documents ouverts dans le même navigateur ne se font plus la queue. Le contrat du port ne change
//         pas (il reçoit un nom, il le verrouille) ; un onglet resté sur le moteur d'avant et un onglet neuf ne partagent plus leurs verrous
//         tant que le premier n'est pas rechargé. (3) `querySql` ne redemande pas `/sql` pendant dix minutes après un 403 (`SQL_REFUSED_MS`).
//         Port, tables, codes (`CODE_FORMAT` 2) et texte des formules de `Synchro` inchangés (`formulas-golden` vert).
// 5.8.0 (22 décembre 2026, audit externe, lot 2 : plusieurs postes sur la même CIBLE) :
//         mesuré à l'audit, dans un vrai Grist 1.7.23 : Grist refuse `/compare` et `/sql` à qui ne peut pas tout lire du document, et les règles
//         du widget suffisent à cela ; tout éditeur non propriétaire relisait donc chaque journal en entier (toutes les minutes au repos, 10 s
//         tant que des lignes arrivent), chaque page dépliait et recopiait de son côté, et deux pages pouvaient déplier le même envoi.
//         (1) **Fonction facultative du port, `pickRows(table, { filter, sort, limit })`** (`PORT_SHAPE.optional` : `setPort` ne l'exige pas, un
//         port écrit pour la 5.7.0 est accepté ; `createRestPort` la donne) : quelques lignes d'une table, ou `null` si l'hôte ne sait pas.
//         (2) **Coup d'œil** (`glance`, `openVerdict` de `logic/rhythm.js`) : la plus récente ligne ouverte du journal (`Sync_Applique` faux) dit
//         si un passage est dû ; un journal n'est plus lu en entier tant que rien n'attend cette page, avec ou sans la comparaison de Grist.
//         Une fois par minute, la page demande aussi les numéros qui suivraient la dernière ligne connue (`idsBeyond`) : rien n'est téléchargé
//         au repos.
//         (3) **Un journal lu en entier une seule fois par passage** (relecture des seules lignes nouvelles après le dépliage, marques reportées
//         sur la copie de la page). (4) **Un seul poste déplie un envoi** (`claimActions` : le lot d'écritures du dépliage bascule d'abord
//         `Sync_Applique` des lignes brutes qu'il retire ; Grist refuse tout le lot si un autre poste les a retirées). (5) **Un seul poste
//         travaille, les autres lui laissent le pas** (`YIELD_MS`, une heure renouvelée) : une page sait qu'un autre poste recopie quand elle
//         perd la course du dépliage, quand la ligne qu'elle attendait a été traitée sans elle (elle demande si **cette ligne** est encore
//         ouverte : en flux continu, la plus récente ne dit rien), ou quand son passage trouve des lignes dépliées qu'elle n'a pas écrites
//         (`otherWorks`, `yieldStep` : celle qui ne dépliait pas se retire sans rien déplier ; celle qui dépliait se retire au second croisement
//         de suite). Elle prend la suite si une ligne reçue reste ouverte une minute (`TAKEOVER_MS`), ou une version dépliée et pas recopiée
//         quinze secondes (`WAIT_MS`), et ne laisse alors plus le pas ; un passage demandé par la personne fait toujours le travail. Son écran
//         attend l'accalmie (`calmRefresh`). Une recopie croisée avec le ménage d'un autre poste n'est pas une erreur (`OVERTAKEN`). Réception
//         en lecture seule : la page d'un propriétaire ne laisse le pas à personne, celle d'un éditeur lui laisse toujours une minute
//         (`looks.seats`). (6) Les propres
//         écritures d'une page ne lui valent plus un passage de plus (`applyCount` du port du moteur, compté par `apply`). `noteTable` signale
//         aussi un historique montré qui change (`historyShape`), pour l'écran d'une page qui n'a pas fait le travail. Diagnostic : `looking()`
//         et le texte `diag.recv.look`. Rien n'est écrit autrement dans les documents hors la bascule de `Sync_Applique` d'une ligne brute
//         dans l'action qui la retire (sans trace : la ligne part dans le même lot). Port (hors la fonction facultative), tables, codes
//         (`CODE_FORMAT` 2) et texte des formules de `Synchro` inchangés (`formulas-golden` vert). Un hôte dont le port ne vient pas de
//         `createRestPort` garde le rythme d'avant tant qu'il ne donne pas `pickRows`.
// 5.9.0 (22 décembre 2026, audit externe, lot 3 : notes écrites par deux postes) :
//         une note du widget (note SOURCE dans `Synchro_Export`, note d'un journal dans `Synchro_Ids`) se lit, se change et s'écrit en entier :
//         deux postes qui l'écrivaient au même instant se l'effaçaient (un choix d'« Options », une table rangée ou refusée, une pause, une
//         invitation). Grist n'a pas d'écriture « seulement si rien n'a changé » sur une note (vérifié en 1.7.23 : un lot qui mêle
//         `BulkAddOrUpdateRecord` et une écriture de `_grist_Tables_column` est refusé, « Can only combine AddOrUpdateRecord and
//         BulkAddOrUpdateRecord with simple data changes »). Donc : (1) **marque** : une écriture qui compte laisse quatre à seize caractères
//         hexadécimaux en tête de la clé `ecrit` de la note (`WRITES_KEY`, les huit dernières, `logic/note-guard.js` : `stamp`, `holds`,
//         `writesOf`) ; (2) **relecture** (`note-keeper.js`, `updateNote(place, change, { sure })`) : la page relit la note 1,5 s puis 10 s après
//         (`CHECKS_MS`) ; sa marque absente dit qu'un autre poste a écrit par-dessus sans l'avoir lue, et le changement est refait sur la note
//         du moment (trois fois au plus, `TRIES` ; plusieurs changements effacés ensemble sont refaits dans leur ordre, en une écriture).
//         `updateSourceNote(change, { light })` et `updateJournalNote(journal, change, { light })` passent par là : `light` pour ce que le
//         passage suivant recalcule de toute façon (ce qui manque, le bilan, le sceau, les fiches des tables, le suivi des fichiers, une
//         observation), écrit comme avant, sans marque ni relecture (le rejouer remettrait une valeur périmée). `updateJournalNote` prend
//         aussi le verrou `gristsync-journal-note` entre les onglets du navigateur. `portNow()` (`port.js`) : le port du moment, pour qu'une
//         relecture remise à plus tard ne parle pas à un autre document. `setNoteChecks`, `noteChecks` : pour les essais.
//         **Ce qui est écrit de plus dans un document : la clé `ecrit` des deux notes** (aucun secret, aucune donnée ; une version d'avant la
//         garde sans la lire, parce que chaque changement garde les clés qu'il ne connaît pas). Limites : l'autre poste n'est pas retenu, le
//         changement est remis après coup (1,5 s à 10 s) ; il ne l'est pas si la page se ferme avant la relecture, ni si l'écriture de
//         l'autre poste arrive après la dernière relecture. Port, tables, codes (`CODE_FORMAT` 2) et texte des formules de `Synchro`
//         inchangés (`formulas-golden` vert).
// 5.10.0 (22 décembre 2026, audit externe, lot 4 : savoir sans ouvrir le widget si les tables sont à jour) :
//         (1) **Table d'état des réceptions, sur demande** (`logic/status-table.js`, `target/status-table.js` : `statusKind`, `createStatusTable`,
//         `syncStatusTable`, `removeStatusTable`) : une table `<préfixe>Synchro_Etat` dans le document qui reçoit, une ligne par réception
//         alimentée par un webhook, que **Grist calcule lui-même** à chaque arrivée dans le journal, page du widget fermée : lignes en
//         attente (`lookupRecords(Sync_Applique=False)`), état (« À jour », « En attente de recopie », « Journal introuvable »), date du
//         dernier envoi arrivé et de la dernière recopie (formule de déclenchement sur les deux comptes, heure lue par `time.time()` et non
//         `NOW()`, que Grist recalculerait toutes les heures). Jamais créée d'office, jamais reprise si une table de ce nom n'est pas celle
//         du moteur (`statusTableForeign`), retirée avec sa page. Les formules nomment les journaux en clair (comme celles de `Synchro`) :
//         `syncStatusTable(schema)` les remet d'accord, avec les lignes, quand les réceptions changent (à appeler à l'affichage complet de
//         l'écran, pas à chaque redessin). Libellés et états écrits dans le document dans la langue de la personne qui crée la table :
//         textes `status.col.*`, `status.ok`, `status.waiting`, `status.lost`, `status.page`, `status.format.date`, `status.format.time`,
//         demandés au port (`port.text`). Mesuré (journal de 5 000 lignes, vrai Grist 1.7.23) : une arrivée 11 ms sans la table, 12 ms avec.
//         (2) **Page en arrière-plan, en secours** (`dueHidden`, `HIDDEN_MS` 60 s) : une page cachée ne recopiait rien ; elle demande
//         maintenant une fois par minute la plus récente ligne ouverte de chaque journal (une ligne, `pickRows`), toujours patiente : elle ne
//         passe que si une ligne reçue attend depuis `TAKEOVER_MS` (`WAIT_MS` pour une version dépliée) sans qu'une page visible s'en soit
//         chargée. Ni passage de routine, ni lien public, ni écran refait. Sans `pickRows` dans le port : rien, comme avant. Le navigateur
//         peut endormir un onglet caché : un secours, pas une promesse.
//         Rien n'est écrit dans un document sans le geste de créer la table. Port, tables d'avant, codes (`CODE_FORMAT` 2) et texte des
//         formules de `Synchro` inchangés (`formulas-golden` vert).
// 5.11.0 (22 décembre 2026, audit externe, lot 6 : colonne renommée, rattachement par plusieurs colonnes, durée de conservation) :
//         (1) **Colonne renommée ou supprimée dans la SOURCE.** Les formules de `Synchro` lisent les colonnes par leur nom : une table
//         dont une colonne envoyée, ou lue par son filtre, manque n'envoie plus rien (lot `{"lignes": [], "total": 0, "absentes": [...]}`,
//         suivi `gel:<colonnes>`, marque du lot négative : l'heure de la première modification faite pendant l'attente). La page d'un
//         propriétaire remet l'export d'accord (`repairRenames`, `repairFrozen` par `startAutoCatchUp(onDone, { frozen })`) : colonne
//         renommée suivie par son numéro Grist (`refs` de l'entrée de l'export ; témoin : sa place dans les dépendances de `MajLe`), envoyée
//         sous son nouveau nom avec `was` (anciens noms) dans la description signée ; colonne supprimée retirée de l'export ; filtre jamais
//         élargi. La CIBLE range la colonne renommée dans la même colonne d'ici (`followSourceRenames`) et dit une table gelée (`absent`).
//         Échange : l'export de retour dit `was` (`returnRenames`), et le document qui a renommé lit encore l'ancien nom dans ce que
//         l'autre a envoyé avant de l'apprendre (`exchangeColumns(…, aliases)`). `thawMarks` : Grist ne recalcule pas une formule de
//         déclenchement pour un renommage, le rattrapage rend positive la marque d'une table dégelée à la main. Tant qu'une table
//         attend (`readsMissing`), `refreshMajLe` ne retire rien de la liste que suit `MajLe` (le témoin) et `refreshOptions` laisse
//         sa description : un appel parti d'un état lu avant la remise d'accord ne la défait pas.
//         (2) **Rattachement par plusieurs colonnes** : `match` d'une destination = un nom ou une liste d'au plus `MATCH_MAX` (3).
//         (3) **Durée de conservation** : `oubli` (jours) dans la note d'un journal ; `forgetOld` vide, une fois par heure au plus, ce que
//         vide `cleanJournal`, pour ce qui est arrivé depuis plus longtemps. Sans `oubli`, rien ne change. Jamais en Échange.
//         (4) **Repère des coups d'œil pris après les écritures de la page** (`markOwnWrites` de `target/loop.js`, une comparaison
//         `docChanges` de plus par passage qui écrit) : une retouche faite à la main dans les secondes qui suivent une écriture de la
//         page est relue au coup d'œil suivant, plus au passage de routine (défaut de la 5.8.0, trouvé par le parcours complet).
//         **Le texte des formules de `Synchro` change** (`formulas-golden` mis à jour). Port, noms de tables et codes (`CODE_FORMAT` 2) inchangés.
export const ENGINE_VERSION = '5.11.0';

// Version de l'application qui fait tourner le moteur : elle est écrite dans les codes d'invitation
// et de réponse (qui s'en servent pour avertir d'un code plus ancien ou plus récent, voir
// versionNote). Donnée par startEngine ; à défaut, celle du moteur.
let appVersionValue = ENGINE_VERSION;
export const setAppVersion = (version) => {
  if (version !== undefined && (typeof version !== 'string' || !/^[0-9A-Za-z.+_-]{1,32}$/.test(version))) throw new Error(`version invalide : ${JSON.stringify(version)}`);
  appVersionValue = version || ENGINE_VERSION;
};
export const appVersion = () => appVersionValue;
