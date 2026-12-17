// Module intégré au démarrage des pages et des dossiers communaux.
// Aucun identifiant. Le navigateur décide seul si cette arrivée doit compter.
export function compterEntree() {
  const origine = "https://colisnoelretraites.fr";
  if (location.origin !== origine || window.top !== window ||
      ["/confidentialite.html", "/relecture.html", "/contribuer.html", "/alertes.html"].includes(location.pathname) ||
      navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true || navigator.webdriver ||
      document.referrer.startsWith(origine + "/")) return;
  const navigation = performance.getEntriesByType("navigation")[0];
  if (!navigation || navigation.type !== "navigate") return;

  function visible() {
    if (document.visibilityState !== "visible" || document.prerendering) return;
    document.removeEventListener("visibilitychange", visible);
    document.removeEventListener("prerenderingchange", visible);
    void fetch("https://colis-visites.collectif-colis-aines.workers.dev/entree", {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      cache: "no-store", mode: "cors", redirect: "error", priority: "low",
    }).catch(() => {});
  }
  document.addEventListener("visibilitychange", visible);
  document.addEventListener("prerenderingchange", visible);
  visible();
}
