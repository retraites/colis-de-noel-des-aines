// Exécuter localement les mêmes routes que l’édition autonome, hors du fil de rendu.
// Aucun envoi réseau. Vite remplace enquetes-db par l’adaptateur de l’édition publique.
import { GET as annuaire } from "../app/api/annuaire/[annee]/route";
import { GET as enquetes } from "../app/api/enquetes/[annee]/route";
import { GET as documents } from "../app/recherches/file/route";

async function fabriquer(fichier: string) {
  const request = new Request(new URL(fichier, self.location.href));
  if (fichier === "/recherches/file" || fichier === "/recherches/file?public=seniors") {
    return documents(request);
  }
  const route = /^\/api\/(annuaire|enquetes)\/(\d{4})(?:\?format=csv)?$/.exec(fichier);
  if (!route) throw Error();
  const service = route[1] === "annuaire" ? annuaire : enquetes;
  const url = new URL(request.url);
  url.searchParams.set("format", "csv");
  return service(new Request(url), { params: Promise.resolve({ annee: route[2] }) });
}

self.onmessage = async (e: MessageEvent<string>) => {
  try {
    const rep = await fabriquer(e.data);
    const nom = rep.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
    if (!rep.ok || !nom) throw Error();
    self.postMessage({ nom, blob: await rep.blob() });
  } catch {
    self.postMessage({ erreur: true });
  }
};