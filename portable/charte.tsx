import { attribution, exclusions, officielle, perimetre } from "./licence.mjs";

export default function Charte() {
  const section = "panel method-section";
  return <main className="wrap sub-main" id="contenu" style={{maxWidth:"56rem", overflowWrap:"anywhere"}}>
    <a className="crumb" href="/">Retour à la carte</a>
    <div className="sub-title">
      <span className="eyebrow rule">Collectif citoyen indépendant</span>
      <h1>Charte <em>éditoriale</em></h1>
      <p>Nous documentons les colis de Noël destinés aux aînés, commune par commune. Chaque chiffre doit pouvoir être vérifié à partir d’une source publique.</p>
    </div>
    <nav className="action-row" aria-label="Dans la charte" style={{marginBottom:"1.4rem"}}>
      <a className="btn green" href="#contester">Contester une donnée</a>
      <a className="btn light" href="#licence">Réutiliser les données</a>
    </nav>
    <section className={section}>
      <h2>Ce que nous publions</h2>
      <p>Nous appliquons les mêmes critères à toutes les collectivités. Le registre reste incomplet. Une fiche absente ou un montant inconnu ne permettent de conclure ni à une absence de distribution ni à une dépense nulle.</p>
      <ul>
        <li><strong>Un indice en marron.</strong> Une annonce, un article ou une publication associative datée peut suffire si la commune, le Noël concerné et les colis destinés aux aînés sont identifiables.</li>
        <li><strong>Une remise attestée en vert.</strong> Une pièce confirme la distribution. Nous distinguons le nombre de colis remis du nombre de bénéficiaires et des quantités commandées.</li>
        <li><strong>Une dépense justifiée.</strong> Nous distinguons le montant payé d’un budget, d’une commande ou d’un plafond de marché. Un prix unitaire ou un total annuel de CCAS ne suffit pas à établir le paiement des colis.</li>
      </ul>
      <h3>Comment vérifions-nous les sources ?</h3>
      <p>Dot, l’assistant d’intelligence artificielle du collectif, aide à trouver et à relire les pièces publiques. Les contrôles portent notamment sur la collectivité, l’année, les bénéficiaires, la nature des montants et les doublons. Une donnée vérifiée peut être publiée automatiquement. Une incertitude reste signalée ou en attente de vérification. <a href="/methode">Consulter la méthode</a></p>
    </section>
    <section className={section} id="contester">
      <h2>Contester une donnée</h2>
      <p>Une annonce a été prise pour une remise, un montant concerne plusieurs années ou une autre commune porte le même nom&nbsp;? Vous pouvez proposer une correction sans compte.</p>
      <ol>
        <li>Repérez la fiche et l’année concernées. Depuis une fiche, choisissez « Soumettre une source », puis « Signaler une erreur » pour garder sa référence.</li>
        <li>Collez le lien direct du document public qui permet de vérifier la correction. Si vous partez du formulaire ci-dessous, sélectionnez aussi la commune.</li>
        <li>Dans « Page ou remarque », indiquez si possible la page, la donnée contestée et ce que la pièce établit. Transmettez la demande et conservez la référence affichée.</li>
      </ol>
      <h3>Après le signalement</h3>
      <p>Les remarques restent privées. La relecture automatisée reçoit le signal de correction et les références utiles pour examiner la pièce. L’envoi ne modifie pas directement la fiche. Si les preuves se contredisent, la correction attend une vérification complémentaire.</p>
      <p>Pour rectifier automatiquement une dépense communale déjà attestée à Noël 2025, il faut une nouvelle pièce officielle et deux avis concordants. La fiche de départ doit être inchangée. La correction conserve la trace du montant antérieur.</p>
      <p><a className="btn green" href="/contribuer?correction=1">Signaler une erreur</a></p>
      <p>Ne transmettez ni coordonnées personnelles ni liste de bénéficiaires. Pour toute demande concernant vos données personnelles, utilisez le <a href="/confidentialite#demande">formulaire confidentiel</a>.</p>
    </section>
    <section className={section} id="licence">
      <h2>Réutiliser les données</h2>
      <p>{perimetre} Vous pouvez les copier, les adapter et les diffuser, y compris pour un usage commercial, en citant la source et la date de dernière mise à jour des informations réutilisées.</p>
      <p>{exclusions}</p>
      <h3>Exemple de mention pour cette édition</h3>
      <p>{attribution}</p>
      <p>Si vous reprenez une autre édition, utilisez sa date de mise à jour. Conservez les références des producteurs d’origine. La citation du collectif n’implique aucune approbation de votre publication.</p>
      <p><a href="/export">Accéder aux fichiers</a> · <a href="/donnees/licence.txt" download>Télécharger la notice (TXT)</a> · <a href={officielle} rel="noreferrer">Lire la Licence Ouverte 2.0 sur data.gouv.fr</a></p>
    </section>
  </main>;
}
