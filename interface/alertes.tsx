"use client";
import { createContext, useContext, useRef, type ReactNode } from "react";
import { Bell, BellRing, Check, Download, Upload, X } from "lucide-react";
import { deptInfo, stageNames, townLink } from "../lib/catalogue-format";
import { autonome } from "../lib/chemins.mjs";
import { AjouterCommune } from "./recherche-seniors";
import { useSuiviNavigateur } from "./suivi-navigateur";

const Alertes = createContext<ReturnType<typeof useSuiviNavigateur>>({
  suivis: [], attente: true, erreur: "", message: "",
  async actualiser() {}, exporter() {}, async importer() {},
});

export function SuiviProvider({ children }: { children: ReactNode }) {
  const etat = useSuiviNavigateur();
  return <Alertes.Provider value={etat}>{children}</Alertes.Provider>;
}

export function LienAlertes() {
  const { suivis } = useContext(Alertes);
  const n = suivis.reduce((t, s) => t + s.nouvelles.length, 0);
  const label = "Mes alertes" + (n ? " · " + n + (n === 1 ? " nouvelle fiche" : " nouvelles fiches") : "");
  return <a className="outil-nav" href="/alertes" aria-label={label} title={label}>
    <Bell size={18} aria-hidden="true" /><span>Mes alertes</span>
    {n > 0 && <b aria-live="polite">{n > 99 ? "99+" : n}</b>}
  </a>;
}

function Incident() {
  const { erreur, actualiser } = useContext(Alertes);
  return erreur ? <p role="alert" className="incident-alerte">{erreur}{" "}
    <button onClick={() => actualiser()}>Réessayer</button></p> : null;
}

export function ActionsCommune({ code }: { code: string }) {
  const { suivis, attente, actualiser, erreur } = useContext(Alertes);
  const suivi = suivis.find(s => s.commune[0] === code);
  return <div className="actions-ville" data-code={code}>
    <button className="btn light" aria-pressed={!!suivi} disabled={attente || !!erreur}
      onClick={() => actualiser({ code, action: suivi ? "retirer" : "suivre" })}>
      {suivi ? <Check size={17} aria-hidden="true" /> : <Bell size={17} aria-hidden="true" />}
      {suivi ? "Ne plus suivre" : "Suivre cette commune"}
    </button>
    {suivi && <a className="lien-alerte" href={"/alertes#commune-" + code}>
      Mes alertes{suivi.nouvelles.length ? " (" + suivi.nouvelles.length + ")" : ""}
    </a>}
    <Incident />
  </div>;
}

export function ListeAlertes() {
  const { suivis, attente, actualiser, erreur } = useContext(Alertes);
  const n = suivis.reduce((total, s) => total + s.nouvelles.length, 0);
  const { importer, exporter, message } = useContext(Alertes);
  const fichier = useRef<HTMLInputElement>(null);
  return <>
    <div className="panel barre-outils">
      <AjouterCommune titre="Ajouter une commune à mes alertes" action="Suivre" codes={suivis.map(s => s.commune[0])}
        ajouter={c => actualiser({ action: "suivre", code: c[0] })} inactif={attente || !!erreur} />
    </div>
    <Incident />
    {!erreur && <p className="bilan-alertes" role="status">{attente ? "Mise à jour des alertes…" :
      !suivis.length ? "Vous ne suivez encore aucune commune." :
      suivis.length + (suivis.length > 1 ? " communes suivies" : " commune suivie") + " · " +
      (n ? n + (n > 1 ? " nouvelles fiches" : " nouvelle fiche") : "Aucune nouvelle fiche")}</p>}
    {suivis.map(({ commune: [code, nom, dept], nouvelles }) => <section key={code} className="panel commune-suivie" id={"commune-" + code}>
      <div className="suivi-entete">
        <h2><a href={townLink(code)}>{nom}</a> <small>{deptInfo[dept]?.[0]} ({dept})</small></h2>
        <button className="btn light" aria-label={"Ne plus suivre " + nom} disabled={attente}
          onClick={() => actualiser({ action: "retirer", code })}><X size={15} aria-hidden="true" />Ne plus suivre</button>
      </div>
      {nouvelles.length ? <>
        <ul>{nouvelles.map(f => <li key={f.id}>
          <BellRing size={17} aria-hidden="true" />
          <div><a href={"/fiche/" + encodeURIComponent(f.id)}>{f.year} · {f.title}</a>
            <small>{stageNames[f.stage]}</small></div>
        </li>)}</ul>
        <button className="btn green" disabled={attente}
          onClick={() => actualiser({ code, action: "lire", ids: nouvelles.map(f => f.id) })}>
          <Check size={17} aria-hidden="true" />{nouvelles.length === 1 ? "Marquer comme lue" : "Tout marquer comme lu"}
        </button>
      </> : <p>Aucune nouvelle fiche. <a href={"/seniors?q=" + code + "#campagnes"}>Consulter les campagnes</a></p>}
    </section>)}
    <section className="panel transfert-suivis" aria-labelledby="titre-transfert">
      <h2 id="titre-transfert">Transférer mes alertes</h2>
      <p>Pour changer d’appareil, de navigateur ou d’adresse du site, exportez vos suivis puis importez le fichier JSON à la nouvelle adresse. Les deux listes seront regroupées.</p>
      <div>
        <button className="btn light" onClick={exporter} disabled={!suivis.length || attente}>
          <Download size={17} aria-hidden="true" />Exporter mes alertes
        </button>
        <input hidden ref={fichier} type="file" accept=".json,application/json" aria-label="Fichier de suivis"
          onChange={e => {
            const choix = e.target.files?.[0];
            e.target.value = "";
            if (choix) void importer(choix);
          }} />
        <button className="btn light" disabled={attente} onClick={() => fichier.current?.click()}>
          <Upload size={17} aria-hidden="true" />Importer un fichier
        </button>
      </div>
      {!autonome && <details>
        <summary>Vous suiviez déjà des communes avec votre compte ?</summary>
        <p>Récupérez vos anciens suivis et vos lectures sur cet appareil. Cette copie ne sera pas synchronisée avec votre compte.</p>
        <button className="btn light" disabled={attente} onClick={() => importer()}>Récupérer mes anciens suivis</button>
      </details>}
      <p role="status">{message}</p>
    </section>
    <p className="note-outils">Les suivis sont conservés dans ce navigateur, sur cet appareil. Toute personne utilisant le même profil peut les voir.
      Ils sont perdus si vous effacez les données du site ou fermez une session privée. Aucun e-mail ne sera envoyé.</p>
  </>;
}
