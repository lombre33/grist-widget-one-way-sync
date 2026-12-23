// Une erreur qui n'a pas de suite. Un `.catch()` qui la laisse passer le dit : `.catch(harmless('pourquoi'))`, la raison est une
// phrase du code (jamais montrée à la personne) ; l'erreur n'est tracée qu'au niveau « debug » de la console, pour qui la cherche.
// Une erreur qui compte se montre ou se rend à l'appelant : elle ne passe pas par ici.
export const harmless = reason => error => { console.debug(`erreur sans suite (${reason})`, error); };
