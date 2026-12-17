export default function Confidentialite() {
  const section = "panel method-section";
  return <main className="wrap sub-main vie-privee" id="contenu">
    <div className="sub-title">
      <span className="eyebrow rule">Vos données</span>
      <h1>Mentions légales <em>et confidentialité.</em></h1>
      <p>Vous pouvez lire le registre et contribuer sans créer de compte. Vous pouvez aussi nous écrire sans donner votre nom ni votre adresse électronique.</p>
    </div>
    <nav className="action-row" aria-label="Confidentialité">
      <a className="btn green" href="#demande">Exercer mes droits</a>
      <a className="btn light" href="#suivre">Lire une réponse</a>
      <a className="btn light" href="#appareil">Gérer le mode hors ligne</a>
    </nav>
    <section className={section}>
      <h2>Qui tient ce site ?</h2>
      <p>Le collectif bénévole « Les colis de Noël des aînés » édite ce registre à titre non professionnel. Il s’agit d’un collectif informel, sans association déclarée. Les bénévoles qui décident ensemble des usages et des moyens de traitement ont pour point de contact commun le <a href="#demande">formulaire confidentiel</a>. Les administrateurs y traitent les demandes de droits.</p>
      <p>GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis, héberge le site sur GitHub Pages et les dépôts. Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis, assure les services DNS, la réception et le stockage des formulaires et le comptage des visites.</p>
      <p>Pour une correction documentaire, utilisez <a href="/contribuer?correction=1">Signaler une erreur</a>. Pour un signalement personnel, utilisez le canal confidentiel ci-dessous. Le droit de réponse prévu par <a href="https://www.legifrance.gouv.fr/loda/article_lc/LEGIARTI000049568614/" rel="noreferrer">l’article 1-1 de la loi sur la confiance dans l’économie numérique</a> peut s’exercer auprès de l’hébergeur qui transmet la demande.</p>
    </section>
    <section className={section} id="contributions">
      <h2>Quelles informations utilisons-nous ?</h2>
      <p>Le collectif s’appuie sur son intérêt légitime à documenter les dépenses publiques, vérifier les sources, organiser les recherches et protéger le service contre les abus. Les informations recherchées portent sur les collectivités et leurs dépenses. Ne transmettez aucune liste de bénéficiaires, donnée de santé, pièce d’identité ou coordonnée personnelle.</p>
      <h3>Navigation et partage</h3>
      <p>Les prestataires techniques traitent des données de connexion. <a href="https://docs.github.com/fr/pages/getting-started-with-github-pages/what-is-github-pages" rel="noreferrer">GitHub</a> indique enregistrer l’adresse IP des visiteurs pour la sécurité de Pages. Le formulaire de contribution ne l’inscrit pas dans sa base. Le site n’intègre ni publicité ni bouton de suivi social. Les images de partage sont produites sur votre appareil. Le destinataire ou l’application que vous choisissez peut recevoir le lien, le texte ou l’image que vous partagez.</p>
      <h3 id="frequentation">Comment comptons-nous les visites ?</h3>
      <p>Pour connaître la fréquentation du registre, le collectif estime le nombre d’arrivées par jour, à l’heure de Paris. Une même personne peut compter plusieurs fois. Le navigateur écarte les liens internes qu’il reconnaît, les rechargements et les retours dans l’historique. Il effectue ces vérifications sur votre appareil. Les pages de contribution, de relecture, de confidentialité et d’alertes sont exclues.</p>
      <p>Sur les autres pages, le navigateur peut envoyer une requête vide au compteur Cloudflare. Elle ne contient ni adresse de page consultée, ni site de provenance, ni commune recherchée. Le compteur ne dépose aucun cookie, ne crée aucun identifiant et n’utilise pas le stockage du navigateur. Il respecte les signaux « Do Not Track » et « Global Privacy Control » lorsqu’ils sont activés.</p>
      <p>La connexion transmet nécessairement des informations techniques à Cloudflare, notamment l’adresse IP. Notre compteur ne les enregistre pas. Sa base dédiée, située dans l’Union européenne, contient seulement la date et le total des visites pour les 90 derniers jours. Les administrateurs du collectif peuvent consulter ces totaux dans un tableau privé. Ils ne sont reliés ni aux contributions ni aux demandes de droits.</p>
      <h3>Contributions et vérification</h3>
      <p>Contribuer est facultatif. Pour retrouver une pièce, nous avons besoin du document public et de la commune ou de la fiche concernée. L’année, l’organisme et les précisions éventuellement fournis, la date de réception, un numéro de dossier, des empreintes de dédoublonnage et les décisions sont conservés dans la base privée sur Cloudflare. Les relecteurs habilités ont accès aux dossiers.</p>
      <p>Une sélection de liens, références de dossiers et repères documentaires peut rejoindre un dépôt GitHub privé. Les remarques libres du formulaire restent dans la base. Seul un signal de correction peut en être extrait. Dot, l’assistant d’OpenAI, aide à examiner des documents publics. Les contrôles peuvent entraîner la publication automatique d’un fait et de sa source. Ils ne servent pas à évaluer une personne ou à déterminer son droit à un colis.</p>
      <p>Les sources comprennent notamment les actes municipaux, marchés, publications de CCAS, bulletins et articles de presse. Elles peuvent mentionner des personnes. Le registre publie les faits utiles à la compréhension de la campagne et les références publiques. Une source extérieure reste sous la responsabilité de son éditeur.</p>
      <h3 id="agents">Participer avec un agent IA</h3>
      <p>Vous pouvez <a href="/missions#mcp">connecter un agent IA au serveur MCP</a> sans créer de compte auprès du collectif. Votre application et son fournisseur peuvent traiter et conserver vos échanges selon leurs propres règles. Cloudflare traite les informations techniques nécessaires à la connexion. L’accès sans compte ne garantit donc pas l’anonymat auprès de ces prestataires.</p>
      <p>Si vous autorisez votre agent à proposer une preuve, les informations envoyées rejoignent la même file privée que les contributions du formulaire et suivent les mêmes règles de conservation. Excluez les noms de personnes, coordonnées, documents privés et secrets de vos envois.</p>
      <p>Une réservation expire au bout de deux heures ou dès l’acceptation du dépôt. Pendant 90 jours, une clé de suivi permet uniquement de connaître l’état de la proposition correspondante. Ce suivi ne donne accès ni aux documents ni aux notes de relecture et ne permet pas de valider une proposition. Gardez les clés dans l’application, hors des liens et du texte des preuves.</p>
      <h3>Durées et destinataires</h3>
      <p>Les dossiers internes restent disponibles pendant leur vérification et tant qu’ils sont utiles pour établir la preuve, éviter un double compte ou examiner une contestation. Les champs libres d’organisme et de remarque sont supprimés par lots lors des contrôles, 90 jours après un classement ou une intégration enregistrés, ou 365 jours après réception. Une intervention de relecture dans les 90 derniers jours suspend ce nettoyage. Une indication de correction peut subsister. Les références du document et le journal des décisions sont examinés séparément. Les données documentaires publiées, leurs sources et leur historique sur GitHub ont une vocation d’archive. Une sauvegarde de la base est chiffrée hors du site. La rotation conserve 30 jours de copies et au moins deux sauvegardes. Les réservations expirent au bout de deux heures. Les pseudonymes des relecteurs et leurs décisions servent à retracer la vérification des dossiers.</p>
      <p>Des traitements peuvent avoir lieu hors de l’Espace économique européen, notamment aux États-Unis. Les prestataires indiquent les garanties applicables à leurs services, dont, selon les cas, le cadre de protection des données UE–États-Unis ou les clauses contractuelles types. Consultez les politiques de <a href="https://docs.github.com/fr/site-policy/privacy-policies/github-general-privacy-statement" rel="noreferrer">GitHub</a>, <a href="https://www.cloudflare.com/privacypolicy/" rel="noreferrer">Cloudflare</a> et <a href="https://openai.com/fr-FR/policies/eu-privacy-policy/" rel="noreferrer">OpenAI</a>. Vous pouvez demander des précisions au collectif.</p>
    </section>
    <section className={section} id="appareil">
      <h2>Sur cet appareil</h2>
      <p>Le navigateur mémorise le réglage de la neige et les communes suivies jusqu’à leur retrait ou à l’effacement des données du site. Vous pouvez gérer ces suivis dans <a href="/alertes">Mes alertes</a>. Un brouillon de contribution reste dans la session de l’onglet jusqu’à l’envoi ou à sa fermeture. Le ticket de réservation disparaît à la libération de la mission ou au prochain passage sur la page des missions après expiration.</p>
      <p>L’application garde l’accueil et des ressources publiques. Sur demande ou lors de son installation, elle peut aussi garder jusqu’à 24 lots de dossiers consultés. Un lot peut contenir plusieurs communes. Sur un appareil partagé, désactivez cette option après usage. Ce choix reste dans le navigateur. Les copies hors ligne peuvent être moins récentes que le site.</p>
      <div className="action-row">
        <button type="button" className="btn green" data-activer-local="">Activer la lecture hors ligne</button>
        <button type="button" className="btn light" data-effacer-local="">Désactiver et effacer les dossiers hors ligne</button>
      </div>
      <p role="status" data-etat-local=""></p>
    </section>
    <section className={section} id="demande">
      <h2>Exercer mes droits</h2>
      <p>Vous pouvez demander l’accès à vos données, leur rectification, leur effacement ou la limitation de leur traitement, et vous y opposer selon votre situation. Vous pouvez aussi <a href="https://www.cnil.fr/fr/adresser-une-plainte" rel="noreferrer">saisir la CNIL</a>.</p>
      <p>Pour répondre à nos obligations légales, les administrateurs traitent directement ces demandes sur Cloudflare. Elles ne passent ni par Dot ni par les tickets GitHub. Le serveur conserve le motif, le message, la date, une empreinte de votre code et la réponse. La demande reste ouverte jusqu’à la réponse. La consultation expire 90 jours après cette réponse. La suppression en base intervient au premier usage du service après cette échéance.</p>
      <p>La réponse est due en principe sous un mois. Une prolongation motivée de deux mois est possible pour les demandes complexes ou nombreuses, avec information dans le premier mois. Nous pouvons avoir besoin d’éléments supplémentaires en cas de doute raisonnable sur l’identité. Une référence de contribution seule ne prouve pas l’identité.</p>
      <form data-demande="" method="post" autoComplete="off">
        <label>Objet de la demande
          <select className="field" id="droit-motif" required defaultValue="">
            <option value="" disabled>Choisir un objet</option>
            <option value="acces">Accéder à mes données</option>
            <option value="rectification">Faire corriger mes données</option>
            <option value="effacement">Faire effacer mes données</option>
            <option value="opposition">M’opposer au traitement</option>
            <option value="limitation">Demander une limitation</option>
            <option value="autre">Autre demande de confidentialité</option>
          </select>
        </label>
        <label>Votre message
          <textarea id="droit-message" className="field" rows={4} required minLength={10} maxLength={1200} aria-describedby="aide-privee" />
        </label>
        <p id="aide-privee">Indiquez la commune, l’année et le passage concerné ou la référence du dépôt. De 10 à 1 200 caractères, sans lien, coordonnées, justificatif ni code secret.</p>
        <button className="btn green" type="submit" disabled>Envoyer au collectif</button>
        <p role="status" data-avis=""></p>
      </form>
      <div id="droit-recu" hidden>
        <label>Votre code privé de consultation<input className="field" id="droit-code" readOnly autoComplete="off" /></label>
        <p>Conservez ce code hors du site. Il permet de lire la réponse. Le collectif ne peut pas le récupérer si vous le perdez. Ne le partagez avec personne.</p>
        <button type="button" className="btn light" data-copier-code="">Copier le code</button>
        <span role="status" data-copie-code=""></span>
      </div>
    </section>
    <section className={section} id="suivre">
      <h2>Lire une réponse</h2>
      <p>Revenez ici avec votre code privé. Aucun courriel ne sera envoyé.</p>
      <form data-consulter="" method="post" autoComplete="off">
        <label>Code privé de 64 caractères
          <input type="password" id="droit-secret" className="field" required autoComplete="off" spellCheck={false} minLength={64} maxLength={64} pattern="[0-9a-fA-F]{64}" />
        </label>
        <button type="submit" className="btn green" disabled>Consulter ma réponse</button>
        <p role="status" data-avis=""></p>
        <p id="droit-reponse"></p>
        <button type="reset" className="btn light" hidden>Masquer la réponse</button>
      </form>
    </section>
  </main>;
}
