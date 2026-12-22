import departements from "../data/departements.json" with { type: "json" };
import population from "../public/donnees/population-65-plus.json" with { type: "json" };
import { remplir } from "./lire-fragment.mjs";

// La page d'une commune sans fiche ni marché ne varie que par ces valeurs, écrites comme
// dans le rendu React. Un modèle suffit. Rendre les 28 000 pages une à une pèserait 35 Mo.
const echapper = s => s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#x27;"})[c]);
const nombre = new Intl.NumberFormat("fr-FR");
const effectif = code => population[code]==null ? null : Math.round(population[code]);

export function valeurs([code,nom,dept]) {
  const [departement,region]=departements[dept], n=effectif(code);
  return [
    echapper(nom), new URLSearchParams({commune:nom}).toString(), code, 'data-dept="'+dept+'"',
    echapper(departement)+"<!-- --> · <!-- -->"+echapper(region),
    n==null ? "Effectif des 65 ans ou plus indisponible pour ce périmètre" :
      "<strong>"+nombre.format(n)+"</strong> <!-- -->"+(n===1 ? "habitant" : "habitants")+"<!-- --> de 65 ans ou plus",
  ];
}

export async function modeleSansFiche(communes,rendreCommune) {
  // Partir du nom le plus long, qui ne désigne rien d'autre dans la page. Un accent ou une
  // espace distingue le nom affiché de celui des adresses.
  const exemple=communes.filter(([code,nom])=>/[^A-Za-z-]/.test(nom) && effectif(code)>1)
    .reduce((a,b)=>a && a[1].length>=b[1].length ? a : b,null);
  if (!exemple) return null;
  const modele=valeurs(exemple).reduce((page,valeur,i)=>page.replaceAll(valeur,"{"+i+"}"),await rendreCommune(exemple[0]));
  // Le modèle doit rendre la même page que React, y compris sans effectif ou avec un seul habitant.
  for (const [i,commune] of communes.entries()) {
    if (i%150 && effectif(commune[0])>1) continue;
    if (remplir(modele,valeurs(commune))!==await rendreCommune(commune[0])) {
      throw Error("Le modèle des pages sans fiche ne convient pas à "+commune[0]);
    }
  }
  return modele;
}
