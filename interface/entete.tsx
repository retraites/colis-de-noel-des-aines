import { Plus, Share2 } from "lucide-react";
import { autonome } from "../lib/chemins.mjs";
import { LienAlertes } from "./alertes";
import { Neige } from "./neige";

export function Brand() {
  return (
    <a className="brand" href="/" aria-label="Les colis de Noël des aînés, accueil">
      <img src="/favicon.svg" height="38" width="38" alt="" />
      <span>Colis de Noël</span>
    </a>
  );
}

export function Header() {
  return (
    <>
      <a href="#contenu" className="skip">
        Aller au contenu
      </a>
      <header className="mast">
        <div className="wrap mast-in">
          <Brand />
          <nav className="nav-outils" aria-label="Outils">
            <Neige />
            <LienAlertes />
            {autonome && <button type="button" className="outil-nav diffuser" data-diffuser=""
              aria-label="Partager" title="Partager" aria-haspopup="dialog">
              <Share2 size={19} aria-hidden="true" /><span>Partager</span>
            </button>}
            <a className="btn green contrib-link" href="/contribuer" aria-label="Contribuer">
              <Plus size={17} aria-hidden="true" /><span>Contribuer</span>
            </a>
          </nav>
        </div>
      </header>
    </>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-in">
        <Brand />
        <span>Collectif citoyen indépendant</span>
        <nav aria-label="Pied de page">
          {autonome && <button type="button" data-installer="">Installer l’application</button>}
          {autonome && <button type="button" data-diffuser="" aria-haspopup="dialog">Partager</button>}
          {autonome && <a href="/kit">Kit de communication</a>}
          <a href="/missions">Participer aux recherches</a>
          <a href="/relecture">Relecture</a>
          <a href="/base#sources-pistes">Sources et pistes</a>
          <a href="/couverture">Couverture territoriale</a>
          <a href="/methode">Méthodologie</a>
          {autonome && <a href="/charte">Charte et corrections</a>}
          {autonome && <a href="/confidentialite">Mentions légales et confidentialité</a>}
          <a href="/contribuer">Proposer une source</a>
        </nav>
      </div>
    </footer>
  );
}
