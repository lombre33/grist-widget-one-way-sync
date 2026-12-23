# Fonctionnement et code

Le [README](../README.md) présente le widget. Cette page dit comment il marche, ce qu'il écrit
dans les documents, ses limites détaillées, la carte du code et les tests.

## Comment ça marche

```
SOURCE                                                    CIBLE
Contacts ─┐                                               Journal_Annuaire ─┐ le widget, page ouverte
Villes  ──┤ formules ─▶ Synchro ── un webhook par ───────▶ (listes, lots)    │ par un éditeur, contrôle,
          │            (lignes par   destinataire,                          ▼ déplie et recopie
          │             table d'un   filtré sur                  Contacts, Communes (tables
          │             export)      son export)                 normales, éditables)
              POST anonyme par la clé du formulaire de cette réception (…/records?flat=1)
```

- La SOURCE organise ses envois en **exports** : un nom, des tables et, pour chacune, les colonnes
  qui partent (et en option un filtre de lignes). On y ajoute des personnes une à une, on en
  révoque une seule, on modifie l'export pour tous ses destinataires.
- Une **seule table technique**, `Synchro`, quel que soit le nombre d'exports et de tables. Pour
  chaque table d'un export, une ligne suit les clés existantes (256 empreintes, pour les
  suppressions) et une ligne porte, en un bloc JSON, les lignes modifiées depuis 5 secondes avec
  les colonnes cochées. Le reste ne sort jamais du document.
- Le **transport** est celui de Grist, côté serveur, même page fermée : un webhook natif par
  destinataire, sur `Synchro`, avec une **condition** qui ne laisse passer que les lignes de son
  export. Il écrit dans le journal de la CIBLE, par la clé d'un formulaire publié : **une clé par
  réception**, chaque formulaire sur sa propre page.
- La **recopie** est faite par le widget, avec les droits de l'éditeur qui ouvre sa page (même
  replié) : il écarte ce qui ne peut pas venir de la SOURCE, déplie le reste, recopie chaque table
  dans sa destination et nettoie le journal. Toutes les 10 secondes, il demande à Grist quelles
  tables ont changé (`docChanges`, comparaison de deux états du document) et ne passe que si un
  journal, une destination ou le schéma a bougé, et au moins une fois par minute.
