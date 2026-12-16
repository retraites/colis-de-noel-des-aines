import { Header, Footer } from "../interface/entete";
import { SuiviProvider } from "../interface/alertes";
import Introuvable from "../app/not-found";

async function contenu(page: string, query: URLSearchParams) {
  const champs = Object.fromEntries(query);
  const props = { searchParams: Promise.resolve(champs) };
  switch (page) {
    case "index": {
      const { Accueil } = await import("../interface/accueil");
      return <Accueil />;
    }
    case "alertes": {
      const { default: Alertes } = await import("../app/alertes/page");
      return <Alertes />;
    }
    case "seniors": return (await import("../app/seniors/page")).default(props);
    case "couverture": return (await import("../app/couverture/page")).default(props);
    case "enquetes": return (await import("../app/enquetes/page")).default(props);
    case "recherches": return (await import("../app/recherches/page")).default(props);
    case "fiche":
    case "marche": {
      const id = (champs.id || "").slice(0, 250);
      const module = page === "fiche" ? await import("../app/fiche/[id]/page") : await import("../app/marche/[id]/page");
      try { return await module.default({ params: Promise.resolve({ id }) }); }
      catch (e) { if ((e as Error).message !== "Fiche absente") throw e; return <Introuvable />; }
    }
    case "commune": return (await import("./territoires")).dossier(champs);
    case "base": return (await import("./territoires")).base(champs);
    case "veille-seniors": return (await import("./territoires")).carnet(champs);
    case "contribuer": return (await import("./proposer")).proposer(champs);
    case "methode": {
      const { default: Methode } = await import("../app/methode/page");
      return <Methode />;
    }
    case "export": {
      const { Export } = await import("./export");
      return <Export fichier={champs.fichier || ""} />;
    }
    default: return <Introuvable />;
  }
}

export async function chargerPage(page: string, query: URLSearchParams) {
  const section = await contenu(page, query);
  return <SuiviProvider><Header />{section}<Footer /></SuiviProvider>;
}
