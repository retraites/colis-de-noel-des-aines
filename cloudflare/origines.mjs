export const SITE = "https://colisnoelretraites.fr";
export const GITHUB = "https://retraites.github.io";

// Supprimer ORIGINE_TRANSITOIRE de la configuration à la fin de la bascule.
// La même condition coupe le CORS historique et l’index de secours.
export function transition(env) {
  return env.ORIGINE === SITE && env.ORIGINE_TRANSITOIRE === GITHUB;
}

export function autorisee(origine, env) {
  return (origine === SITE && env.ORIGINE === SITE) || (origine === GITHUB && transition(env));
}
