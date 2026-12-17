import {readFile} from "node:fs/promises";

// Conserver tous les critères de recherche, prix, états, quantités et identifiants.
// Les détails probants ne servent qu'à l'ouverture d'une fiche ou à l'export.
export function lignesRegistre(campagnes) {
  return campagnes.map(({sources,observations,note,signalUrl,canalRecherche,...ligne})=>ligne);
}

export function donneesRegistre() {
  const module = "\0campagnes-pour-la-carte";
  return {
    name: "donnees-registre",
    enforce: "pre",
    resolveId(id,importeur) {
      if (id === "../public/donnees/campagnes.json" &&
          importeur?.replaceAll("\\","/").endsWith("/lib/catalogue-registre.ts")) return module;
    },
    async load(id) {
      if (id!==module) return;
      const fichier = new URL("../public/donnees/campagnes.json",import.meta.url);
      const data = lignesRegistre(JSON.parse(await readFile(fichier,"utf8")));
      return "export default JSON.parse("+JSON.stringify(JSON.stringify(data))+");";
    }
  };
}
