import { Header, Footer } from "../interface/entete";
import { SuiviProvider } from "../interface/alertes";
import Introuvable from "../app/not-found";

type Apercu={total:number;annees:number[];pieces:import("./missions").Mission[]};
async function contenu(page: string, query: URLSearchParams, apercu?:Apercu) {
  const champs = Object.fromEntries(query);
  const props = { searchParams: Promise.resolve(champs) };
  if (((page==="fiche" || page==="marche") && !champs.id) || (page==="commune" && !champs.code)) {
    const titre = page==="fiche" ? "Fiche de campagne" : page==="marche" ? "Marché public" : "Dossier communal";
    // Le pied de page doit rester en dessous du premier écran pendant le chargement du dossier.
    return <main className="wrap sub-main" id="contenu" style={{minHeight:"calc(100svh - 3.75rem)"}}>
      <div className="sub-title"><h1>{titre}</h1></div>
      <p data-attente="">Choisissez un dossier dans le registre pour en consulter les sources.</p>
      <a className="btn green" href="/#registre">Parcourir le registre</a>
    </main>;
  }
  switch (page) {
    case "charte": return (await import("./charte")).default();
    case "kit": return (await import("./kit")).default();
    case "confidentialite": return (await import("./confidentialite")).default();
    case "missions": {
      const {default:Missions} = await import("./missions");
      const donnees=typeof document==="undefined" ? "" : document.getElementById("missions-initiales")?.textContent;
      return <div id="missions-actives"><Missions apercu={apercu ?? (donnees ? JSON.parse(donnees) : undefined)} /></div>;
    }
    case "relecture": {
      const [a,b]=await Promise.all([import("./relecture"),import("./acces")]);
      const Relecture=a.default;
      return <Relecture Acces={b.default} />;
    }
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

export async function chargerPage(page: string, query: URLSearchParams, apercu?:Apercu) {
  const section = await contenu(page, query, apercu);
  return <SuiviProvider><Header />{section}<Footer /></SuiviProvider>;
}
