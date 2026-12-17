import { Copy, Download, Printer, Share2 } from "lucide-react";
import { site } from "./reseaux.mjs";
import "./kit.css";

const messages = [
  {
    id: "association", titre: "Pour votre association",
    texte: "Notre commune a-t-elle distribué des colis de Noël aux aînés en 2025 ? Retrouvez les informations disponibles sur la carte du collectif. Si vous avez repéré un article ou un bulletin public sur cette distribution, partagez son lien pour compléter la fiche.",
  },
  {
    id: "presse", titre: "Pour la presse locale",
    texte: "Combien les communes ont-elles dépensé pour les colis de Noël des aînés en 2025 ? Un collectif citoyen recense les distributions et publie ses sources, commune par commune. Les lecteurs peuvent contribuer en signalant un document public qui précise le nombre de colis remis ou la somme payée.",
  },
];

export default function Kit() {
  return <main className="wrap sub-main kit" id="contenu">
    <a className="crumb" href="/">Retour à la carte</a>
    <div className="kit-grille" id="kit-diffusion">
      <div className="kit-guide">
        <div className="sub-title">
          <span className="eyebrow rule">Kit de communication</span>
          <h1>Faire connaître <em>la carte</em></h1>
          <p>Pour votre journal, votre association ou votre quartier, choisissez un message à copier, un visuel à partager ou une <a href="#affiche">affiche à imprimer</a>.</p>
        </div>
        <div className="kit-actions">
          <button type="button" className="btn green" data-diffuser="" aria-haspopup="dialog">
            <Share2 size={17} aria-hidden="true" />Partager le site
          </button>
          <a className="kit-lien" href="/contribuer">Proposer une source</a>
        </div>
        {messages.map(({id, titre, texte}) => <section key={id} className="kit-message">
          <h2>{titre}</h2>
          <p id={"kit-" + id}>{texte}{"\n"}{site}</p>
          <div className="kit-actions">
            <button type="button" className="btn light" data-copier={"kit-" + id} aria-label={"Copier le message " + titre.toLowerCase()}>
              <Copy size={16} aria-hidden="true" />Copier le message
            </button>
            <span role="status" />
          </div>
        </section>)}
        <section className="kit-conseil">
          <h2>Pour parler d’une commune</h2>
          <p>Ouvrez son <a href="/#registre">dossier sur la carte</a>, puis choisissez « Partager » pour obtenir son lien, son visuel ou son code QR.</p>
          <p>Citez la source et l’année. Un budget voté ou un plafond de marché ne suffit pas à établir la somme payée. <a href="/methode">Lire la méthode</a></p>
        </section>
      </div>
      <section className="kit-papier" id="affiche" aria-label="Affiche à imprimer">
        <div className="kit-affiche">
          <img className="kit-houx" src="/visuels/houx.svg" width="54" height="34" alt="" />
          <h2>Des colis de Noël<br />pour les aînés <em>dans votre commune&nbsp;?</em></h2>
          <img className="kit-panier" src="/visuels/panier.webp" width="1200" height="800" alt="" />
          <p>Consultez les distributions et les montants connus. Un bulletin mentionne des colis&nbsp;? Partagez son lien pour compléter la carte.</p>
          <img className="kit-qr" src="/visuels/qr-accueil.png" width="148" height="148" alt="Code QR vers la carte des colis de Noël des aînés" />
          <strong>{new URL(site).hostname}</strong>
          <span>Collectif citoyen indépendant</span>
        </div>
        <div className="kit-actions">
          <button type="button" className="btn green" data-affiche="">
            <Printer size={17} aria-hidden="true" />Imprimer l’affiche
          </button>
          <a className="btn light" href="/visuels/qr-accueil.png" download="colis-noel-qr.png">
            <Download size={17} aria-hidden="true" />Télécharger le code QR
          </a>
        </div>
        <p>Pour créer un PDF, choisissez « Enregistrer au format PDF » dans la fenêtre d’impression.</p>
      </section>
    </div>
  </main>;
}