- Les **pièces jointes** : une formule ne lit pas le contenu d'un fichier. Le lot porte la liste des
  fichiers de chaque cellule (`fileIdent`, nom, taille) ; une ligne `fichiers` de `Synchro` (que le
  webhook n'envoie pas) liste tous ceux d'une table. Le widget SOURCE, page ouverte par un
  propriétaire, télécharge chaque fichier et le poste en morceaux de 512 Ko (700 Ko en base64) à
  l'adresse du webhook de chaque destinataire qui ne l'a pas (lignes `fichier` du journal) ; ce qui
  est parti est noté dans la note de `Synchro` (`fichiers` : par export, les fichiers que tous les
  destinataires à jour ont, et ce qu'ont les autres). Le widget CIBLE rassemble les morceaux,
  vérifie taille et SHA-1, dépose le fichier (sauf s'il a déjà ce contenu) et écrit dans les
  cellules les fichiers présents ; un fichier arrivé ensuite complète la cellule si elle est
  restée telle que la recopie l'a laissée (`fillActions`, fichiers attendus notés par table).
  Code : `js/engine/logic/files.js`, `js/engine/source/files.js`, `js/engine/target/files.js`.

L'étude de départ, avec les preuves dans le code de Grist, est dans
[`01-etude-faisabilite.md`](01-etude-faisabilite.md).

### Schémas

Trois schémas, aux couleurs du widget (blanc : vos tables ; gris : mécanismes natifs de Grist ; bleu : ce que fait le
widget). Les sources sont les fichiers `.svg` de `docs/images`, les `.png` en sont le rendu pour le forum et les README.
Ils ont été relus contre le code du moteur : **le formulaire publié est toujours dans le document qui reçoit** (sa clé ne
laisse qu'ajouter des lignes à son journal) ; le webhook, lui, est sur la table `Synchro` du document qui envoie.

**Dans un seul sens.** La SOURCE n'a que la table `Synchro` et un webhook par destinataire ; la CIBLE a le formulaire, le
journal `Journal_<export>` et les tables de destination.

![Un seul sens : tables, Synchro et webhook dans la SOURCE ; formulaire, journal et widget dans la CIBLE](images/schema-un-sens.png)

**Dans les deux sens (Échange).** Les deux documents jouent les deux rôles : chacun a sa table `Synchro` et son webhook
(celui de B est posé à l'acceptation, vers l'adresse d'écriture du journal de retour de A, `wireExchange`), chacun
publie un formulaire sur un journal (celui de A est le journal de retour, créé par `startReturn`). La modification la
plus récente (`MajLe`) l'emporte et ce qui vient de l'autre document n'est pas renvoyé.

![Échange : un webhook, un formulaire et un journal de chaque côté](images/schema-echange.png)

**Échange à plusieurs.** Le document qui invite (A) a un journal de retour par participant et un webhook par
participant ; la ligne `echange` de `Synchro` est marquée `plusieurs` (`markHub`), donc le même lot part vers tous et A
relaie à chacun ce que l'autre a envoyé, après avoir appliqué ses règles (accepter, refuser, à valider).

![Échange à plusieurs : A administre et relaie entre B et C](images/schema-plusieurs.png)


## Ce que le widget écrit dans les documents

Ses tables techniques n'ont pas de page : elles ne se voient que dans « Données source ». Pas de
table de réglages.

| Document | Ajouts |
|---|---|
| SOURCE | Dans chaque table d'un export : `id_sync` (UUID à la création) et `MajLe` (date du dernier changement d'une valeur envoyée : formule de déclenchement sur les colonnes des exports). Une colonne `Supprime` déjà présente est prise en compte (ajoutée en Échange). La table `Synchro` : par table d'un export, une ligne `cles`, une ligne `lot`, une ligne de suivi, une ligne `fichiers` si elle envoie des pièces jointes, et pour un export public `complet` et `empreinte` ; par export, une ligne `signature` qui garde la clé de signature de chaque destinataire (sous l'identifiant de son webhook). Un webhook par destinataire, sur `Synchro`, avec la condition de son export ; son mémo garde la fiche du destinataire (e-mail, document, équipe/nom du document). Les exports, les invitations en attente (empreinte du secret, paire de clés ECDH jusqu'à l'approbation), les pauses et les fichiers déjà envoyés (empreintes abrégées) sont notés dans la description de la colonne `Synchro_Export`. Des règles d'accès marquées « Synchro : réservée aux propriétaires », et en mode lien public « Synchro : lecture limitée aux exports publics ». En Échange, la clé de retour de chaque participant dans la description de `id_sync` des tables envoyées. |
| CIBLE | Les tables de destination, avec leurs colonnes de données plus `id_sync`, masquée de leur page, dont la description garde la clé de signature de cette réception. Les pièces jointes reçues, déposées une fois chacune. `Journal_<export>` : les colonnes de `Synchro` (lignes reçues, contrôlées, dépliées puis effacées ; morceaux de fichiers, effacés une fois le fichier déposé), puis par version : table d'origine, clé, date, suppression, bloc des colonnes, et `Sync_Applique`, `Sync_Etat`, `Sync_Avant` (ce que la recopie a remplacé, pour l'historique), `Sync_Par`, `Sync_Recu`, `Sync_Sceau` (sceau posé au dépliage avec la clé de signature : une ligne ajoutée par la clé du formulaire sans passer par le dépliage n'en a pas de bon). Une page `Journal_<export>` par réception, à la racine de la liste des pages, avec son formulaire publié (sauf en mode lien public). Ce que la CIBLE a choisi est noté dans la description de la colonne `Synchro_Ids` du journal, avec les fichiers attendus, ce qui manque et les bilans annoncés par la SOURCE. Une règle d'accès « Synchro : journaux réservés aux éditeurs » (case cochée à l'acceptation). |

Les réceptions d'avant la 0.5 dont le formulaire partage sa page avec un autre sont signalées,
avec un bouton qui les sépare. Les montages d'avant la 0.5 (développement, 14 et 15 octobre) ne
sont plus reconnus : leurs tables techniques s'effacent à la main.

## Limites connues

- Il faut **Grist 1.7.11** ou plus récent : le widget vérifie au branchement que Grist a bien
  enregistré le filtre du webhook, et refuse sinon.
- Les tables de destination ne sont à jour que lorsqu'un éditeur ouvre la page du widget dans la
  CIBLE ; entre-temps les versions attendent dans le journal (mode lien public : rien n'est lu). Un onglet du
  navigateur resté en arrière-plan recopie en secours au bout d'une à deux minutes, tant que le navigateur ne l'endort
  pas ; une page Grist qui n'est pas celle du widget ne recopie rien (Grist détruit le cadre du widget). La table d'état
  (sur demande, onglet Recevoir) dit hors du widget si des envois attendent.
- Le reste d'un gros changement, et un rattrapage, ne partent que lorsqu'un **propriétaire** de la
  SOURCE ouvre la page du widget (Grist ne sait pas programmer un envoi seul). En attendant, la
  CIBLE dit combien de lignes manquent.
- Un envoi en échec bloque la file de **tous** les webhooks du document SOURCE pendant environ
  15 minutes (comportement de Grist). Le bouton **Débloquer la file** la vide, puis renvoie seul.
- Les colonnes d'un export valent pour tous ses destinataires ; un renvoi part vers chacun d'eux
  (sans effet chez ceux qui avaient déjà les mêmes valeurs).
- Une table **renommée ou supprimée dans la SOURCE**, une colonne changée de type : la carte de l'export
  le signale, et **Modifier** remet l'export d'accord. Une colonne envoyée (ou lue par un filtre)
  **renommée** est suivie, mais seulement quand un propriétaire de la SOURCE ouvre la page du widget ;
  d'ici là, rien ne part de sa table (la CIBLE le dit). Sans témoin du renommage (table de résumé,
  export d'avant jamais rouvert), la colonne est tenue pour supprimée et quitte l'export, avec un avis.
- Une seule ligne plus grosse qu'un envoi de Grist (1 Mo) ne peut pas partir : la CIBLE le signale.
- Le **contenu des pièces jointes** ne part que lorsqu'un propriétaire de la SOURCE a la page du
  widget ouverte ; 25 Mo par fichier au plus (la CIBLE nomme les fichiers trop gros), au rythme du
  budget des renvois (20 Mo par dix minutes et par document). Chaque morceau passe par le journal
  de la CIBLE : son historique d'actions (1 000 actions au plus chez Grist) garde un temps environ
  deux fois la taille des fichiers reçus. Une cellule retouchée à la main pendant qu'un fichier est
  attendu n'est pas complétée (la carte la signale, **Corriger** la remet). Un fichier que la CIBLE
  aurait perdu (pièce jointe purgée) ne revient qu'avec **Tout renvoyer**. Pas de pièces jointes
  par lien public. Dans un Échange, les fichiers vont dans les deux sens (0.14) : l'export de retour
  garde les colonnes Pièces jointes ; un fichier reçu du partenaire ne lui est pas renvoyé (champ `o`
  du suivi `fichiers`, rempli par `noteHeldFiles` à partir des seules versions signées et scellées) ;
  une version attend ses fichiers avant d'être recopiée (`waitingVersions`, `plan.waiting`), sinon une
  cellule incomplète repartirait vers les autres participants comme la plus récente. À plusieurs, un
  fichier d'un participant fait deux sauts (participant vers A, puis A vers les autres).
- Tous les documents d'un export doivent avoir la version 0.7 ou plus pour qu'une colonne Pièces
  jointes y soit cochée : une version plus ancienne rejette ses lots.
- Un export en Échange n'a que des participants à l'Échange ; en cas de conflit, la version la plus
  récente de la ligne entière l'emporte. À plusieurs, une modification d'un participant n'atteint
  les autres que lorsque la page du widget du document qui administre est ouverte, et un
  changement à valider attend sa décision.
- En mode lien public, tout lecteur de la SOURCE ne voit plus que les instantanés publics, et les
  noms des tables des exports restent lisibles dans les formules de `Synchro`.
- Les noms `Synchro`, `Synchro_…` et `Journal_…` sont réservés aux tables du widget.
- Le paramètre `?flat=1` n'est pas documenté par Grist ; il est couvert par ses tests depuis 2023.

## Carte du code

Par où commencer : `js/main.js` (démarrage et onglets), puis `js/engine/logic/`, qui porte toutes les
règles et se lit sans navigateur.

Le code est coupé en deux : le **moteur** (`js/engine/`), qui crée, lit, écrit et décide sans rien dessiner, et les
**écrans** (le reste de `js/`), qui appellent le moteur, jamais l'inverse. Le moteur n'utilise ni `document`, ni
`window`, ni `location`, ni `navigator`, ni le global `grist` (`tests/unit/engine.test.mjs` le vérifie). Il ne parle
au monde que par un objet `port`, rempli au démarrage par `startEngine({ port, prefix })` : `js/sync-port.js`
est le port de syncPlus seul. Contrat du port, préfixe et version : `js/engine/README.md`.

| Fichier | Rôle |
|---|---|
| `index.html`, `css/style.css` | Page du widget, politique de sécurité du contenu, charte graphique |
| `js/main.js`, `js/config.js` | Démarrage, onglets, Réglages ; instances Grist autorisées, version |
| `js/grist.js`, `js/sync-port.js` | Accès au document (API des widgets) et l'`http` de syncPlus (jeton `auth=`, liste des instances) ; `gristFetch`, seule porte vers le réseau. Les requêtes REST elles-mêmes sont dans le moteur (`engine/rest-port.js`). `sync-port.js` en fait le `port` du moteur (avec les textes `i18n`, la visibilité de la page, `localStorage`) |
| `js/tab-link.js`, `js/tab-link-ui.js` | Canal entre onglets du même navigateur (`BroadcastChannel`, 0.15) : l'invitation et la réponse passent d'un document à l'autre sans copier-coller. Transport de texte côté écran (pas dans le moteur) : le moteur juge le code reçu comme un code collé ; `tab-link-ui.js` : bloc « envoyer à l'autre onglet » et avis d'invitation reçue |
| `js/form-link.js` | Lien du formulaire : où le trouver, images d'aide (le test du lien est dans le moteur) |
| `js/diagnostic.js` | Diagnostic à copier (Réglages) : donne au moteur (`engine/diagnostic.js`) la version, l'origine du widget, la lecture seule et le navigateur ; `logic/diagnostic.js` écrit le texte |
| `js/engine/index.js`, `port.js`, `rest-port.js`, `errors.js`, `version.js` (et `VERSIONS.md`, ce que chaque version a changé), `diagnostic.js` | Démarrage du moteur (`startEngine`), le `port` (mêmes noms que les anciennes fonctions de `grist.js`), `createRestPort` (les requêtes REST, une seule fois : l'hôte ne donne que `http`), erreurs prévues (`failure`, `errorText`), numéro de version du moteur, diagnostic à copier |
| `js/engine/pages.js`, `exchange.js`, `acl.js`, `note-move.js`, `note-keeper.js`, `form-link.js` | Formulaires de réception (un par page), widget posé sur la page d'une table reçue (`widgetSpots`, `addWidgetToPage`) et ménage des pages ; Échange (export de retour, webhook vers l'autre document, arrêt) ; règles d'accès du widget et attente du rechargement ; déplacement des notes d'avant la 0.18 de la description aux options des colonnes ; écriture d'une note relue puis vérifiée quand deux postes l'écrivent ensemble (`updateNote`) ; test du lien d'un formulaire sur son journal |
| `js/engine/logic/` | Logique pure, testée sans navigateur : `common.js` (constantes, noms, outils), `formulas.js` (formules de `Synchro`), `exports.js` (exports, webhooks), `filters.js` (filtre des lignes, mêmes comparaisons que la formule), `acl.js` (règles d'accès du widget), `trust.js` (document vérifié par Grist, code de contrôle, expiration, clés par destinataire, signatures, sceau des lignes dépliées), `resend.js` (renvois, budget, avancement, temps restant, taille des tranches), `estimate.js` (poids, lots et durée d'un envoi, avant de le lancer), `health.js` (où en est l'envoi d'un export, et pourquoi rien ne part), `codes.js` (codes, adresses), `journal.js` (lecture et dépliage du journal, purge, historique), `consolidation.js` (recopie), `received.js` (exports reçus lus dans le schéma : journaux, destinations, clés de signature), `report.js` (ce qu'un passage de recopie montre : carte d'une table, arrivées suspectes, tables proposées), `options.js` (listes de choix et formats d'une colonne, envoyés et repris), `links.js` (Références conservées entre tables d'un export), `diagnostic.js` (ce que le diagnostic à copier contient, et rien d'autre), `notes.js` (note SOURCE : exports, invitations, pauses, historique des envois), `files.js` (pièces jointes : suivi des envois, morceaux, réception, cellules), `tally.js` (bilan des lignes annoncées et reçues), `rhythm.js` (que faire d'un coup d'œil de Grist sans réponse : le rythme de la recopie de la CIBLE), `lost.js` (réception dont le journal a disparu : marque et lecture), `page-order.js` (où poser la page du journal), `page-widget.js` (le widget sur la page d'une table reçue : adresses, section « Personnalisée »), `schema.js` (le schéma du document pour n'importe quel port), `summary.js` (les tables de résumé : clé et MajLe en colonnes de formule), `note-store.js` (où le widget garde ses notes : les options des colonnes ; les notes d'avant la 0.18 à déplacer), `note-guard.js` (la marque que laisse une écriture de note, pour savoir si un autre poste a écrit par-dessus), `status-table.js` (la table d'état des réceptions que Grist calcule seul : colonnes, formules, lignes) |
| `js/engine/source/` | Ce que la SOURCE fait sans rien dessiner : `synchro.js` (table `Synchro` et sa note), `resend.js` (renvois, rattrapage, charge du document), `files.js` (envoi des pièces jointes), `pausing.js` (pause d'office), `actions.js` (pause, reprise, révocation, file), `keys.js` (clés `id_sync`), `estimate.js` (estimation d'un envoi), `export.js` (créer ou modifier un export), `invite.js` (invitation, réponse, branchement du webhook, envoi de l'existant), `hook-check.js` (contrôle horaire des webhooks), `summary.js` (refus d'un Échange avec une table de résumé) |
| `js/engine/target/` | Ce que la CIBLE fait sans rien dessiner : `journals.js` (journaux et leur note, écritures), la recopie automatique en cinq fichiers : `loop.js` (le passage : recopie de chaque table, résultat gardé pour l'onglet, actions à la demande), `due.js` (un passage est-il dû ? comparaison de Grist, coup d'œil sur les journaux, onglet en arrière-plan), `unpack.js` (dépliage, signatures et sceaux, un seul poste déplie), `columns.js` (colonnes d'une table reçue avant sa recopie), `pass-state.js` (ce qu'ils gardent en mémoire de la page) ; `files.js` (réception des pièces jointes), `dest.js` (vérification des destinations), `receive.js` (lire l'invitation, créer la réception, répondre), `lost.js` (réceptions dont le journal a été supprimé : marque dans le partage du formulaire, lecture, retrait de l'avis), `status-table.js` (table d'état des réceptions : créée, tenue d'accord et retirée sur demande) |
| `js/source/` | Onglet Envoyer (écrans) : `flow.js` (avancement d'un envoi, estimation à confirmer), `actions.js`, `keys.js`, `strays.js` (fenêtres et boutons qui appellent le moteur), `tab.js` (cartes), `shown.js` (ce que l'écran montre d'un destinataire), `export-wizard.js`, `filter-editor.js` (conditions du filtre, valeurs à cocher, aperçu), `recipient-wizard.js` (les assistants ne gardent que les fenêtres : leurs étapes appellent `engine/source/export.js` et `invite.js`) |
| `js/target/` | Onglet Recevoir (écrans) : `tab.js` (cartes), `history.js` (historique d'une réception), `values.js` (valeurs en petit tableau : retouches, changements à valider, historique), `source-line.js` (ligne « Données de … » et lien vers le document de la SOURCE), `dest.js` (destinations, table proposée), `options.js` (archive et tables en lecture seule d'une réception), `widget-page.js` (bouton « Ajouter le widget à la page de la table reçue » de la carte), `status.js` (ligne « Table d'état » des Réglages, « Pour ce document »), `wizard.js` (assistant de réception : les fenêtres seules, `engine/target/receive.js` fait le reste) |
| `js/guide.js`, `js/tutorial.js`, `i18n/tutorial.json` | « Qui fait quoi ? », consignes à copier, onglet Tutoriel et aide en images (texte du tutoriel dans le JSON) |
| `js/ui.js`, `js/i18n.js`, `i18n/*.json`, `js/prefs.js` | Éléments d'interface, textes fr/en, préférences d'affichage |

## Tests

```bash
npm test                      # tests unitaires du moteur (`js/engine`, dont un essai sur un faux Grist en mémoire), des textes et des images du tutoriel (Node 20+, sans dépendance)
npm install                   # Playwright (test d'intégration) et TypeScript (contrôle statique) : outils de développement seulement
npm run check                 # contrôle statique de js/ (`jsconfig.json` : TypeScript lit le JavaScript et ses notes de types, rien n'est compilé ; un nom jamais lu ou mal écrit, un argument qui manque sont refusés)
tests/e2e/start-grist.sh      # Grist jetable dans Docker
npm run test:e2e              # parcours complet dans un vrai Grist et un vrai navigateur
```

`tests/unit/formulas-golden.test.mjs` garde le texte des formules de `Synchro` octet pour octet (référence : `tests/unit/golden/formulas.json`, à réécrire par `UPDATE_GOLDEN=1 npm test` seulement pour un changement voulu, avec la version du moteur relevée). `tests/tools/mesure-moteur.mjs` mesure les fonctions de `js/engine/` (ou de tout `js`, en lui donnant le dossier) avec l'outil d'audit de GFS (80 lignes, complexité 15 au plus ; voir `GWAUDIT_DIR` en tête du fichier). `tests/unit/robustness.test.mjs` lit des entrées abîmées (lots, listes, notes retouchées, codes forgés, messages d'un autre onglet) et vérifie qu'aucune ne lève d'erreur imprévue. `tests/unit/instances.test.mjs` vérifie que la liste des instances du code (`GRIST_ORIGINS`) et celle de la politique de sécurité de `index.html` (`script-src`, `connect-src`) disent la même chose : c'est l'essai de qui héberge sa propre copie ([`08-auto-hebergement.md`](08-auto-hebergement.md)). Les schémas et la capture de ce guide se refont par `node tests/tools/figures-auto-hebergement.mjs` (Playwright ; les SVG sont écrits dans `docs/images`, rendus en PNG à l'échelle 2).

Le test d'intégration déroule tout le parcours avec plusieurs documents : envoi des lignes
existantes, recopie, ajout, modification, suppressions, retouche manuelle préservée et signalée, historique avec avant et après,
second destinataire et révocation d'un seul, table et colonne ajoutées à l'export (table existante
rattachée), Référence renommée, Ctrl+Z, destinations renommées, filtre de lignes, table Synchro
remise en état, gros import, file bloquée par un envoi trop gros, table de 21 000 lignes, pause et
reprise avec rattrapage, relais, lignes forgées rejetées, lien d'un autre document refusé, lien
commun signalé puis coupé, réception reprise, arrêts, lien public (seul l'instantané est lisible,
sans la note de la SOURCE) et Échange. Avec `CAPTURES=1`, il refait les captures de `docs/images`,
leurs vignettes recadrées pour le README (`docs/images/readme`) et les images d'aide de `img/`. Les deux suites tournent à chaque push
(`.github/workflows/tests.yml`).

`tests/e2e/upgrade.mjs` est l'essai de **non-régression de la montée de version** : il monte, avec l'Alpha publiée (V0.5.9, extraite de
git, servie à côté du code d'ici), des partages actifs dans un vrai Grist (une SOURCE, deux CIBLE dont une en pause, deux exports,
un Échange, un lien public), puis fait passer les documents sur la Bêta un par un en changeant l'adresse du widget dans leur page. À chaque
combinaison de versions (CIBLE montée seule, SOURCE montée seule, puis les deux) les envois continuent : la CIBLE reflète la SOURCE clé par
clé, sans doublon ni ligne perdue, les webhooks sont ceux d'avant et leurs files se vident, la fenêtre des nouveautés s'ouvre, les notes
passent dans les options des colonnes, les courriels quittent les mémos des webhooks, et « Renforcer la sécurité » est proposé sans rien
imposer. `ENV_FILE=.env-upg.json` (un second Grist : `PORT=8494 CONTAINER=grist-sync-upg ENV_FILE=.env-upg.json tests/e2e/start-grist.sh`),
`RESUME=public,migrations` rejoue seulement ces phases sur les documents déjà montés (`target`, `source`, `big`, `last`, `exchange`,
`public`, `migrations`, `news`), `ALPHA_COMMIT=<commit>` essaie une autre Alpha, `SHOTS=<dossier>` garde une capture de chaque écran de la Bêta.
