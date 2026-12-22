// Ce que le contrôle de types (`npm run check`) doit savoir du navigateur sans le lire dans `js/` : l'API de Grist, chargée par
// `index.html` (`grist-plugin-api.js`), que le widget n'emploie que dans `js/grist.js` et `js/main.js`.
declare const grist: any;
