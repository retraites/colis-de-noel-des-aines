import type { Commune } from "./catalogue";
import { chemin } from "./chemins.mts";

// L’accueil et le registre partagent le même chargement, y compris en cours de saisie.
let annuaire: Promise<Commune[]> | undefined;

export function annuaireActuel() {
  return annuaire ??= fetch(chemin("/donnees/communes.json"))
    .then(async r => {
      if (!r.ok) throw Error();
      const lignes = await r.json();
      if (!Array.isArray(lignes)) throw Error();
      return lignes as Commune[];
    })
    .catch(erreur => {
      annuaire = undefined;
      throw erreur;
    });
}
