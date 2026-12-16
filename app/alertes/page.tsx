import { ListeAlertes } from "../../interface/alertes";

export const metadata = { title: "Mes alertes par commune" };

export default function Page() {
  return <main className="wrap sub-main page-alertes" id="contenu">
    <div className="crumbs"><a href="/">Accueil</a> / Mes alertes</div>
    <div className="sub-title">
      <span className="eyebrow rule">Suivi des communes</span>
      <h1>Mes <em>alertes.</em></h1>
      <p>La cloche du site signale les nouvelles fiches publiées après votre abonnement, y compris les archives.
        Choisissez une commune sans créer de compte. Les alertes restent sur cet appareil.</p>
    </div>
    <ListeAlertes />
  </main>;
}
