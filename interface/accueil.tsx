import {
  BadgeCheck,
  Coins,
  Landmark,
  Gift,
  MapPin,
  Snowflake,
  SlidersHorizontal,
} from "lucide-react";
import { num } from "../lib/catalogue-format";
import { indicateurs } from "../lib/indicateurs";
import { Registre } from "./registre";
import { RechercheAccueil } from "./recherche-seniors";
import { PaysageNoel } from "./paysage-noel";

export function Accueil() {
  const communes = "/?vue=communes&annee=toutes&couverture=campagne#registre";
  const figures = [
    {
      Icon: Landmark,
      color: "mint",
      value: num(indicateurs.documentees),
      title: "Communes documentées",
      hint: "Communes avec au moins une campagne de Noël ou de fin d’année, outre-mer compris.",
      lien: communes,
    },
    {
      Icon: Gift,
      color: "peach",
      value: num(indicateurs.campagnes),
      title: "Campagnes recensées",
      hint: "Une fiche par campagne, organisme et année.",
      lien: "/?affichage=liste#registre",
    },
    {
      Icon: BadgeCheck,
      color: "sky",
      value: num(indicateurs.distributions),
      title: "Distributions attestées",
      hint: "Campagnes pour lesquelles une source confirme la remise des colis.",
      lien: "/?affichage=liste&statut=distribue#registre",
    },
    {
      Icon: Coins,
      color: "sand",
      value: num(indicateurs.chiffrees),
      title: "Campagnes avec montant ou prix",
      hint: "Montants globaux ou par format, y compris les devis, plafonds et estimations.",
      lien: "/?affichage=liste&montant=1#registre",
    },
  ];
  return (
    <main id="contenu">
      <section className="hero home-hero">
        <div className="wrap hero-in">
          <div className="hero-copy">
            <span className="eyebrow"><Snowflake size={20} aria-hidden="true" />Recensement national</span>
            <h1>
              Les colis de Noël
              <br />
              <em>des aînés</em>
            </h1>
            <p>
              Votre commune offre-t-elle des colis de Noël aux aînés&nbsp;? Notre collectif recense les
              distributions attestées, les conditions d’accès et les sources.
            </p>
            <RechercheAccueil />
            <div className="hero-actions">
              <a className="hero-registre" href="/?affichage=carte#registre">
                <MapPin size={17} aria-hidden="true" /> Carte des campagnes
              </a>
              <a className="hero-registre" href="/seniors#recherche">
                <SlidersHorizontal size={17} aria-hidden="true" /> Recherche avancée
              </a>
            </div>
          </div>
        </div>
        <PaysageNoel />
      </section>
      <div className="wrap dashboard">
        <nav className="stats" aria-label="Noël et fin d’année, toutes années confondues">
          {figures.map(({ Icon, color, value, title, hint, lien }) => (
            <a
              href={lien}
              className="stat"
              key={title}
              title={hint}
            >
              <span className={"icon-tile " + color}>
                <Icon size={25} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <div>
                <strong>{value}</strong>
                <span>{title}</span>
              </div>
            </a>
          ))}
        </nav>
        <aside className="appel-collectif"><div><strong>Une commune à documenter ?</strong> Retrouvez les pièces déjà lues et cherchez ce qui manque, seul ou avec votre agent IA.</div><a className="btn green" href="/missions">Choisir une recherche</a></aside>
        <div className="register-layout" id="registre">
          <div id="registre-actif" style={{minWidth:0}}><Registre /></div>
          <aside className="side">
            <section className="panel scope national-scope" aria-labelledby="titre-couverture">
              <h2 className="eyebrow" id="titre-couverture">
                <MapPin size={15} aria-hidden="true" /> Couverture nationale
              </h2>
              <strong className="coverage-rate">{indicateurs.taux}</strong>
              <progress
                aria-label="Communes avec au moins une campagne documentée"
                max={indicateurs.communes}
                value={indicateurs.documentees}
              />
              <p>
                <strong>{num(indicateurs.documentees)} communes sur {num(indicateurs.communes)}</strong>{" "}
                ont au moins une campagne documentée, toutes années confondues.
              </p>
              <p>Une commune sans fiche peut aussi distribuer des colis de Noël.</p>
              <a className="txt-btn" href="/?statut=distribue&affichage=liste#registre">Voir les distributions de Noël attestées</a>
              <a className="txt-btn" href="/couverture">Explorer par département et par année</a>
              <a className="txt-btn audit-side-link" href="/methode#indicateurs">
                Comment lire ces chiffres&nbsp;?
              </a>
            </section>
            <section className="panel scope national-scope" aria-labelledby="titre-tarifs">
              <h2 className="eyebrow" id="titre-tarifs"><Coins size={15} aria-hidden="true" /> Prix des colis de Noël</h2>
              <h3>Les tarifs par foyer</h3>
              <p>Les tarifs varient selon le foyer. Retrouvez <strong>{num(indicateurs.tarifs)} tarifs sur {num(indicateurs.avecTarifs)} fiches</strong>, avec le format du colis, la nature du montant et sa source.</p>
              <a className="txt-btn audit-side-link" href="/donnees/tarifs.csv" download>Télécharger les tarifs · CSV</a>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
