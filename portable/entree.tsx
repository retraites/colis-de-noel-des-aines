import { createRoot, hydrateRoot } from "react-dom/client";
import { chargerPage } from "./site";
import "../app/globals.css";
import "../app/outils.css";

const racine = document.getElementById("panier")!;
const page = location.pathname.split("/").pop()?.replace(/\.html$/, "") || "index";
chargerPage(page, new URLSearchParams(location.search)).then(element => {
  if ((!location.search || racine.dataset.fragment) && racine.dataset.prerendu && page !== "contribuer") hydrateRoot(racine,element);
  else createRoot(racine).render(element);
  if (location.hash) requestAnimationFrame(() => requestAnimationFrame(() => {
    document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }));
}).catch(() => {
  createRoot(racine).render(<main className="wrap sub-main"><h1>Cette page ne peut pas être ouverte.</h1>
    <p>Vérifiez votre connexion, puis <a href="./index.html">revenez au registre</a>.</p></main>);
});
