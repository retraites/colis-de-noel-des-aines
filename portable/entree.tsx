import { createRoot, hydrateRoot } from "react-dom/client";
import { chargerPage } from "./site";
import "../app/globals.css";
import "../app/outils.css";
import "../interface/dossier-communal.css";

const racine = document.getElementById("panier")!;
const local = location.pathname.match(/\/commune-([0-9]{5}|2[AB][0-9]{3})\.html$/);
const page = local ? "commune" : location.pathname.split("/").pop()?.replace(/\.html$/, "") || "index";
const params = new URLSearchParams(location.search);
if (local) params.set("code",local[1]);
chargerPage(page, params).then(element => {
  if ((!location.search || page === "index" || racine.dataset.fragment) && racine.dataset.prerendu && page !== "contribuer") hydrateRoot(racine,element);
  else createRoot(racine).render(element);
  if (location.hash) requestAnimationFrame(() => requestAnimationFrame(() => {
    document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }));
}).catch(() => {
  createRoot(racine).render(<main className="wrap sub-main"><h1>Cette page ne peut pas être ouverte.</h1>
    <p>Vérifiez votre connexion, puis <a href="./index.html">revenez au registre</a>.</p></main>);
});
