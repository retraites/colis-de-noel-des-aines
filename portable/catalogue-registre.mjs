import {readFile} from "node:fs/promises";

// Conserver tous les critères de recherche, prix, états, quantités et identifiants.
// Les détails probants ne servent qu'à l'ouverture d'une fiche ou à l'export.
export function lignesRegistre(campagnes) {
  return campagnes.map(({sources,observations,note,signalUrl,canalRecherche,...ligne})=>ligne);
}

// Les noms sous lesquels des fiches ont été publiées et que l'annuaire actuel ignore.
export function lieuxHorsAnnuaire(campagnes,communes) {
  const noms = new Map(communes.map(([code,nom])=>[code,nom])), lieux = new Map();
  for (const {code,city,dept} of campagnes) {
    if (code && noms.get(code)!==city) lieux.set(code+" "+city,[code,city,dept]);
  }
  return [...lieux.values()];
}

export function donneesRegistre() {
  const registre = "\0campagnes-pour-la-carte", lieux = "\0lieux-hors-annuaire";
  const lire = async nom => JSON.parse(await readFile(new URL("../public/donnees/"+nom+".json",import.meta.url),"utf8"));
  return {
    name: "donnees-registre",
    enforce: "pre",
    resolveId(id,importeur) {
      if (id !== "../public/donnees/campagnes.json") return;
      const demande = importeur?.replaceAll("\\","/");
      if (demande?.endsWith("/lib/catalogue-registre.ts")) return registre;
      if (demande?.endsWith("/portable/suggestions.ts")) return lieux;
    },
    async load(id) {
      if (id!==registre && id!==lieux) return;
      const campagnes = await lire("campagnes");
      const data = id===registre ? lignesRegistre(campagnes) : lieuxHorsAnnuaire(campagnes,await lire("communes"));
      return "export default JSON.parse("+JSON.stringify(JSON.stringify(data))+");";
    }
  };
}
