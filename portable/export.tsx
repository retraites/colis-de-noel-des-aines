import { useEffect, useState } from "react";
import { anneeValide } from "../lib/couverture";

async function fabriquer(fichier: string) {
  if (fichier === "/recherches/file" || fichier === "/recherches/file?public=seniors") {
    const { GET } = await import("../app/recherches/file/route");
    return GET(new Request(new URL(fichier, location.href)));
  }
  const route = /^\/api\/(annuaire|enquetes)\/(\d{4})(?:\?format=csv)?$/.exec(fichier);
  if (!route || !anneeValide(route[2])) throw Error();
  const annee = route[2];
  const service = route[1] === "annuaire" ? await import("../app/api/annuaire/[annee]/route") :
    await import("../app/api/enquetes/[annee]/route");
  return service.GET(new Request(new URL("?format=csv", location.href)), { params: Promise.resolve({ annee }) });
}
export function Export({ fichier }: { fichier: string }) {
  const [sortie, preparer] = useState<{ nom: string; url: string }>();
  const [erreur, signaler] = useState(false);
  useEffect(() => {
    let url = "", actif = true;
    fabriquer(fichier).then(async rep => {
      if (!rep.ok) throw Error();
      const nom = rep.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1];
      if (!nom) throw Error();
      const blob = await rep.blob();
      if (actif) {
        url = URL.createObjectURL(blob);
        preparer({ url, nom });
      }
    }).catch(() => signaler(true));
    return () => { actif = false; if (url) URL.revokeObjectURL(url); };
  }, [fichier]);
  return <main className="wrap sub-main" id="contenu">
    <a href="/methode#donnees">Retour aux données</a>
    <div className="sub-title"><h1>Télécharger <em>les données.</em></h1></div>
    {sortie ? <a className="btn green" href={sortie.url} download={sortie.nom}>Télécharger {sortie.nom}</a>
      : <p role="status">{erreur ? "Ce fichier est indisponible." : "Préparation du fichier…"}</p>}
  </main>;
}
