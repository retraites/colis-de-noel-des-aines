import { useEffect, useState } from "react";
import millesimes from "../public/donnees/millesimes-communes.json";
import { perimetre } from "./licence.mjs";

const annees = Object.keys(millesimes).sort().reverse();
const sources = [
  ["campagnes.csv", "Campagnes"],
  ["territoires.csv", "Nouvelles campagnes vérifiées"],
  ["marches.csv", "Marchés publics"],
  ["paiements.csv", "Paiements justifiés des colis"],
  ["population-65-plus.csv", "Population de 65 ans ou plus · Insee 2023"],
  ["tarifs.csv", "Tarifs par format"],
  ["couverture-communes.csv", "Couverture des communes"],
  ["dictionnaire.csv", "Dictionnaire des champs"],
];

function Index() {
  return <>
    <section className="panel detailpanel">
      <h2>Fichiers du registre</h2>
      <p>Les fichiers CSV s’ouvrent dans un tableur. Conservez les codes INSEE au format texte.</p>
      <div className="base-links">
        {sources.map(([nom, titre]) =>
          <a className="btn light" key={nom} href={"/donnees/" + nom} download
            style={{whiteSpace:"normal", maxWidth:"100%", minHeight:"44px", textAlign:"center"}}>{titre} · CSV</a>)}
      </div>
    </section>
    <section className="panel detailpanel">
      <h2>Exports par année</h2>
      <form className="barre-outils" method="get" action="/export">
        <label>Fichier à préparer
          <select className="field" name="fichier">
            <optgroup label="Annuaire des communes">
              {annees.map(an => <option key={an} value={"/api/annuaire/" + an + "?format=csv"}>Communes {an} · CSV</option>)}
            </optgroup>
            <optgroup label="Enquêtes communales">
              {annees.map(an => <option key={an} value={"/api/enquetes/" + an + "?format=csv"}>Enquêtes {an} · CSV</option>)}
            </optgroup>
          </select>
        </label>
        <button className="btn green" type="submit">Préparer le fichier</button>
      </form>
    </section>
    <section className="panel detailpanel">
      <h2>Données et sources</h2>
      <p>Pour suivre une enquête, le fichier des preuves rassemble les références des documents, les montants et les corrections du registre. Plusieurs fiches peuvent concerner une même dépense. Vérifiez le périmètre avant d’additionner les montants.</p>
      <nav className="base-links" aria-label="Fichiers JSON">
        <a href="/donnees/preuves.json" download>Preuves et historique des corrections · JSON</a>
        <a href="https://github.com/retraites/colis-de-noel-des-aines/blob/main/PREUVES.md" rel="noreferrer">Lire le guide des preuves</a>
        <a href="/donnees/missions.json" download>Missions de recherche · JSON</a>
        <a href="/donnees/campagnes.json" download>Campagnes · JSON</a>
        <a href="/donnees/territoires.json" download>Nouvelles campagnes vérifiées · JSON</a>
        <a href="/donnees/marches.json" download>Marchés · JSON</a>
        <a href="/donnees/paiements.json" download>Paiements justifiés des colis · JSON</a>
        <a href="/donnees/population-65-plus.json" download>Population de 65 ans ou plus · JSON</a>
        <a href="/donnees/population-65-plus-source.json" download>Sources Insee · JSON</a>
        <a href="/donnees/journal-verifications.json" download>Journal des vérifications · JSON</a>
        <a href="/recherches/file">File documentaire · JSON</a>
        <a href="/recherches/file?public=seniors">Pistes concernant les aînés · JSON</a>
      </nav>
    </section>
  </>;
}

function Preparation({ fichier }: { fichier: string }) {
  const [sortie, preparer] = useState<{ nom: string; url: string }>();
  const [erreur, signaler] = useState(false);
  const an = /^\/api\/(?:annuaire|enquetes)\/(\d{4})(?:\?format=csv)?$/.exec(fichier)?.[1];
  const valide = (an && annees.includes(an)) || fichier === "/recherches/file" || fichier === "/recherches/file?public=seniors";
  useEffect(() => {
    if (!valide) return;
    let url = "";
    let travail: Worker | undefined;
    function echec() {
      travail?.terminate();
      signaler(true);
    }
    try {
      travail = new Worker(new URL("./export-worker.ts", import.meta.url), { type: "module" });
      travail.onerror = echec;
      travail.onmessageerror = echec;
      travail.onmessage = ({ data }) => {
        if (!(data?.blob instanceof Blob) || !data.nom) return echec();
        url = URL.createObjectURL(data.blob);
        preparer({ url, nom: data.nom });
        travail?.terminate();
      };
      travail.postMessage(fichier);
    } catch { echec(); }
    return () => {
      travail?.terminate();
      if (url) URL.revokeObjectURL(url);
    };
  }, [fichier, valide]);

  return <section className="panel detailpanel">
    <h2>{an ? "Export de l’année " + an : "Export documentaire"}</h2>
    <p role="status" style={{overflowWrap:"anywhere"}}>{sortie ? "Fichier prêt · "+sortie.nom :
      !valide || erreur ? "Ce fichier est indisponible." : "Préparation du fichier sur votre appareil…"}</p>
    <div style={{display:"flex",gap:"16px",flexWrap:"wrap",marginBlock:"18px 6px"}}>
      {sortie && <a className="btn green" style={{minHeight:46}} href={sortie.url} download={sortie.nom}>Télécharger le fichier</a>}
      <a className="btn light" style={{minHeight:46}} href="/export">Voir tous les fichiers</a>
    </div>
  </section>;
}

export function Export({ fichier }: { fichier: string }) {
  return <main className="wrap sub-main" id="contenu" style={{overflowWrap:"anywhere"}}>
    <a className="crumb" href="/methode#donnees">Retour aux données</a>
    <div className="sub-title"><h1>Télécharger <em>les données.</em></h1></div>
    <p style={{marginBottom:"1.25rem"}}>{perimetre} <a href="/charte#licence">Périmètre et attribution</a> · <a href="/donnees/licence.txt" download>Télécharger la notice (TXT)</a></p>
    {fichier ? <Preparation key={fichier} fichier={fichier} /> : <Index />}
  </main>;
}
