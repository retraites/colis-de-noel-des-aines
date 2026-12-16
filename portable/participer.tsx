import { hydrate } from "preact/compat";
import Missions from "./missions";

export function activer(){
  const cible=document.getElementById("missions-actives")!;
  const apercu=JSON.parse(document.getElementById("missions-initiales")!.textContent!);
  // Conserver une saisie commencée avant la fin du téléchargement.
  const lire=(nom:string)=>cible.querySelector<HTMLInputElement | HTMLSelectElement>('[name="'+nom+'"]')?.value || "";
  const filtres={q:lire("q"), annee:lire("annee"), statut:lire("statut")};
  hydrate(<Missions apercu={apercu} filtres={filtres} />,cible);
}
