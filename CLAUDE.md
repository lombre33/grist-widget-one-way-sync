# syncPlus : instructions pour Claude

## Le projet

Synchroniser **à sens unique** une table d'un document Grist SOURCE vers un document Grist CIBLE
de la même instance (cible principale : `grist.numerique.gouv.fr`, instance DINUM), sans serveur
à héberger. L'idée est née dans FormPlus (https://github.com/lombre33/FormPlus), mais le widget est
**totalement indépendant** : aucun code partagé, aucune mention de FormPlus dans l'interface.
FormPlus ne sert que de référence sur la gestion des clés de formulaire ; ne jamais le modifier
depuis ici.

Lire d'abord : `docs/01-etude-faisabilite.md` (étude complète, preuves dans le code de
grist-core et tests réels) et `docs/02-procedure-test-dinum.md` (test réel réussi sur DINUM le
14 octobre 2026).

## Conventions d'Antoine

- Répondre en français.
- **Nom : « Sync+ » à l'écran, « syncPlus » pour le produit** (Antoine, 12 novembre : « Le produit sera syncPlus pour être
  cohérent avec le reste du naming de GFS », puis, sur l'écriture montrée : « à l'écran : Sync+ »). **« Sync+ »** : tout ce que le
  widget affiche (titre de l'onglet et de la barre en français et en anglais, fenêtre des nouveautés, diagnostic, consignes à
  transmettre, tutoriel intégré) et, dans les README et `docs/04`, le nom à choisir dans la galerie et l'exemple de nom de page.
  **« syncPlus »** : le produit et le dépôt (titre des README, qui disent une fois « Sync+ à l'écran », doc de développement,
  commentaires, `GFS-ETAT.md`). Plus de « Synchro », « Sync », « Synchro Grist » ni « Grist Sync » comme nom. **Ne changent pas** :
  la table technique `Synchro` et ses colonnes (formules, webhooks, règles d'accès, codes), la marque `syncPlus` des partages
  (`MARK_KEY`), l'adresse publique (`WIDGET_URL`). Une expression régulière d'essai échappe le « + » (`/^Sync\+ …/`).
- Toute question à choix (2 à 4 options) passe par une carte de décision dédiée quand l'outil
  existe dans la session, jamais par des options écrites dans le corps du texte.
- Jamais la charte graphique DSFR (réservée aux services de l'État).
- **Charte d'interface** : les règles communes des widgets Grist Factory s'appliquent
  (`planning/identite-ui-ux-grist-factory.md` du dépôt https://github.com/lombre33/publipostageGrist,
  §1). Résumé de ce qu'elles imposent ici : `docs/03-proposition-ux-et-droits.md`, section 6.
- Git : travail directement sur `main`, commit et push sans pull request ni confirmation, une
  fois le travail vérifié (tests verts).
- Publication : l'Alpha est en ligne sur grist-factory (V0.5.8 transmise le 16 octobre). Seule la
  branche `alpha` y part : un bug de l'Alpha s'y corrige (puis `main` le reprend). Depuis le
  16 octobre (Antoine : « si les correctifs sont prêts pour l'alpha ils peuvent être publiés
  directement sur le dépôt live »), un correctif prêt et testé sur `alpha` était transmis pour
  publication sans lui redemander (le commit au fil coordinateur du projet). **`main` (V0.6 et
  plus) n'y part pas sans demande explicite d'Antoine.**
  **Depuis le 6 novembre, l'Alpha est gelée** (Antoine : « on ne touche pas au code de l'alpha et au
  dépôt public. On corrige sur dev. On pushera une v beta bientôt ») : rien n'est commité sur `alpha`,
  rien n'est transmis à grist-factory ; cela remplace la règle du 16 octobre. Tout correctif va sur
  `main` et part avec la prochaine Bêta.
- Avant de coder lourdement, se mettre d'accord avec Antoine sur le parcours et les
  fonctionnalités (proposition en cours : `docs/03-proposition-ux-et-droits.md`).

## Ce qui est établi (ne pas redécouvrir)

**La chaîne qui marche, vérifiée en local (Grist 1.7.21) et sur DINUM :**

1. Dans la CIBLE, un formulaire Grist publié sur une table `Journal` fournit une clé de partage.
   Son lien copié a la forme `https://<instance>[/o/<équipe>]/forms/<clé>/<n>`.
2. Dans la SOURCE, un **webhook natif** (Paramètres du document, API, « Gérer les points
   d'ancrage Web », événements `add` et `update`) pointe sur
   `https://<instance>[/o/<équipe>]/api/s/<clé>/tables/Journal/records?flat=1`.
3. `?flat=1` (non documenté, utilisé par les tests de grist-core, `DocApi.ts:595-609`) fait
   accepter le corps du webhook (tableau nu de lignes complètes) et retire `id`. Chaque ajout ou
   modification devient une nouvelle ligne de `Journal`, en anonyme, en ~1 s.

**Pièges vérifiés :**

- La clé de formulaire n'autorise **que l'ajout** : `PUT` (upsert), `PATCH`, suppression et
  lecture lui sont refusés. La mise à jour se fait donc dans la CIBLE (designs A et C) ou par un
  relais authentifié (design B).
- Chaque clé envoyée doit être une **colonne de données** de `Journal` (colonnes formules de la
  SOURCE comprises), sinon `400 Invalid column` : la file du webhook se bloque.
- Une **Référence** affichant une autre colonne, ou une **mise en forme conditionnelle**, dans la
  table SOURCE ajoute des colonnes cachées `gristHelper_*` impossibles à créer dans la CIBLE : le
  mode direct casse. Table SOURCE « plate » obligatoire.
- **Pas d'événement de suppression** (`add` et `update` seulement) : suppression logique par une
  colonne booléenne `Supprime`.
- Les `id` sont retirés et réutilisés : clé stable = colonne remplie à la création par une
  formule de déclenchement `UUID()`.
- La file d'envoi est **FIFO et bloquante** : un envoi en échec est retenté ~15 min et bloque
  tous les suivants du document, puis est repoussé en fin de file (l'ordre d'arrivée n'est plus
  garanti, trier sur un horodatage `MajLe`). Bouton « Effacer la file d'attente » ou
  `DELETE /api/docs/<doc>/webhooks/queue`. Vécu sur DINUM le 14 octobre.
- Sans Redis, la file vit en mémoire (perdue au redémarrage). Livraison « au moins une fois ».
- Créer le webhook n'envoie aucune ligne existante : chargement initial en « touchant » les
  lignes par tranches de moins de 1000.
- Le lien du formulaire est un **droit d'écriture** sur toutes les colonnes de `Journal` : ne
  jamais le diffuser. Il est lisible par tout propriétaire de la SOURCE.
- Le webhook lit les lignes sans les règles d'accès : une table d'export minimale évite de copier
  des colonnes masquées.
- Un widget ne peut pas être le « travail de fond » : il ne tourne que page ouverte, et chaque
  onglet ouvert agit en double.
- Un widget servi depuis une autre origine (GitHub Pages) ne peut envoyer ni cookie ni en-tête
  `Authorization` à Grist (403 « Credentials not supported for cross-origin requests ») : pas de
  clé d'API depuis un widget. L'accès au document courant passe par `grist.docApi`.

- La clé du formulaire peut écrire **toutes** les colonnes de `Journal`, même absentes du
  formulaire : aucun état qui donnerait plus de pouvoir que l'injection de versions ne doit y vivre
  (la marque `Sync_Applique` en est l'exemple acceptable).
- Les vraies suppressions passent sans formulaire : une table SOURCE d'une ligne, formule
  `"ids:" + " ".join(T.all.id_sync)`, surveillée par un second webhook : recalculée (et envoyée)
  à chaque ajout ou suppression, pas à une modification. Vérifié le 14 octobre.
- Un widget **replié** dans Grist continue de tourner (vérifié le 14 octobre).
- **Accès complet** (Antoine, 6 novembre : « bien rajouter que le widget a besoin d'avoir les accès
  complets et un screen dédié du panneau », dans le tutoriel et dans l'interface) : le réglage est
  dans le **panneau de droite** de Grist (pas celui de gauche, qui liste les pages), onglet du
  widget (« Personnalisée »), section « Niveau d'accès » : liste « Pas d'accès au document » /
  « Lire les données source sélectionnées » / « Accès complet au document », et, tant que rien n'est
  décidé, une bulle « Le widget a besoin de full access à ce document » avec Accepter et Refuser
  (vérifié dans Grist 1.7). Le panneau est **fermé** à l'ouverture d'un document déjà installé :
  icône tout en haut à droite. Sans accès, `grist.docApi` refuse la lecture : le widget montre le
  message `start.access` et `accessHelp()` (`js/tutorial.js`), avec trois captures **pleine page**
  (Antoine : un screen « qui montre où est le panel », widget ouvert assez large pour qu'on le voie)
  à cadre rouge : `docs/images/00g` (panneau fermé, icône d'ouverture), `00e` (panneau ouvert,
  « Niveau d'accès » et Accepter) et `00f` (la liste), faites à l'échelle 2 par `accessShots`
  (`CAPTURES=1 ONLY_ACCESS=1` ; le widget y retire ses propres images pour ne pas se montrer
  lui-même). Une fois l'accès accordé, par « Accepter » comme par la liste,
  Grist recharge le widget qui démarre seul (testé : `accessSteps`). Même écran pour SOURCE et CIBLE :
  le contrôle se fait au démarrage, avant de connaître le rôle.
- Plusieurs formulaires publiés sur la même page partagent une seule clé, et cette clé lit aussi
  les colonnes **et leurs descriptions** (donc les notes) des tables de tous les formulaires de la
  page (vérifié). Depuis la V0.5 : un formulaire par page, une clé par réception.
- `_grist_Pages.options` `{"collapsed": true}` replie une page par défaut ; `indentation` en fait
  une sous-page.
- Ajouter une section à la page du widget recrée l'iframe du widget : toute étape qui en ajoute
  une doit pouvoir reprendre où elle s'est arrêtée. Créer le formulaire sur une autre page, la
  ranger sous celle du widget (`indentation`) et replier celle-ci ne recharge pas le widget
  (vérifié en V0.5, `window.sameFrame` dans le test). Depuis la V0.5.1 (Antoine, 16 octobre :
  « pour que les gens la trouvent »), la page du formulaire reste à la racine, en fin de liste, et
  la page du widget n'est plus repliée. `Synchro` n'a toujours pas de page.
- `AddColumn` ne met une colonne que dans « Données source » et la fiche, pas dans les vues de la
  page : une colonne ajoutée plus tard à une destination arrivait cachée. `AddVisibleColumn` l'ajoute
  aux vues en grille (vérifié, V0.5.1).
- `CreateViewSection(table, 0, 'form')` crée une page nommée « New page » : la renommer.
  `RemoveTable` efface aussi la page devenue vide de son formulaire (mais pas son partage).
- Une règle de colonne `user.Access == VIEWER` → `-R` sur `Synchro_Export` retire la colonne **et
  sa description** de `GET /tables/Synchro/columns` en anonyme (cette route seulement : dans les
  métadonnées, `_grist_Tables_column`, Grist vide les **options** d'une colonne cachée mais pas sa
  **description**, voir la V0.18.0) ; le filtre des lignes sur cette colonne et la règle de ligne
  marchent toujours (vérifié, lien public).

## Après l'Alpha (branche `beta` fusionnée dans `main` le 16 octobre)

Plan : `/mnt/project-files/notes/beta-plan.md` ; pièces jointes :
`/mnt/project-files/notes/beta-pieces-jointes.md` (accord d'Antoine le 16 octobre, codé en V0.7.0).
- Échange à plusieurs (fait) : un export en Échange accepte plusieurs participants (« Ajouter un
  participant », mode Échange seul). Chaque participant a son journal de retour chez A, dont la note
  garde l'id de son webhook (`hook`, posé à l'approbation ; un Échange plus ancien est retrouvé par
  le document cité dans le mémo). Dès deux participants, `markHub` marque la ligne `echange` de
  `Synchro` (`Synchro_Colonnes` = `HUB`, 'plusieurs' ; le webhook ne l'envoie pas) : la formule du lot
  ne tait plus l'écho (`mute`), donc ce qu'un participant envoie repart vers tous, lui compris (sans
  effet chez lui, même MajLe). Chez A (`hub` dans `copyContext`, journal `retour` d'un export
  marqué), une ligne cochée `Supprime` n'est pas effacée mais recopiée cochée (sinon elle ne
  repartirait pas) ; `withoutEffect` compare alors aussi `Supprime`. Révoquer un participant
  (`removeParticipant`) n'enlève que son webhook (avec la ligne `fin`) et son journal ; chez lui,
  un journal `echange` qui voit `ended` arrête son envoi de retour (`stopReturn`, propriétaire),
  pour ne pas bloquer sa file. Testé de bout en bout (A, B, C) dans `exchangeSteps`.
- Règles de A (fait) : dans « Modifier » d'un export en Échange (étape Nom, `rulesBlock`), chaque type
  de changement des participants (ajout, modif, suppression) est Accepter, Refuser ou À valider, et
  un refus « corriger » (défaut) ou « signaler », notés dans la note d'exports (`regles`, `refus` ;
  `exchangeRules` rend null si tout est accepté). Chez A, `planConsolidation` classe d'abord
  (`versionEffect`), puis écrit (`writeEffect`), refuse (`refuseEffect` : marque `refus`, `Sync_Avant`
  `{v, k}`) ou laisse en attente (`reviewItem`, version non marquée, gardée par la purge). Décision
  sur la carte (`decide`, par id de version, appliquée par un passage). Refus corrigé (`fixActions`) :
  MajLe de la ligne d'ici = version refusée + 1 ms, ajout refusé = ligne cochée Supprime ici, dans un
  lot d'écritures à part (sans toucher la ligne `echange`, sinon l'écho est tu à deux), puis
  `Synchro_Renvoi` du lot = `refus<heure>:<ids>` (`askResend`), effacé après 60 s
  (`clearFixMarks`). En Échange, Supprime est comparée et écrite partout où la destination l'a
  (`deleteCol`) : une version plus récente non cochée fait revenir une ligne cochée. Écarts
  (`refusedGaps`) : dernière version `refus` d'une clé que la ligne d'ici n'a pas dépassée.
- Pièces jointes (V0.7.0, `js/logic/files.js`, `js/source/files.js`, `js/target/files.js`) : une
  colonne Pièces jointes ne part que cochée (décochée par défaut). Dans le lot, la cellule vaut
  `[[fileIdent, nom, taille], ...]` (formule `g()`), que `expandRows` rend `['L', triplet...]`. Une
  table qui envoie des fichiers a une ligne `fichiers` dans `Synchro` (`Synchro_Lot` : JSON
  `fileIdent -> [n°, nom, taille]` des lignes de l'export, filtre compris ; le webhook ne l'envoie
  pas). Le rattrapage SOURCE (`catchUp`, propriétaire, page ouverte) télécharge chaque fichier dû
  (`/attachments/<n°>/download`) et poste ses morceaux (512 Kio bruts, environ 700 ko en base64)
  directement à l'adresse du webhook de chaque destinataire (`postToHook`), en lignes `fichier`
  (`Synchro_Colonnes` : sha, nom, taille, n, parts, envoi ; `Synchro_Lot` : le morceau), sous le
  budget des renvois. Suivi par export dans la note SOURCE (`fichiers` : `{f, h, p}`, empreintes
  abrégées à 16 caractères ; tout webhook de `h` a tous les fichiers de `f`, `p` garde ce qu'ont
  reçu les autres), sans table de plus ; « Tout renvoyer » le vide (`forgetHooks`), un webhook en
  échec attend 10 min. On reconnaît un fichier aux 40 premiers caractères de `fileIdent` (SHA-1 ;
  l'extension peut être devinée du type). CIBLE : `planUnpack` laisse les morceaux de son export
  (ceux d'un autre export sont suspects) ; `receiveFiles` garde l'envoi le plus récent de chaque
  fichier, vérifie taille et SHA-1, dépose (`POST /attachments`) s'il n'est pas déjà là, efface les
  morceaux (un envoi incomplet depuis un jour aussi) ; un dépôt refusé est retenté au bout de
  10 min. La recopie ne met dans une cellule que les fichiers présents (`resolveRows`), note
  `waiting` (empreintes abrégées) dans la note du journal, et complète une cellule quand un fichier
  arrive si elle vaut encore la résolution partielle (`fillActions`). Carte : « N fichiers
  attendus », fichiers de plus de 25 Mo, rien par lien public. Depuis la 0.14, en Échange, les
  fichiers circulent dans les deux sens (voir la V0.14.0 dans `docs/historique-versions.md`). Une CIBLE d'avant la 0.7 refuse un lot qui porte des fichiers.
  Testé de bout en bout dans `filesSteps` (`ONLY_FILES=1`). Depuis la 0.8, un fichier n'est déposé
  que si une version du journal ou une cellule en attente (`waiting`) le cite (`citedFiles`) : les
  morceaux ne sont pas signés ; un fichier non cité attend un jour (`old`), puis est effacé. Depuis
  la 0.9, les morceaux en attente (envois incomplets `partial`, fichiers non cités) sont bornés à
  `PARKED_MAX` (2 × 25 Mo) par journal, une fois toutes les versions dépliées (`parkedOverflow`, les
  plus anciens partent ; seuls les envois incomplets en trop comptent comme suspects).
- Sécurité (V0.8.0, corrections 1 à 13 de `/mnt/project-files/notes/audit-securite-donnees/corrections-impacts.md`,
  niveau choisi par Antoine : « Standard + case Renforcé ») ; logique pure dans `js/logic/trust.js`
  et `js/logic/acl.js`, règles posées par `js/acl.js` (`syncRules`) :
  - `GET <instance>[/o/<équipe>]/api/s/<clé>` en anonyme rend nom, identifiant (complet), dossier
    et équipe du document de la clé (vérifié) : `shareInfo` dans `js/grist.js`, `sameDoc` compare
    par préfixe d'urlId (12 caractères au moins). Vérifié à « Vérifier » (SOURCE), à la lecture d'une
    invitation d'Échange (CIBLE), et toutes les heures par webhook (`checkHooks`, onglet Envoyer ;
    depuis la 0.9, une adresse qui n'est plus `…/api/s/<clé>/tables/<T>/records?flat=1` sur l'instance
    du document est signalée, `send.person.badAddress`).
  - Code de contrôle (`controlCode`) : 6 caractères de SHA-256(`<clé de partage>\nsecret\n…`) depuis
    la 0.9 (avant : l'adresse entière, dont le préfixe `/o/<équipe>` que Grist ne contrôle pas pour
    une clé de partage : forgeable par essais), « XXX-XXX ». Depuis la 0.10, ce que chaque côté a
    lu y entre (`codeFacts` : niveau, clé publique de l'invitation, et pour le code de la réponse
    celle de la réponse) : une clé publique remplacée en route ou une sécurité renforcée retirée
    (N12) change le code, que A compare obligatoirement en Renforcé. Secret
    toujours ; invitation valable 7 jours (`expire`, `isExpired`, « Refaire le code » remet `at`).
  - Signatures (clé par destinataire depuis la 0.10, N4) : aucune clé secrète dans les codes.
    L'invitation porte `pub` (ECDH P-256, `newKeyPair` ; la privée reste dans l'entrée de la note
    SOURCE, champ `prive`, jusqu'à l'approbation), la réponse aussi (paire tirée par la CIBLE,
    privée jamais gardée ; `pub` et `pubSource` dans la note du journal pour refaire la réponse) ;
    `linkKeys` (ECDH puis HKDF-SHA256, sel `export|invitation`) rend `down` (envois de la SOURCE) et
    `up` (retour d'un Échange). SOURCE : ligne `signature` de `Synchro` = JSON `{ webhook : clé }`
    (`readKeys` ; une clé hexadécimale seule = clé commune d'avant la 0.10, `'*'`, gardée par
    `keptKeys` tant qu'un webhook n'a pas la sienne), posée sous l'id de l'invitation avant
    `createWebhook` puis sous l'id du webhook (`putRecipientKey`), effacée à la révocation
    (`pruneKeys`). Côté CIBLE d'un Échange : `setOnlyKey` (étiquette `retour`, puis le webhook). Les
    formules (`signed()` de `formulas.js`) ajoutent `, "sigs": {<8 hex de SHA-256(clé)>: <32 hex>}}`
    (HMAC de SHA-256(`export|table|type|colonnes|texte`), une par clé, triées) ; `endRows(export,
    hook)` signe la ligne `fin` pour ce seul webhook. Le format `"sig"` d'avant la 0.10 est encore lu.
    Écrire la ligne `signature` recalcule tous les lots de l'export : `updateKeys` n'écrit que si les
    clés changent (un renommage d'étiquette ne change pas le texte signé, donc rien ne part).
    CIBLE : clé dans la description de `id_sync` des destinations (`{"signature": {<place>: clé}}`,
    `storeKey`, `receivedKey`) ; place = export, ou le journal pour un journal de retour d'Échange
    (`keySlot`). Un code d'invitation 0.9 (`cle` sans `pub`) : `codeOld` ; une réponse sans `pub` :
    `inviteOld` (refaire le code). Vérifié (e2e) : clés différentes pour deux destinataires, clé du
    révoqué retirée, lot signé avec la clé du révoqué rejeté par l'autre, lot signé avec une clé
    tirée de l'invitation seule rejeté en Échange. `checkSigned` : 'bad' rejeté (suspect), 'bare' (liste vide non signée : colonnes non
    lues), morceaux de fichiers non signés. Une réception sans clé accepte tout (branchée avant ;
    sa carte le dit, `recv.unsigned`). Versions et listes de plus de 600 s dans le futur rejetées
    (`planUnpack`, `now`). `SIG_KEY` est dans `logic/common.js` (trust.js et codes.js s'importent).
  - **Sceau (0.9)** : la clé du formulaire peut créer une ligne SANS `Synchro_Type`, prise avant pour
    une version déjà dépliée, jamais contrôlée (injection de versions, listes de seaux vides,
    citations de fichiers, offres de tables). Le dépliage scelle chaque ligne qu'il crée : colonne
    `Sync_Sceau` du journal (propre au journal, ajoutée par `upgradeJournal`), HMAC de `sealText`
    (export, table, clé, MajLe, Supprime, données, listes ; pas `Sync_Recu`, que la recopie récrit pour une suppression vue dans une liste : l'e2e l'a montré, 11 000 versions légitimes effacées) avec la clé de signature
    (`sealer`, `sealRows`, `checkSeals` dans trust.js ; `sealing`, `trusted` dans target/loop.js,
    cache des sceaux vérifiés par journal). Une ligne dépliée (`isUnpacked`) au sceau faux est
    effacée et comptée suspecte. Note du journal : `sceau` = empreinte de la clé (8 hex) ; si elle
    change (première fois, nouvelle invitation), les lignes dépliées présentes sont rescellées ;
    `sceau` noté sans clé trouvée : `failure('keyLost')`, le journal n'est plus recopié. Testé
    dans l'étape « lignes forgées » de l'e2e (11 lignes rejetées). Les colonnes d'état
    (`Sync_Applique`, `Sync_Etat`, `Sync_Avant`, `Sync_Recu`) restent hors sceau : la clé ne peut
    que créer. Toute colonne qu'une recopie récrit sur une version doit rester hors sceau.
  - Échange (0.9) : une invitation dont l'export est un export local (note SOURCE ou `Synchro`)
    est refusée (`exportTaken`, dans `readInvitation` et `wireExchange`), sauf reprise du même
    Échange. Une reprise (`showRelink`) tire toujours de nouvelles clés (0.10) : elle se confirme,
    fiche affichée.
  - Règles d'accès du widget (mémos dans `logic/acl.js`) : lien public, puis `Synchro` réservée aux
    propriétaires (5 règles, exception éditeur pour la recopie d'un Échange, limitée depuis la 0.9
    aux exports en Échange : `ownerAclRules(exchangeIds)`), puis journaux réservés aux éditeurs
    (`note.reserve`, case cochée à l'acceptation ; seul un propriétaire pose la règle, qui note
    `reserved` dans la note du journal quand elle est en place, et la carte d'un éditeur dit
    `recv.reserve.owner` en attendant : un non-propriétaire ne lit pas `_grist_ACLRules`, vérifié
    dans GranularAccess). **Limite** : par défaut, Grist donne aux éditeurs le droit de structure
    (règle spéciale SchemaEdit, rangée par l'interface dans la ressource `*` : `user.Access != OWNER`
    → `-S` quand la case est décochée) ; ils peuvent alors réécrire les formules de `Synchro`. En
    Renforcé, la carte de l'export le signale (`editorsEditStructure`). **Piège vérifié** : Grist range chaque
    `AddRecord` de règle avant la première position plus grande, positions toujours positives :
    des ajouts successifs à positions négatives s'inversent, et le widget reposait les règles à
    chaque chargement (rechargement en boucle). Tout part en un seul `BulkAddRecord`. Changer une
    règle recharge le document : l'onglet affiche `common.reloading` et se redessine au bout de 8 s
    s'il est encore là ; jamais pendant un assistant (`.scrim`). Grist refuse tout changement de
    règle tant qu'une ressource nomme une table absente (« Invalid tables in rules »), mais rien
    d'autre (vérifié) : `removeTechnicalTables` laisse donc les règles d'une table effacée, et le
    `syncRules` suivant d'un propriétaire libère sa ressource (`aclActions`, `missing`). Les retirer
    tout de suite rechargeait le widget au milieu de l'action (`markHub` sautait). Pour la même
    raison, les redessins périodiques (`refreshSource`, `refreshTarget` : `periodic`) ne posent
    jamais de règle ; seuls l'ouverture d'un onglet et le dessin qui suit une action le font (vu :
    un redessin du passage de recopie rechargeait le widget pendant « Arrêter la réception », et
    le partage du formulaire effacé restait). Une requête en cours pendant ce rechargement échoue
    (« Failed to fetch ») : `select` (`js/main.js`) réessaie l'onglet une fois au bout de 3 s et ne
    l'écrit qu'en avertissement (vu une fois au test, au démarrage d'Envoyer). Un onglet cliqué
    pendant le démarrage l'emporte sur le premier écran (`picked`, `ready` dans `js/main.js` ; le
    test clique dès que la barre d'onglets paraît). Un lecteur de la CIBLE ne voit plus le journal, donc pas la réception (accueil
    à deux tuiles, puis `recv.emptyViewer`).
  - Vague de suppressions : **retirée en 0.13.4** (voir cette version dans `docs/historique-versions.md`) ; la CIBLE applique toutes les suppressions.
  - Renforcé (case à l'invitation, `renforce` dans l'invitation et la note) : comparaison du code
    exigée (`codeNotCompared`), pas de lien public (la vague stricte a été retirée en 0.13.4). Lien public refusé si une règle
    d'autrui cache des lignes ou colonnes d'une table de l'export (`hiddenTables` ; depuis la 0.9,
    une règle sur `*` les vise toutes, et les tables affichées par une Référence de l'export comptent,
    `readTables` ; revérifié à chaque « Modifier » d'un export public, refus `publicHiddenEdit`, et à
    chaque affichage de la carte, `send.public.hiddenNow`), colonnes publiques listées en rouge,
    alerte si le lien public n'est pas en lecture seule. Échange rangé dans une
    table existante : `confirmOutgoing` liste ce qui repartira. Consignes : `WIDGET_URL`
    (`js/config.js`), galerie d'abord.

## Le design préféré d'Antoine (design C)

Le webhook dépose les versions dans `Journal` (table A). Un widget en accès complet, ouvert dans
la CIBLE par un éditeur, lit `Journal` (`grist.docApi.fetchTable`) et met à jour une table normale
éditable B avec les droits de cette personne (`grist.docApi.applyUserActions`, par exemple une
action `BulkAddOrUpdateRecord` par clé `id_sync` : vérifier sa signature exacte dans
`sandbox/grist/useractions.py` de grist-core). Conditions : ne tourne que si un éditeur ouvre la
page du widget ; noter dans B la dernière version de `Journal` appliquée pour ne pas écraser une
retouche manuelle ; écritures idempotentes (deux onglets ouverts ne doivent rien casser) ; purge
possible des lignes de `Journal` déjà appliquées.

Autre rôle utile du widget côté SOURCE : créer le webhook lui-même. Vérifié : un widget en accès
complet ouvert par un propriétaire obtient un jeton par `grist.docApi.getAccessToken()` et peut
appeler `POST /api/docs/<source>/webhooks?auth=<jeton>` depuis GitHub Pages.

## Moteur 1.0.0 (7 novembre 2026, rien de visible : l'écran reste à la V0.13.2)

Consignes de GFS (suite d'apps Grist Factory) : son explorateur lira **le moteur** de syncPlus pour partager un dossier ou un
fichier entre deux documents qui ont GFS (décision du porteur du 6 novembre, dépôt `lombre33/grist-widget-GFS`, `consignes/sync/`,
001 et 002 ; la réponse est `GFS-ETAT.md` à la racine, **fichier de développement, jamais publié** ; ne rien pousser chez GFS).
Antoine, 7 novembre : « tu peux travailler sur main [...] attention à ne pas créer des risques de sécurité ou modifier des
comportements du standalone pour GFS ». Donc : aucun lien avec GFS dans le code de syncPlus (pas de `gfs.json`, pas d'entrée au
catalogue), syncPlus seul se comporte comme avant, tout est dans `js/engine/` (mode d'emploi : `js/engine/README.md`) :
- **`js/engine/`** : logique pure, pages, règles d'accès, Échange, et la part sans écran de la SOURCE et de la CIBLE (renvois,
  rattrapage, journaux, recopie, pièces jointes). Rien n'y lit `document`, `window`, `location`, `navigator`, `localStorage` ni
  `grist` ; les écrans appellent le moteur, jamais l'inverse (`tests/unit/engine.test.mjs`, avec le contrôle des imports).
- **Un seul `port`** (`engine/port.js`, `PORT_SHAPE`) : `startEngine({ port, prefix })` dans `js/main.js`, avec `js/sync-port.js`
  (les fonctions de `js/grist.js`, les textes `i18n`, la visibilité de la page, `localStorage`). Les modules du moteur importent de
  `port.js` les noms de l'ancien `grist.js`, résolus **à l'appel**, jamais à l'import.
- **Préfixe de tables** (`prefix`, défaut `''` : les noms d'avant) : `SYNC_TABLE`, `JOURNAL_PREFIX` (liaisons vivantes de
  `logic/common.js`, fixées par `setTablePrefix`) et `destTableId` ; les colonnes (`Synchro_*`, `id_sync`, `MajLe`) et les mémos
  de règles d'accès ne changent pas. Une valeur évaluée à l'import ne verrait pas le préfixe (d'où `filterLines()` et `readLines()`
  dans `formulas.js`). Lien public : les deux documents doivent avoir le même préfixe.
- **`ENGINE_VERSION`** (`engine/version.js`) : 1.0.0, elle ne suit pas la version de syncPlus ; mineure pour un ajout, majeure pour
  un port, un nom de table ou un format qui ne se lisent plus pareil. À dire dans `GFS-ETAT.md` avec le commit.
- Fichiers scindés en deux parties (écran / moteur) : `form-link.js` (le test du lien), `source/{actions,estimate,keys}.js`,
  `target/dest.js` (`checkDests`) ; `schemaFrom` (`logic/schema.js`) bâtit le schéma pour n'importe quel port ; `resendTables`
  rend son avancement par un rappel (`progress`), l'écran le montre (`progressTo`).
- **Moteur 2.0.0 (9 novembre, consignes 003 second lot, 004 et 005)** : version **majeure** parce que le port exige quatre
  fonctions de plus (`shareInfo`, `publicAccess`, `renameWebhook`, `journalStats` : un port écrit pour 1.0.0 est refusé par
  `setPort`), toutes dans `createRestPort`. Ce qui est entré dans le moteur :
  - **les requêtes REST, une seule fois** (`engine/rest-port.js`, `createRestPort({ docApi, http })`) : webhooks (condition
    relue, file vidée avant l'effacement, avis de fin), `docChanges` (état perdu = inconnu), SQL, envois directs limités à
    l'instance, fiche d'un partage, document public, pièces jointes. L'hôte ne donne que `http` (`request`, `anonymous`,
    `download`, `upload`, `docBaseUrl` ; les refus **lèvent** une erreur à `status` et `message`, contrat dans
    `engine/README.md`). `js/grist.js` n'est plus que l'`http` de syncPlus (jeton `auth=`, liste des instances) et la lecture
    des tables. Essai : `tests/unit/rest-port.test.mjs`, `doc-changes.test.mjs`.
  - **l'orchestration des assistants sans fenêtre** : `engine/source/export.js` (`saveChosenExport`, `finishEdit`),
    `engine/source/invite.js` (invitation, code, lien public, retour d'Échange, `checkReply`, `approveReply`, `loadPlan`,
    `sendExisting`), `engine/target/receive.js` (`readInvitation`, `knownReception`, `relinkReception`,
    `checkDestinations`, `createReception`, `undoReception`, `receptionReply`, `myEmail`). Les écrans
    (`source/export-wizard.js`, `source/recipient-wizard.js`, `target/wizard.js`) ne gardent que les fenêtres. Essai :
    `tests/unit/engine-flow.test.mjs` (SOURCE puis CIBLE sur deux Grist en mémoire, lot signé recopié, reprise,
    renouvellement, diagnostic).
  - **le contrôle horaire des webhooks** (`engine/source/hook-check.js` : `checkHooks`, `hookCheck`, `personLabel`).
  - **le diagnostic** (`engine/diagnostic.js`, `diagnostic({ version, served, readOnly, agent })` ; `logic/diagnostic.js` reçoit
    `t` et reste pur ; 86 clés `diag.*` en fr et en ; espaces insécables retirées du texte rendu ; `js/diagnostic.js` ne dit
    que version, origine du widget, lecture seule et navigateur). Le texte français est celui d'avant (mots `echange` et
    `reponse` sans accent gardés). Seul changement visible : en anglais, le diagnostic est maintenant en anglais.
  - **le jugement d'un lien collé, tout dans le moteur** (consigne 005, décision du porteur du 9 novembre : « le copier-coller
    des liens, il faut garder le cœur du moteur de Sync+ ») : les écrans n'ont plus aucun contrôle de lien. La comparaison du
    code de contrôle en sécurité renforcée (`codeNotCompared`) était une règle d'écran : elle est dans `approveReply(…, { compared })`
    et, pour un Échange renforcé, dans `checkDestinations` et `createReception` (`mustCompare`) ; la durée de vie d'une
    invitation (`invitationState`). Essai : `tests/unit/engine-links.test.mjs` (autre document, clé coupée, Grist muet, code
    non comparé, clé publique remplacée, invitation périmée ou d'une autre instance).
  - `startEngine({ version })` (version de l'application écrite dans les codes). Le comportement de syncPlus seul n'a pas changé
    (unit et e2e complets verts avant le commit).
- **Moteur 2.6.0 (10 novembre, consigne 006 de GFS, sans changement visible)** : l'outil d'audit lit `js/engine/` quand il juge GFS ;
  cinq fonctions passaient ses seuils (80 lignes, complexité 15) : `createRestPort` (226 lignes), `lotFormula` (87), `journalFacts`
  (22), `diagnosticText` (18), et `docUrl` (16, venue avec la 2.5.0, que GFS n'avait pas mesurée). Découpées sans rien changer à ce
  qu'elles rendent : `createRestPort` n'assemble plus que des groupes (`sqlPort`, `changesPort`, `webhookListPort`, `directPort`,
  `webhookEditPort`, `sharePort`, `attachmentPort`, chacun avec son état de session dans sa fermeture), mêmes vingt noms dans le même
  ordre ; `lotFormula` met bout à bout sept fonctions d'étapes (`lotHeadLines`… `lotTallyLines`). **Le texte des formules de `Synchro` est
  gardé octet pour octet** par `tests/unit/formulas-golden.test.mjs` (référence `tests/unit/golden/formulas.json`, trois montages :
  sans préfixe, `Gfs_`, aucune table ; `UPDATE_GOLDEN=1` ne se lance que pour un changement voulu, avec la version du moteur relevée).
  Avant/après comparés sur des cas en masse hors dépôt (diagnostic : 1 056 cas fr et en ; `docUrl` : 22 869 combinaisons ; `createRestPort` :
  196 appels sur sept serveurs simulés, requêtes comprises). Mesure : `tests/tools/mesure-moteur.mjs` (fonctions de l'outil d'audit,
  `GWAUDIT_DIR=<dépôt de l'outil>`, ce n'est pas gwaudit) : 51 fichiers, 1 680 fonctions, plus grande 49 lignes, complexité 15 au plus.
  Mineure, par la règle de `version.js` (rien d'ajouté ni de retiré au port, aux tables, aux codes). Règle ajoutée au `README` du moteur
  (5 et 6) : une fonction qui grossit se découpe, le texte des formules ne change pas sans décision.
- **Reste côté écran, dit à GFS** : les fenêtres, boutons et l'ordre des écrans des assistants (`js/source/*-wizard.js`,
  `js/target/wizard.js`), les cartes. Restent en français fixe : les mémos des règles d'accès (consigne 003, point 1).
- **Anciens chemins** : ceux que citent ce fichier et les entrées anciennes de `docs/historique-versions.md` (`js/logic/…`, `js/pages.js`, `js/acl.js`, `js/exchange.js`,
  `js/source/{synchro,files,pausing,resend}.js`, `js/target/{journals,files,loop}.js`) sont maintenant sous `js/engine/`.
- Essais : `tests/unit/engine.test.mjs` (garde-fous, préfixe), `engine-port.test.mjs` (SOURCE et CIBLE sur un Grist en mémoire,
  `engine-fake.mjs`, préfixe `Gfs_`) ; les autres essais n'ont changé que leurs chemins d'import (`js/logic` devient
  `js/engine/logic`), l'e2e que les chemins des fichiers servis.

## Schémas du fonctionnement (17 novembre 2026, textes et images seulement, aucun code)

Antoine, 17 novembre : « plusieurs schémas : un qui explique le fonctionnement du widget pour la sync one way, avec la data source, le webhook, un formulaire côté source et une table journal, et un pour les deux sens ».
Trois schémas SVG (rendus PNG à l'échelle 2, générés à la main, couleurs du widget) : `docs/images/schema-un-sens`, `schema-echange`, `schema-plusieurs`, cités dans `docs/06-architecture.md` (« Schémas »), les deux README (un sens) et le tutoriel du forum
(`/mnt/project-files/forum/`, avec `message-forum-nouveautes.md`, la liste à puces des nouveautés de la Bêta). **Relus contre le code de `main`** : le formulaire publié est **dans le document qui reçoit**, sur son journal (`ensureForm`, `createReception`) ;
la SOURCE n'a que `Synchro` et le webhook (`approveReply`). Dans un Échange, chaque document a les deux : son `Synchro` et son webhook, son formulaire et son journal (le journal de retour de A vient de `startReturn`, le webhook de B de `wireExchange`).
Si un schéma est à refaire, éditer le `.svg` (texte et rectangles) puis le rendre avec Chromium à `deviceScaleFactor` 2.

## Héberger sa propre copie (17 novembre 2026, textes, images et un essai, aucun changement du widget)

Antoine, 17 novembre, après le retour d'un utilisateur (« pour ajouter un site (config.js et RCP) il faut recopier votre widget ») : « le guide dispo sur le dépôt et illustré ». Le choix de sécurité est **gardé** : pas de configuration dynamique
(ni paramètre d'adresse, ni saisie, ni variable), la liste des instances reste écrite dans le code relu, en deux endroits d'accord (`GRIST_ORIGINS` de `js/config.js` : `gristFetch` ; politique de `index.html` : `script-src` avec `<origine>/grist-plugin-api.js`, `connect-src`
avec l'origine). Une copie change **trois valeurs** : `GRIST_ORIGINS`, la CSP, `WIDGET_URL` (adresse que donnent les consignes, avec barre finale), dans un seul commit pour qu'un `git rebase` les repose.
- **Guides** : `docs/08-auto-hebergement.md` (fr) et `docs/08-self-hosting.en.md` (en) : parcours, trois modifications, vérification (la copie ouverte seule dit « Ce widget s'ouvre dans Grist » et donne `WIDGET_URL`), hébergement (fichiers à publier : `index.html`, `css/`, `js/`, `i18n/`, `img/`,
  `docs/images/` pour l'onglet Tutoriel ; https, types `.js` et `.json`, cadre autorisé, pas d'authentification), ajout dans Grist (URL personnalisée, galerie `GRIST_WIDGET_LIST_URL`), `ALLOWED_WEBHOOK_DOMAINS`, pourquoi c'est ainsi, mises à jour (`amont`, rebase), tableau de dépannage. Liés des deux README, de
  `docs/04`, de `SECURITY.md` et de `docs/06`. Le **mode Custom Widget Builder** (un seul HTML et un seul JS) n'y est pas : Antoine, 17 novembre : « on ne le met pas dans la bêta, ça sera une montée de petite version après » ; ne pas toucher à la CSP ni aux origines de la Bêta pour lui.
- **Vérifié dans le code de Grist 1.7.22** (image extraite) : `GRIST_WIDGET_LIST_URL` remplace la liste par défaut de Grist Labs (`setDefaultEnv`), est un tableau JSON lu côté serveur, URL relatives permises (`fixUrls`) ; une entrée `accessLevel: "full"` fait demander l'accord à la personne ;
  `ALLOWED_WEBHOOK_DOMAINS` : `matchesBaseDomain` (le domaine et ses sous-domaines), `*` autorise tout, http pour `localhost` seulement. Les widgets embarqués par plugin n'ont pas été essayés avec syncPlus : non documentés.
- **Essai** : `tests/unit/instances.test.mjs` (5 essais : origines propres, `script-src` et `connect-src` exactement la liste du code, rien d'autre vers l'extérieur, `WIDGET_URL` en https avec barre finale ; contre-épreuve faite en ajoutant une instance d'un seul côté). Les liens du guide sont dans la liste de `i18n.test.mjs`.
- **Figures** : cinq en SVG et PNG (`auto-heberger-principe`, `-verrous`, `-trois-modifications` (relue dans les vraies lignes de `js/config.js` et `index.html`), `-mises-a-jour`) et deux captures réelles (`-instance-absente`, `-hors-de-grist`), toutes par `node tests/tools/figures-auto-hebergement.mjs` (Playwright). **Le forum** a une ligne de plus
  (lien vers le guide du dépôt public, qui n'existera qu'à la publication de la Bêta) et son zip est refait.

## Grist 1.7.23 sur DINUM (8 décembre 2026, aucun changement du widget)

Antoine, 8 décembre : DINUM passe en « Version 1.7.23 - Novembre 2026 » ; notes : (1) les lignes d'un déclencheur de webhook ne sont plus envoyées qu'aux propriétaires, (2) un import dans une table existante exige la lecture de toute la table cible. **Verdict : syncPlus n'est pas touché.**
Lu dans le code compilé des images Docker 1.7.22 et 1.7.23 (`docker cp <conteneur>:/grist/_build`, comparer `app/server/lib/{Triggers,GranularAccess,ActiveDocImport,DocApi,ActiveDoc}.js` ; les pages de commits GitHub étaient limitées en débit) :
- **`7e38d4b2`, `Triggers.ts`** : seul le message `docChatter` (le « moniteur » en direct de la page des webhooks) passe par `isOwner`. L'envoi HTTP du webhook ne change pas, le widget ne lit pas `docChatter`, et le webhook lit toujours les lignes sans les règles d'accès (comme dit plus haut).
- **`228c6d92`, `ActiveDocImport._getTableComparison`** : la comparaison de la fenêtre d'import de Grist (« mettre à jour les lignes existantes ») exige `canReadEverythingInTables` sur les deux tables (403 « Blocked by read access rules »). Le widget n'importe jamais : il écrit par `BulkAddOrUpdateRecord`, `BulkAddRecord`, `BulkUpdateRecord`, `BulkRemoveRecord`. **Déjà vrai en 1.7.22, inchangé** : `BulkAddOrUpdateRecord` par un éditeur exige la lecture de toute la table cible (403 « Blocked by table read access rules » si une colonne lui est cachée).
- **`492b602e`, `GranularAccess.needEarlySchemaPermission`** (troisième correctif de sécurité de la version) : devenu une liste blanche. Toute action autre que `Calculate`, `UpdateCurrentTime`, `AddOrUpdateRecord`, `BulkAddOrUpdateRecord`, `RenameChoices`, et toute écriture de données dans une table de métadonnées autre que `_grist_ACL*`, `_grist_Attachments`, `_grist_Cells`, `_grist_Triggers`, exige le droit de structure avant d'aller au moteur (« Blocked by full structure access rules »). Pour un éditeur SANS droit de structure, trois écritures que la 1.7.22 acceptait sont refusées : `_grist_Views_section` (options), `_grist_Views` (nom), `_grist_DocInfo` (réglages) ; les autres l'étaient déjà (seul le message change, et un `KeyError` 500 devient un 403). Le widget n'y écrit que dans des opérations de structure qui demandaient déjà ce droit ; la recopie des données ne change pas.
- **Effet de bord, bon** : le gel du moteur par la clé d'un formulaire (« Défaut de Grist 1.7.22 », V0.30.4, et `SECURITY.md`) est corrigé : `probe-form-key-meta.mjs` rend 403 aux six essais, plus de gel.
- **Essais, dans un vrai Grist 1.7.23** : parcours e2e complet vert (99 étapes, étape Protection comprise, environ 28 minutes sur 4 cœurs) ; `betises.mjs` `editeurSource,editeurCible,lecteurSource,lecteurCible` (le webhook arrive avec des éditeurs et lecteurs connectés, aucune erreur en console) ; `probe-surfaces.mjs` (223 routes refusées sur 415, comme avant) ; sondes jetables comparées 1.7.22 contre 1.7.23 (`apply` par un éditeur avec et sans droit de structure, éditeur sans lecture d'une colonne) : identiques aux trois tables ci-dessus près ; un éditeur sans droit de structure qui ouvre le widget de la CIBLE reçoit modification, ajout et suppression en 3 à 9 s, sur les deux versions. Non vérifié : DINUM lui-même (pare-feu et réglages de l'instance).
- La branche V1 de la copie de structure (`claude/project-thread-wwc7x7`) utilise les mêmes actions : même verdict.

## Règles de code et d'essais (posées par l'audit externe, 22 décembre 2026 ; détail : V0.33.1 et V0.33.0 dans `docs/historique-versions.md`)

- **Contrôle statique** : `npm run check` (`tsc -p jsconfig.json`, TypeScript en dépendance de développement, `allowJs`, `checkJs`, `noEmit`, `noUnusedLocals`) lit le JavaScript tel qu'il est servi ; étape `types` de la CI. Rien n'est compilé :
  **le widget reste sans dépendance ni étape de construction**. Un fichier découpé ou une fonction déplacée se vérifie par `npm run check` (imports devenus inutiles, noms oubliés).
- **Pas de formateur automatique, par choix** (il allongerait des fonctions au-delà du seuil de 80 lignes de l'outil d'audit). À la place : **aucune ligne de `js/` ne dépasse 200 caractères** (`tests/unit/lines.test.mjs`), une fonction reste sous
  80 lignes et une complexité de 15 (`tests/tools/mesure-moteur.mjs` pour le moteur).
- **Journal des versions du moteur** : `js/engine/VERSIONS.md` (la plus récente d'abord ; `tests/unit/engine.test.mjs` vérifie que sa première entrée est `ENGINE_VERSION`). Une montée de version du moteur s'y écrit, plus dans `version.js`. Elle n'a
  lieu que si `js/engine/` change.
- **Commentaires** : un commentaire dit ce que fait le code et pourquoi, au présent ; l'histoire (dates, versions, demandes d'Antoine) est ici et dans `docs/historique-versions.md`.
- **Un aléa d'e2e qui dépend de la charge est d'abord une course du widget à chercher** (deux fois vérifié le 22 décembre : `markOwnWrites`, puis l'accueil qui recouvrait un onglet cliqué pendant le démarrage) : l'écran au moment de l'échec
  (`tests/e2e/echec.png`) et l'historique des actions du document le disent. **Après une action du widget, un essai attend chaque effet qu'il lit** ; l'attente du premier ne vaut pas pour les suivants. Un essai qui réécrit le code servi vérifie que sa
  réécriture s'applique.
- **Avant un parcours complet** (118 étapes, environ 40 minutes, depuis un arbre de travail propre) : `node tests/tools/textes-des-essais.mjs <référence git>` dit les textes que les essais attendent et qui n'existent plus, et ceux qui sont
  maintenant repliés derrière « En savoir plus ».
- **Décisions closes** : M1 (code de contrôle de 6 caractères) reste tel quel. Hors code, pour Antoine : une relecture humaine indépendante du cœur de confiance (`trust.js`, `journal.js`, règles d'accès) avant une V1 diffusée largement.
- **Limite connue, laissée** : une page fermée entre le retrait du webhook d'un participant et la marque `HUB` laisse l'Échange marqué « à plusieurs » (lu dans le code, pas essayé).

## Règles d'interface (audit de l'interface du 23 décembre 2026, V0.34.0 ; tout est dans `js/ui.js` et `css/style.css`)

À suivre pour tout écran nouveau ou retouché ; le détail des onze changements est dans l'« État » de la V0.34.0.
- **Un seul bleu plein par écran** (par carte quand plusieurs cartes ont chacune leur action) : il va à l'action que l'état affiché demande. « Fermer » est neutre (`closeButtons`) ; le bouton de création d'une barre d'outils est neutre dès qu'une carte
  existe ; dans une carte de réception, le bouton « Ajouter le widget… » n'est bleu que si l'état de la carte est « Widget à ajouter » (`widgetNotice(group, primary)`).
  **Garde-fou** : `oneBlue(card)` (cartes d'export et de réception) ne laisse bleu que le premier bouton dans l'ordre de lecture ; une suggestion (« Renforcer la sécurité ») reste neutre.
- **Un bouton grisé dit pourquoi** : `off(why)` (attributs `aria-disabled`, `title`, `data-why` ; jamais `disabled` seul sur un bouton d'action), `setOff(node, why)`, `lockBox(label, box, why)` pour une case ; `smallButton(…, { disabled, title })` et
  l'option `why` d'un bouton de pied de fenêtre. Un clic sur un élément grisé montre sa raison (`.why-bubble`). Un seul rendu : pointillé, texte gris, sans transparence. Playwright compte `aria-disabled="true"` comme désactivé.
- **Un seul écran vide** : `emptyState({ icon, title, text, action })`. **Tailles** : boutons 30 px, 26 px dans une barre d'outils, 24 px pour un petit bouton ; aucune zone de clic sous 24 px. Toute icône demandée est dessinée
  (`tests/unit/icons.test.mjs`).
- **Une demande d'accord tient en trois phrases** (ce qui se passe, ce qui reste, si cela s'annule) ; le reste va sous « Détails » : `confirmDialog({ body, details })`. Pas d'identifiant de document dans un titre ni dans une ligne d'historique
  (`hookShown`).
- **Un texte de plus de deux phrases se replie** : signe « ¶ » dans `i18n/*.json`, rendu par `brief(key, vars, id)` (l'essentiel, puis « En savoir plus ») ; une explication d'option va derrière « ? » (`helpButton`, `withHelp`), dans une fenêtre
  seulement. Un avis de carte tient sur une rangée avec son bouton (`notice({ row, more, foldId })`).
- **Assistants** (`openWizard`) : liste des étapes fixe sous le titre, pastille du document, chaque étape s'ouvre en haut. Un réglage que peu de gens touchent va sous « Réglage avancé » (`advancedFold`), replié tant que rien n'y est coché.
- **Réglages** : « Pour moi, sur ce navigateur » (ce que `localStorage` garde) ou « Pour ce document » (ce qui s'écrit dans le document) ; un réglage nouveau va dans l'un des deux groupes.
- **Essais** : un texte replié ne se lit qu'après un clic sur son `summary` ; `openColumns()` et `openAdvanced()` (`tests/e2e/shared.mjs`) déplient l'étape Contenu ; deux fenêtres empilées se visent par leur nom. **`getByRole` ne voit pas une case
  rangée dans une partie repliée** (elle est hors de l'arbre d'accessibilité : `isChecked()` attend 30 s puis échoue) : déplier, puis lire. Un bloc qui contient un texte replié a deux `summary` : viser le sien (`:scope > summary`). La raison d'un choix
  grisé est à deux endroits (son libellé, et le « ? » quand il y en a un) : viser `label[data-why]` ou `getByRole('note')`. Une expression régulière écrit `\s:\s` (le widget rend l'espace insécable du français).
- **Mesure** : le parcours des 81 écrans et sa grille sont dans `/mnt/project-files/notes/audit-interface-2026-12-23/` (`scripts/walk.mjs`, `aggregate.mjs`) ; un texte « long » y compte plus de 200 caractères **visibles**.

## État : V0.34.0 (23 décembre 2026, audit de l'interface : les onze changements, en quatre lots)

V0.34.0. Consigne commune de GFS « toutes les apps : audit de l'interface » (23 décembre, transmise par Antoine : « Dans un fil dédié »). D'abord une étude, sans code (rapport https://claude.ai/artifact/UGRfFPtDHKaPntEMQTGaGZ, maquette avant / après
https://claude.ai/artifact/DSpLCf9meTcZVnaf6Es58x, relevés dans `/mnt/project-files/notes/audit-interface-2026-12-23/`), puis Antoine, 23 décembre : **« c'est parfait ! Tu peux lancer les 11 chantiers »**. **Écrans, styles et textes seulement : aucun
fichier de `js/engine/` ne change, le moteur reste 5.11.1** (dit dans `GFS-ETAT.md`). Mesuré avant et après sur les mêmes 81 écrans (vrai Grist 1.7.23, Chromium, panneau de 700 × 400) : deux bleus pleins sur 9 écrans, puis 0 ; éléments grisés sous 4,5 de contraste : 4 sur 8, puis 0 sur 7, et la raison dite : 1 sur 8, puis 7 sur 7 ; 7 hauteurs de bouton (de 16 à 34 px), puis 3 ; zones de clic sous 24 px :
20 boutons ou liens et 110 cases, puis aucune ; textes de plus de 200 caractères visibles hors tutoriel et consignes par rôle : 30, puis 11 ; page de la carte de réception : 589 px, puis 400 (elle tient dans le panneau) ; carte d'export à deux
destinataires : 566, puis 432 ; étape « Contenu » d'un nouvel export (une table) : 935 px, puis 333 ; fenêtres « Nouvelle table » 389 puis 141, « Créer la table d'état » 395 puis 161, réglages 426 puis 279 (elle tient sans défiler) ;
pages qui défilent : 20 sur 31, puis 17 ; états de fenêtre qui défilent : 31 sur 50, puis 27 sur 52 (un assistant garde plus de contenu que 400 px n'en montrent ; ce qui change est que chaque étape s'ouvre en haut). **Mesure corrigée par rapport à
l'audit** : un texte « long » ne compte que ce qui se voit (l'audit comptait aussi le contenu d'un `<details>` fermé) ; la 0.33.1 a été remesurée avec la même règle (scripts et relevés : `scripts-0.34.0/` et `releves/` du dossier de l'audit).
**Page « avant / après » réelle pour Antoine** (dix planches de vraies captures, tableau complet des textes) : https://claude.ai/artifact/DHuFwuLtzWpwr1qMeftFTE
- **À faire valider par Antoine (promis sur la carte de décision : « Les textes raccourcis et la création d'un export en deux étapes te sont montrés avant d'être gardés »)** : les textes du lot 3 et le changement 10. Ils sont sur `main` (qui ne se
  publie pas) ; s'il en refuse un, il se défait à part (chaque changement est isolé ci-dessous). **Choix faits sans lui, à lui dire** : la ligne « Table d'état » quitte le pied de l'onglet Recevoir pour les Réglages (changement 11, montré dans la
  maquette) ; « Modifier » un export passe aussi à deux étapes, et les règles d'un Échange administré se règlent à l'étape Contenu ; une table tient en une ligne même quand une de ses colonnes ne part pas (la ligne la nomme : « ne part pas : … »).
- **Lot 1, la place au contenu.** (1) Carte de réception : l'avis « Le widget n'est sur la page d'aucune table reçue » tient sur une rangée avec son bouton, ses explications sont sous « En savoir plus » (`notice({ row, more, foldId })`, état déplié
  gardé d'un dessin à l'autre : `unfolded`), « Mise à jour automatique… » est l'infobulle de la ligne d'état (`freshLine`). (2) Carte d'export : chaque destinataire sur deux rangées, boutons à droite (`.person-row`, `.person-lines`,
  `.person-actions`), « Dernier envoi déposé : date » avec la phrase entière en infobulle (`send.lastOk.detail`). (3) Assistants : la liste des étapes est fixe sous le titre, hors de la partie qui défile (`.steps-bar`), une pastille dit le document
  (`wizard.role.source|target`, l'ancienne phrase en infobulle), chaque étape s'ouvre en haut (`focus({ preventScroll: true })`, puis `scrollTop = 0`).
- **Lot 2, un seul jeu de composants** (`js/ui.js`, `css/style.css`). (4) **Un seul bleu plein par écran** : « Fermer » est toujours neutre (`closeButtons`), le bouton de création de la barre d'outils est neutre dès qu'une carte existe.
  (5) **Un seul grisé, qui dit pourquoi** : `off(why)` rend `aria-disabled="true"`, `title` et `data-why` (pas `disabled` : le bouton reste atteignable au clavier et lu) ; `setOff(node, why)` le pose ou le retire ; `lockBox(label, box, why)` pour une
  case ou un choix (la case est `disabled`, la raison sur son libellé, plus un texte pour lecteur d'écran). Un clic sur un élément grisé n'agit pas et montre sa raison dans une bulle (`.why-bubble`, écoute en capture sur le document, 6 s). Rendu :
  pointillé, texte gris, sans transparence. **Règle : un bouton grisé a une raison** (`why.owner`, `why.readOnly`, `why.noReception`, `common.tickFirst`, ou une raison propre) ; `smallButton(…, { disabled, title })` et l'option `why` d'un bouton de
  pied de fenêtre (`setButtons`) le font. Les trois onglets sont grisés dans `index.html` tant que le widget n'écoute pas (« Le widget se charge »), puis `start()` les libère ; hors de Grist ou démarrage raté, ils disent pourquoi
  (`start.tabs.outside`, `start.tabs.stopped`). **Playwright (1.56 en CI, 1.63 ici) compte `aria-disabled="true"` comme désactivé** (`isDisabled()`, et `click()` attend). (6) **Un seul écran vide** : `emptyState({ icon, title, text, action })` (icône,
  titre, phrase, bouton) ; tant qu'il n'y a ni carte ni réception perdue, la barre d'outils disparaît et le bouton de création, bleu, vient au centre ; même forme pour la page ouverte hors de Grist (adresse à copier). (7) **Tailles** : boutons de
  30 px, 26 px dans une barre d'outils, 24 px pour un petit bouton ; aucune zone de clic sous 24 px (liens, choix de liste, cases, lignes de fiche). Icône manquante réparée, et `tests/unit/icons.test.mjs` vérifie que toute icône demandée par un écran
  est dessinée dans la feuille de style.
- **Lot 3, des mots plus courts.** (8) **Une demande d'accord tient en trois phrases** (ce qui se passe, ce qui reste, si cela s'annule) ; le reste est sous « Détails » : `confirmDialog({ body, details })`, `detailsFold(details)`. Treize fenêtres
  réécrites (table d'état, nouvelle table, historique effacé des deux côtés, arrêter la réception, couper le lien, fusionner les doublons, débloquer la file des deux écrans, formules, clés en double, ajouter le widget, reprendre un destinataire).
  (9) **Textes repliés** : un texte long porte le signe « ¶ » dans `i18n/*.json` et se rend par `brief(key, vars, id)` (l'essentiel, puis « En savoir plus ») : aide de l'historique des envois (trois lignes d'historique visibles au lieu d'une), aide
  de l'Échange, avis du lien public, colonnes d'une table existante, lien du formulaire, « page à garder ouverte » des deux côtés, reprise renforcée. **Noms courts** : plus d'identifiant de document dans un titre ni dans une ligne d'historique
  (`hookShown`, `eventWho`), « Révoquer ce destinataire ? » (ou « ce participant »), le nom dans le corps. **Laissés entiers, par choix** : le tutoriel intégré (c'est une documentation), les consignes par rôle (elles partent telles quelles dans les
  courriels), le message d'erreur « Grist n'a pas répondu » (une panne se lit en entier).
- **Lot 4, le parcours.** (10) **Créer (ou modifier) un export en deux étapes** (`js/source/export-wizard.js` : Tables, Contenu ; `showContent`) : l'étape Contenu s'ouvre repliée, **une ligne par table** qui dit ce qui part et nomme ce qui ne part pas
  (`tableSummary` : colonnes, lignes, « ne part pas : … » pour les colonnes décochées et celles que Grist ne laisse pas recopier, « liens gardés vers : … » ou le nombre de Références envoyées en texte) ; « Choisir les colonnes » déplie la liste,
  l'avis des pièces jointes, celui des colonnes binaires et les colonnes Référence de la table ; « Filtrer les lignes » comme avant ; « Réglage avancé » (`advancedFold`) range « Envoyé avec les données » et « Pour la suite », replié tant que rien
  n'y est coché, son titre dit combien de réglages le sont, ouvert d'emblée quand l'export modifié en a ; le **nom de l'export est en bas du même écran**, déjà rempli (`nameField` : il suit les tables tant que la personne n'y a pas écrit) ; le bouton
  est « Créer l'export » (ou « Enregistrer »). Les règles d'un Échange administré (`rulesBlock`) sont à cette étape. (11) **Réglages en deux groupes** (`openSettings`, `js/main.js`) : « Pour moi, sur ce navigateur » (langue, thème), « Pour ce
  document » (table d'état : `statusRow` de `js/target/status.js`, bouton grisé avec sa raison sans réception ou en lecture seule ; diagnostic, son explication avec « Voir ce qui sera copié ») ; crédits repliés (« Crédits et version (Sync+ x.y.z) »).
- **Essais : ce qui a changé de forme** (`tests/e2e/shared.mjs`) : `openColumns()` déplie le choix des colonnes de chaque table, `openAdvanced()` le réglage avancé ; un essai qui coche une colonne, une Référence ou un élément déplie d'abord. Un texte
  passé sous « Détails » ou « En savoir plus » ne se lit qu'après un clic sur son `summary`. Deux fenêtres empilées (Réglages et sa demande d'accord) : viser chacune par son nom (`getByRole('dialog', { name })`). Captures du tutoriel refaites, une de
  plus (`03a-source-contenu`, l'étape repliée) ; `auto-heberger-hors-de-grist` et `-instance-absente` refaites (`tests/tools/figures-auto-hebergement.mjs`). **Six gestes des essais étaient faux après les quatre lots, aucun défaut du widget** : `openColumns()`
  comptait les boutons repliés avant que l'étape soit dessinée ; quatre clics sur `summary` dans l'historique des envois en trouvaient deux (l'aide y est repliée) ; une raison de choix grisé lue à deux endroits ; deux cases lues avant de déplier ; une
  expression régulière sans `\s:\s`. **Pour les trouver d'un coup** : chaque série seule, l'une après l'autre, sans s'arrêter au premier échec (`ONLY_<SÉRIE>=1`, 26 séries, environ 27 minutes), puis le parcours d'une traite.
- **Outil ajouté** : `tests/tools/textes-des-essais.mjs <référence git>` (voir « Règles de code et d'essais ») : il a trouvé quatre attentes périmées avant le parcours.
- **Non mesuré** : Firefox, le Grist d'Antoine et DINUM, un lecteur d'écran, un panneau de moins de 420 px. **À reporter** dans le mode « un seul fichier » (branche `claude/project-thread-xoobyx`) avant sa fusion.
- Testé : 742 essais unitaires et `npm run check` verts ; 26 séries e2e seules, une par une, puis le **parcours complet d'une traite, 118 étapes, vert** (vrai Grist 1.7.23, environ 47 minutes, avec les captures du tutoriel). **Relire les captures
  a trouvé ce que ni les essais ni la mesure n'avaient vu** : deux boutons bleus sur une carte de réception d'avant les clés de signature (« Ajouter le widget… » et « Renforcer la sécurité ») ; corrigé après le parcours (`oneBlue`), avec un contrôle
  dans `renfSteps` ; séries RENF, STRUCTURE, WIDGETPAGE, NEWCOLS et MULTI repassées sur ce correctif, vertes (le parcours complet n'a pas été relancé : seule une classe CSS de bouton change). Mesure finale sur cette version : 83 écrans, aucun échec.

## Consignes GFS 010, 011 et 013 (23 décembre 2026, détail pour GFS dans `GFS-ETAT.md`)

La 012 est remplacée par la 013 : ne pas la lire.
- **013, moteur 5.11.2** (correctif, rien de visible) : les neuf fonctions de complexité 16 à 24 sont coupées (`planUnpack`, `parseLot`, `due`, `glance`, `copyTable`, `tallyReport`, `consolidate`, `passAll`, `saveChosenExport`), mêmes résultats
  (comparés en masse à `c6f24ca`, `formulas-golden` intact). **Plus aucun `.catch()` vide dans le moteur** : `.catch(harmless('pourquoi'))` (`js/engine/harmless.js`, règle 7 du `README` du moteur), ou une trace `console.warn` quand l'erreur compte.
  Restent deux `.catch(() => {})` dans des écrans (`js/tab-link-ui.js`, `js/target/tab.js`). Mesure : `GWAUDIT_DIR=<dépôt de l'outil> node tests/tools/mesure-moteur.mjs` (89 fichiers, complexité 15 au plus).
- **010, composants du kit 0.52.0** : Antoine, 23 décembre : « pour l'instant le A. Mais on garde en tete que l'on basculera peut etre intégrer mieux dans GFS et son kitplus tard ». **On garde nos composants** (aucun `kit/`, aucune dépendance, aucun lien
  avec GFS dans le code), recalés sur les valeurs du kit dans `css/style.css` ; `tests/unit/composants.test.mjs` les garde (tailles, graisse, grisé sans transparence, contraste, écran vide, onglet, titre de section). Reste différent, dit dans `GFS-ETAT.md` :
  `.btn-danger` plein, curseur « interdit » d'un grisé le temps d'une action, barre d'onglets de 40 px, bouton de 30 px par défaut. **Piège** : le survol de `.btn` donne le fond creusé ; un bouton plein ou sans cadre (`.btn-danger`, `.btn-link`)
  doit redire son fond au survol (texte blanc sur fond clair sinon).
- **011** : revue des dépendances (rien dans le widget que `grist-plugin-api.js` ; TypeScript 7.1.2 ; **Playwright 1.66.1**, montée sur la demande d'Antoine, la CI de l'intégration repasse sur `ubuntu-latest`). Section « Dépendances : pourquoi celle-là » de `GFS-ETAT.md`.

## Versions précédentes

**Règle** : ce fichier ne garde que l'« État » de la dernière version. À chaque nouvelle version, l'« État » en cours part en tête de
`docs/historique-versions.md` (son titre devient `## Vx.y.z (date, sujet)`), gagne une ligne en tête de la liste ci-dessous, et le nouvel
« État » prend sa place. Ce qui vaut au-delà d'une version (fait vérifié dans Grist, piège, décision d'Antoine) se recopie dans les
sections du haut.

L'« État » complet de chaque version est dans `docs/historique-versions.md`, tel qu'il était ici. **Avant de toucher à un
sujet, y chercher** (`grep -n "<mot>" docs/historique-versions.md`) : chaque entrée garde les faits vérifiés dans Grist, les pièges des
essais et les décisions d'Antoine sur ce sujet.

- **V0.33.1** (22 décembre 2026) : audit externe, lot 7 : entretien, et un défaut du démarrage trouvé par le parcours
- **V0.33.0** (22 décembre 2026) : audit externe, lot 6 : colonne renommée suivie, rattachement par plusieurs colonnes, durée de conservation du journal
- **V0.32.0** (22 décembre 2026) : audit externe, lot 4 : savoir si les tables sont à jour, dans la carte et hors du widget
- **V0.31.9** (22 décembre 2026) : audit externe, lot 3 : une note écrite par deux postes ne perd plus un choix
- **V0.31.8** (22 décembre 2026) : audit externe, lots 2 et 5 : plusieurs postes sur la même CIBLE, écrans
- **V0.31.7** (22 décembre 2026) : audit externe, lot 1 : horloge du poste, écran de secours, verrous par document
- **V0.31.6** (22 décembre 2026) : Échange à plusieurs : plus de saisie perdue, plusieurs partages sur la même table
- **V0.31.5** (14 décembre 2026) : le rattachement ne double plus ce qui se lit pareil, et dit les doublons qui restent
- **V0.31.4** (11 décembre 2026) : la colonne de rattachement ne mène plus à une erreur sans issue
- **V0.31.3** (11 décembre 2026) : l'onglet Envoyer n'est plus une impasse quand `/webhooks` est injoignable
- **V0.31.2** (26 novembre 2026) : une modification perdue est dite par la CIBLE
- **V0.31.1** (25 novembre 2026) : audit de fiabilité : plus de panne qui ne dit rien
- **V0.31.0** (25 novembre 2026) : tables de résumé de Grist dans un export
- **V0.30.8** (19 novembre 2026) : message clair quand le journal de la CIBLE est renommé
- **V0.30.7** (18 novembre 2026) : ordre des lignes à l'arrivée dans la CIBLE
- **V0.30.6** (18 novembre 2026) : « NetworkError » : jeton refusé, et pare-feu de la DINUM
- **V0.30.5** (18 novembre 2026) : recopie de la CIBLE quand la comparaison est bloquée
- **V0.30.4** (17 novembre 2026) : audit de sécurité ++
- **V0.30.3** (17 novembre 2026) : toutes les cases de l'étape « Contenu » décochées d'emblée
- **V0.30.2** (16 novembre 2026) : refonte du code, gwaudit, essai de montée de version depuis l'Alpha, fenêtre des nouveautés gardée
- **V0.30.1** (16 novembre 2026) : avis du lien public resté ouvert : les règles d'accès restent
- **V0.30.0** (16 novembre 2026) : étape « Contenu » de l'assistant d'export, Références dans la fiche de leur table
- **V0.29.2** (16 novembre 2026) : lien public : pastille relue sans clic, avis « Le document reste public »
- **V0.29.1** (16 novembre 2026) : ordre de l'étape Colonnes, libellé « futures colonnes »
- **V0.29.0** (13 novembre 2026) : textes de toutes les fenêtres, bouton « ? », sortie des fenêtres de réglages, tutoriels refaits
- **V0.28.4** (13 novembre 2026) : historique des envois : ligne « Dernier envoi ordinaire »
- **V0.28.3** (13 novembre 2026) : carte orange « Widget à ajouter »
- **V0.28.2** (13 novembre 2026) : `CODE_FORMAT` 2, moteur 5.0.0
- **V0.28.1** (13 novembre 2026) : coller l'adresse de la page dans « Nom de ce document » ; un widget ne lit pas le nom de son document
- **V0.28.0** (13 novembre 2026) : table ajoutée pour un lien : colonne affichée, toute la table ou choix des colonnes
- **V0.27.0** (12 novembre 2026) : Références et Listes de références : choix par colonne, tables ajoutées, « Refaire les références »
- **V0.26.0** (12 novembre 2026) : ordre et colonnes cachées de la page de la table
- **V0.25.0** (12 novembre 2026) : formules par défaut (formule de déclenchement « sur les nouvelles lignes »)
- **V0.24.0** (12 novembre 2026) : colonnes ajoutées à une table d'un export, renommage et type changé dits par leur nom
- **V0.23.0** (12 novembre 2026) : table existante : contrôle de type, aperçu avant la première écriture
- **V0.22.1** (12 novembre 2026) : « Sync+ » à l'écran
- **V0.22.0** (12 novembre 2026) : boîte des changements de structure côté CIBLE (demander ou appliquer), ordre de livraison des sept étapes
- **V0.21.1** (12 novembre 2026) : colonnes Blob non envoyées, essai de tous les types
- **V0.21.0** (12 novembre 2026) : « Renforcer la sécurité », fenêtre des nouveautés
- **V0.20.0** (12 novembre 2026) : bouton « Ajouter le widget à la page de la table reçue » ; un seul widget ouvert suffit pour le document
- **V0.19.2** (12 novembre 2026) : nom « syncPlus », webhooks limités à l'instance (`webhookForbidden`), captures refaites
- **V0.19.1** (12 novembre 2026) : boutons « Effacer l'historique » (CIBLE et SOURCE)
- **V0.19.0** (12 novembre 2026) : audit offensif (415 routes), quatre trous corrigés, moteur 4.0.0
- **V0.18.0** (12 novembre 2026) : notes du widget dans les options des colonnes (document public), moteur 3.0.0
- **V0.17.0** (12 novembre 2026) : formules de colonne envoyées, posées sur clic d'un propriétaire
- **V0.16.1** (12 novembre 2026) : descriptions des colonnes et des tables, sélecteur d'éléments
- **V0.16.0** (11 novembre 2026) : mise en forme des colonnes, règles conditionnelles reconstruites, langue du document
- **V0.15.3** (11 novembre 2026) : audit avant la Bêta (sécurité, code, UI/UX, gwaudit), outils d'essai mis en commun
- **V0.15.2** (10 novembre 2026) : lien vers le document de l'autre côté, écrit comme Grist l'écrit
- **V0.15.1** (10 novembre 2026) : avertissement « Nouvelle table », page du journal sous la table, « Réception supprimée »
- **V0.15.0** (10 novembre 2026) : canal entre onglets du même navigateur ; dans la même section, V0.14.0 : pièces jointes dans les deux sens
- **V0.13.5** (9 novembre 2026) : nom et lien du document de l'autre côté
- **V0.13.4** (9 novembre 2026) : CIBLE passive (plus de vague de suppressions), SOURCE avertie d'une baisse de lignes
- **V0.13.3** (9 novembre 2026) : composant d'avis unique, assistants, tutoriel ; dans la même section, V0.13.2 (audit UI/UX) et V0.13.1 (table `Synchro` perdue, document CIBLE supprimé)
- **V0.13.0** (6 novembre 2026) : bilan des lignes annoncées et reçues ; dans la même section, tout ce qui précède : V0.12.5 (tests de charge, bêtises, pause d'office), V0.12.4 (reste annoncé), V0.12.3 (estimation, avancement), V0.12.2 (table `Synchro` faite à la main), V0.12.0 et V0.12.1 (diagnostic, listes de choix, archive, lecture seule, historique), V0.11 (filtre de lignes, performance), V0.10 (clé par destinataire), V0.9 (sceau), V0.8 (sécurité), V0.7 (pièces jointes), V0.5 (Échange, suivi des clés), V0.4 (exports, table `Synchro`), pièges généraux de Grist
