// Options d'une réception (hors Échange), choisies à l'acceptation et changeables sur sa carte :
//  - archive : une ligne effacée à la SOURCE reste ici, cochée « Supprimée à la source » (voir
//    planConsolidation) ;
//  - auto : les colonnes que la SOURCE ajoute à l'export sont créées ici toutes seules (décochée pour une réception
//    nouvelle : la carte les propose et attend un clic, voir engine/logic/structure.js ; cochée pour une réception
//    d'avant, qui n'a jamais demandé) ; la note garde `ask` quand la case est décochée ;
//  - oubli : durée de conservation, dans le journal, de l'avant des modifications et des valeurs des lignes supprimées (voir
//    engine/logic/clean.js) ; « Sans limite » d'emblée (rien ne s'efface sans le bouton « Effacer l'historique »). Réservée aux
//    propriétaires, comme ce bouton ;
//  - verrou : les tables reçues sont en lecture seule pour tous sauf les propriétaires (règle
//    posée par un propriétaire, voir acl.js) ; la recopie attend alors qu'un propriétaire ouvre
//    la page. Seul un propriétaire change ce réglage sur la carte, et seul un propriétaire retire la
//    règle (`release` de syncRules) : une note réécrite par un éditeur est remise d'accord avec la
//    règle au passage suivant d'un propriétaire.
import { syncRules } from '../engine/acl.js';
import { updateJournalNote } from '../engine/target/journals.js';
import { optionsNote } from '../engine/logic/received.js';
import { RETAIN_DAYS, retainDays } from '../engine/logic/clean.js';
import { cancelButton, el, lockBox, openModal, pickField, run, withHelp } from '../ui.js';
import { t } from '../i18n.js';

// Les cases, cochées selon `current` ; `lockable` : la personne peut changer le verrou ;
// `change` : réception déjà en place (des lignes peuvent déjà être archivées).
export function receptionOptions(current, { lockable = true, change = false } = {}) {
  const archive = el('input', { type: 'checkbox', checked: Boolean(current.archive) });
  const verrou = el('input', { type: 'checkbox', checked: Boolean(current.verrou) });
  const auto = el('input', { type: 'checkbox', checked: !current.ask });
  // Une durée d'une note retouchée à la main, hors de la liste, reste proposée telle quelle.
  const kept = retainDays(current);
  const days = [...new Set([...RETAIN_DAYS, ...(kept ? [kept] : [])])].sort((a, b) => a - b);
  const retain = lockable
    ? pickField({ label: t('recv.retain'), value: kept, items: [{ value: 0, label: t('recv.retain.none') }, ...days.map(n => ({ value: n, label: t('recv.retain.days', { n }) }))] })
    : el('p', { class: 'muted small' }, kept ? t('recv.retain.days', { n: kept }) : t('recv.retain.none'));
  return {
    node: el('div', { class: 'form' },
      withHelp(el('label', { class: 'check' }, auto, t('recv.structure.auto.option')), t('recv.structure.auto.help'), t('recv.structure.auto.option')),
      withHelp(el('label', { class: 'check' }, archive, t('recv.archive')), [t('recv.archive.help'), change ? t('recv.archive.off') : null].filter(Boolean), t('recv.archive')),
      withHelp(lockBox(el('label', { class: 'check' }, verrou, t('recv.lock')), verrou, lockable ? '' : t('why.owner')), [t('recv.lock.help'), t('recv.lock.limit')], t('recv.lock')),
      el('div', { class: 'retain-row', 'data-retain': String(kept) }, withHelp(el('label', {}, t('recv.retain')), [t('recv.retain.help'), t('recv.retain.limits')], t('recv.retain')), retain),
      lockable ? null : el('p', { class: 'muted small' }, t('recv.lock.ownerOnly'))),
    read: () => ({ archive: archive.checked, verrou: verrou.checked, ask: !auto.checked, oubli: lockable ? retain.value() : kept }),
  };
}

// Fenêtre « Options » d'une réception. Le dessin qui suit pose ou retire la règle du verrou (un
// propriétaire) ; le passage suivant ajoute la case d'archive aux destinations.
export function optionsDialog(group, owner, render) {
  const { note } = group;
  const options = receptionOptions(note, { lockable: owner, change: true });
  const report = el('div', { class: 'report' });
  const save = async (m) => {
    const { archive, verrou, ask, oubli } = options.read();
    // Seul un propriétaire lève la lecture seule : la règle en place ne part pas avec la note, que
    // d'autres peuvent réécrire (voir lockedTables).
    const release = owner && note.verrou && !verrou ? note.tables.map(tb => tb.dest) : [];
    await updateJournalNote(group.journal, ({ archive: a, verrou: v, ask: k, oubli: o, ...rest }) => ({
      ...rest, ...optionsNote({ archive, verrou: owner ? verrou : v, ask, oubli: owner ? oubli : o }),
    }));
    m.close();
    if (release.length) await syncRules({ release });
    await render();
  };
  const initial = JSON.stringify(options.read());
  const saveHere = m => run(null, report, () => save(m));
  openModal({
    title: t('recv.options.title', { name: note.name }), width: 480,
    body: [options.node, report],
    // Échap ou la croix après un changement : enregistrer ou abandonner (voir openModal).
    guard: { save: saveHere, changed: () => JSON.stringify(options.read()) !== initial },
    buttons: [cancelButton(), { label: t('common.save'), kind: 'btn-primary', onClick: saveHere }],
  });
}
