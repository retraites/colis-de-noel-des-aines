(() => {
  const mode = matchMedia("(display-mode: standalone)");
  let installee = mode.matches || navigator.standalone === true;
  let invitation, aide;
  const commande = "[data-installer]";

  function afficherEtat() {
    for (const bouton of document.querySelectorAll(commande)) {
      if (bouton.disabled === installee) continue;
      bouton.disabled = installee;
      bouton.textContent = installee ? "Application installée" : "Installer l’application";
    }
    if (installee) aide?.close();
  }
  window.addEventListener("beforeinstallprompt", event => {
    if (!document.querySelector(commande) || installee) return;
    event.preventDefault();
    invitation = event;
  });
  window.addEventListener("appinstalled", () => {
    invitation = null;
    installee = true;
    afficherEtat();
    choixLocal("automatique");
  });
  mode.addEventListener?.("change", () => {
    installee = mode.matches || navigator.standalone === true;
    afficherEtat();
    if (installee) choixLocal("automatique");
  });

  const style = document.createElement("style");
  style.textContent = `
    [data-installer]:disabled{cursor:default;text-decoration:none}
    #installer-aide{width:min(27rem,85vw);box-sizing:border-box;border:0;border-radius:1rem;
      background:#fffdf6;color:#184738;padding:clamp(1rem,5vw,2rem);font:1rem/1.55 system-ui,sans-serif}
    #installer-aide::backdrop{background:rgb(8 45 38 / .65)}
    #installer-aide h2{color:#074c3f;font:700 1.7rem/1.2 Georgia,serif;margin:0 0 1rem}
    #installer-aide button{border:0;border-radius:.5rem;padding:.75rem 1.25rem;cursor:pointer;
      background:#074c3f;color:white;font:inherit;font-weight:700}
    #installer-aide button:focus-visible{outline:3px solid #99452b;outline-offset:4px}
    #pwa-hors-ligne{margin:0;padding:.6rem 1rem;text-align:center;background:#fff1d9;color:#663814}
  `;
  document.head.append(style);
  afficherEtat();
  // Les pages interactives remplacent parfois le pied de page pré-rendu.
  if (installee && document.getElementById("panier")) {
    const observer = new MutationObserver(afficherEtat);
    observer.observe(document.getElementById("panier"), {childList:true});
  }

  function instructions() {
    if (!aide) {
      aide = document.createElement("dialog");
      aide.id = "installer-aide";
      aide.setAttribute("aria-labelledby", "installer-titre");
      aide.innerHTML = `<h2 id="installer-titre">Installer Colis de Noël</h2>
        <p><strong>iPhone ou iPad</strong><br>Dans Safari, ouvrez le menu de partage, choisissez « Sur l’écran d’accueil », puis « Ajouter ».</p>
        <p><strong>Android</strong><br>Dans le menu du navigateur, choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».</p>
        <p><strong>Ordinateur</strong><br>Dans Chrome ou Edge, cherchez l’icône d’installation dans la barre d’adresse. Dans Safari sur Mac, ouvrez « Fichier », puis « Ajouter au Dock ».</p>
        <p>Si cette option manque, vous pouvez ajouter le site à vos favoris.</p>
        <form method="dialog"><button autofocus>Fermer</button></form>`;
      document.body.append(aide);
    }
    aide.showModal();
  }
  document.addEventListener("click", async event => {
    if (event.target.closest?.(activerLocal)) return choixLocal("oui");
    if (event.target.closest?.(effacerLocal)) return choixLocal("non");
    if (!event.target.closest?.(commande) || installee) return;
    const demande = invitation;
    invitation = null;
    if (!demande) return instructions();
    try {
      await demande.prompt();
      if ((await demande.userChoice)?.outcome === "accepted") {
        installee = true;
        afficherEtat();
      }
    } catch {
      instructions();
    }
  });

  function connexion() {
    const message = document.getElementById("pwa-hors-ligne");
    if (navigator.onLine) return message?.remove();
    if (message) return;
    const bandeau = document.createElement("p");
    bandeau.id = "pwa-hors-ligne";
    bandeau.setAttribute("role", "status");
    bandeau.textContent = "Hors connexion. Les données affichées peuvent dater de votre dernière visite.";
    document.body.prepend(bandeau);
  }
  window.addEventListener("offline", connexion);
  window.addEventListener("online", connexion);
  connexion();

  const disponible = window.isSecureContext && "serviceWorker" in navigator && "caches" in window;
  const activerLocal = "[data-activer-local]";
  const effacerLocal = "[data-effacer-local]";
  let actionLocale = Promise.resolve();

  function etatLocal(message, actif, refuse) {
    const zone = document.querySelector("[data-etat-local]");
    if (zone) zone.textContent = message;
    const accepter = document.querySelector(activerLocal);
    const retirer = document.querySelector(effacerLocal);
    if (accepter) accepter.disabled = !disponible || actif;
    if (retirer) retirer.disabled = !disponible || refuse;
  }

  // Le choix est partagé avec le worker, sans identifiant ni date, et
  // cloisonné par préfixe pour les sites hébergés sur la même origine.
  async function appliquerChoix(action) {
    if (!disponible) return etatLocal("Le mode hors ligne est indisponible dans ce navigateur.");
    const base = new URL("./", location.href);
    const prefixe = "colis-noel:" + base.href + ":";
    const nom = prefixe + "choix";
    const cle = new URL("etat-lecture", base).href;
    const etat = await caches.match(cle, {cacheName:nom});
    let valeur = etat && await etat.text();
    if (action === "automatique") action = etat ? null : "oui";
    if (action) {
      const choix = await caches.open(nom);
      await choix.put(cle, new Response(action));
      valeur = action;
    }
    if (action === "non") {
      const lots = (await caches.keys()).filter(k => k.startsWith(prefixe) && k.endsWith(":dossiers"));
      await Promise.all(lots.map(k => caches.delete(k)));
      etatLocal("Lecture hors ligne désactivée. Les copies des dossiers ont été effacées de ce navigateur.", false, true);
    } else if (valeur === "oui") {
      etatLocal("Lecture hors ligne activée. Les prochains dossiers consultés seront conservés sur cet appareil.", true, false);
    } else {
      etatLocal("Lecture hors ligne des dossiers désactivée.", false, valeur === "non");
    }
  }

  function choixLocal(action) {
    actionLocale = actionLocale.then(() => appliquerChoix(action)).catch(() => {
      etatLocal("Le navigateur ne permet pas de confirmer cette opération. Vérifiez ses réglages de stockage.", false, false);
    });
    return actionLocale;
  }
  if (installee) choixLocal("automatique");
  else if (document.querySelector("[data-etat-local]")) choixLocal(null);

  if (!disponible) return;
  const sw = navigator.serviceWorker;
  async function activer() {
    const premiereVisite = !sw.controller;
    try {
      await sw.register("./sw.js", {scope: "./", updateViaCache: "none"});
      // À la première ouverture directe d’un dossier, le fragment peut avoir
      // été demandé avant l’activation du worker. Ne transmettre aucune URL.
      if ((premiereVisite && /\/(commune|fiche|marche)\.html$/.test(location.pathname)) ||
          /\/commune-(?:\d{5}|2[AB]\d{3})\.html$/.test(location.pathname)) {
        await actionLocale;
        const inscription = await sw.ready;
        inscription.active?.postMessage("dossier-consulte");
      }
    } catch {
      // Navigation ordinaire, notamment lorsque le stockage est désactivé.
    }
  }
  if (document.readyState === "complete") activer();
  else window.addEventListener("load", activer, {once:true});
})();
