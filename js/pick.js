// Clavier de la liste de choix (`pickField` de ui.js) : logique pure, sans écran, pour l'essayer seule.

// Flèches d'une liste de choix : où va le focus pour cette touche (un nœud), 'open' pour ouvrir la liste depuis son bouton,
// rien pour une touche qui ne déplace pas. Bas et Haut vont d'un choix à l'autre (Haut depuis le premier revient au filtre),
// Début et Fin au premier et au dernier ; dans le filtre, Début et Fin restent ceux du texte.
export function pickMove(key, { open, options, at, button, filter }) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return null;
  const arrow = key === 'ArrowDown' || key === 'ArrowUp';
  if (!open) return at === button && arrow ? 'open' : null;
  const index = options.indexOf(at);
  if (index < 0) return at === filter && key === 'ArrowDown' && options.length ? options[0] : null;
  if (key === 'Home') return options[0];
  if (key === 'End') return options[options.length - 1];
  if (key === 'ArrowUp') return index ? options[index - 1] : filter;
  return options[Math.min(index + 1, options.length - 1)];
}
