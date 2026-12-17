// Le code de consultation ne va jamais dans une URL, un cookie ou un stockage
// du navigateur. Les formulaires n'ont pas de champs nommés pour un envoi natif.
const service = "https://colis-contributions.collectif-colis-aines.workers.dev/api/confidentialite";
const select = s => document.querySelector(s);
const signaler = (form, texte) => { form.querySelector("[data-avis]").textContent = texte; };
const propre = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  octet => octet.toString(16).padStart(2,"0")).join("");
const date = ms => new Date(ms).toLocaleDateString("fr-FR");
let code, envoye = false, actif = false;
let generation = 0;
const formes = "[data-demande], [data-consulter]";

async function transmettre(data) {
  const reponse = await fetch(service, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data), mode:"cors", credentials:"omit", cache:"no-store",
    redirect:"error", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(20000),
  });
  if (reponse.status === 404) throw Error("introuvable");
  if (reponse.status === 429) throw Error("attente");
  if (reponse.status === 400) throw Error("invalide");
  if (reponse.status === 409) throw Error("conflit");
  if (!reponse.ok) throw Error();
  return reponse.json();
}
function actualiser() {
  for (const form of document.querySelectorAll(formes)) {
    const bouton = form.querySelector("button[type=submit]");
    const bloque = !actif || (form.hasAttribute("data-demande") && envoye) || form.hasAttribute("aria-busy");
    if (bouton.disabled !== bloque) bouton.disabled = bloque;
  }
}
function effacer() {
  generation++;
  code = undefined;
  envoye = false;
  for (const form of document.querySelectorAll(formes)) {
    form.reset();
    form.removeAttribute("aria-busy");
    signaler(form, "");
  }
  select("#droit-code").value = "";
  select("#droit-recu").hidden = true;
  select("[data-copie-code]").textContent = "";
  actualiser();
}
document.addEventListener("reset", event => {
  if (event.target.matches?.("[data-consulter]")) {
    select("#droit-reponse").textContent = "";
    select("[data-consulter] button[type=reset]").hidden = true;
    signaler(event.target, "");
  }
});
document.addEventListener("submit", async event => {
  const form = event.target;
  if (!form.matches?.(formes)) return;
  event.preventDefault();
  const depot = form.hasAttribute("data-demande");
  if (!actif || (depot && envoye) || form.hasAttribute("aria-busy")) return;
  const numero = generation;
  const secret = depot ? (code ||= propre()) : select("#droit-secret").value.trim().toLowerCase();
  const donnees = depot ? {action:"deposer", secret, motif:select("#droit-motif").value,
    message:select("#droit-message").value.trim()} : {action:"consulter",secret};
  form.setAttribute("aria-busy","true");
  actualiser();
  if (!depot) {
    select("#droit-reponse").textContent = "";
    select("#droit-secret").value = "";
    select("[data-consulter] button[type=reset]").hidden = true;
  }
  signaler(form, "Demande en cours…");
  try {
    const r = await transmettre(donnees);
    if (numero !== generation) return;
    if (depot) {
      if (r.ok !== true) throw Error();
      envoye = true;
      form.reset();
      signaler(form, "Demande reçue. Gardez votre code privé avant de quitter cette page.");
      select("#droit-code").value = secret;
      select("#droit-recu").hidden = false;
      select("#droit-code").focus();
    } else {
      if (!Number.isFinite(r.cree) || (r.reponse !== null && (typeof r.reponse !== "string" || !Number.isFinite(r.expiration)))) throw Error();
      signaler(form, "Demande du " + date(r.cree) + (r.reponse === null ? " en attente de réponse." :
        ". Réponse disponible jusqu’au " + date(r.expiration) + "."));
      select("#droit-reponse").textContent = r.reponse || "";
      select("[data-consulter] button[type=reset]").hidden = false;
    }
  } catch (e) {
    if (numero !== generation) return;
    const erreurs = {
      introuvable:"Demande introuvable ou code expiré.",
      attente:"Le service est très sollicité. Réessayez plus tard.",
      conflit:"Code déjà utilisé. Vérifiez la réponse à la première demande avec le code affiché.",
      invalide:depot ? "Vérifiez la longueur du texte et retirez les liens, coordonnées et clés secrètes." : "Code invalide.",
    };
    signaler(form, erreurs[e.message] || (depot ? "Envoi non confirmé. Gardez le code ci-dessous pour vérifier la réception avant de réessayer." :
      "Consultation impossible. Réessayez en ligne dans un instant."));
    if (depot && (!erreurs[e.message] || e.message === "conflit")) {
      select("#droit-code").value = secret;
      select("#droit-recu").hidden = false;
    }
  } finally {
    form.removeAttribute("aria-busy");
    actualiser();
  }
});
document.addEventListener("click", async event => {
  if (!event.target.closest?.("[data-copier-code]")) return;
  const champ = select("#droit-code");
  try {
    await navigator.clipboard.writeText(champ.value);
    select("[data-copie-code]").textContent = " Code copié.";
  } catch {
    champ.select();
    select("[data-copie-code]").textContent = " Copiez le code sélectionné.";
  }
});
window.addEventListener("pagehide",effacer);
new MutationObserver(actualiser).observe(document.querySelector("#panier"),{childList:true,subtree:true});
// Un export local du registre n'envoie aucune correspondance en production.
actif = location.origin === "https://colisnoelretraites.fr" && !!globalThis.crypto?.getRandomValues;
actualiser();
if (!actif) for (const form of document.querySelectorAll(formes)) {
  signaler(form, "Ce service est disponible sur le site officiel sécurisé colisnoelretraites.fr.");
}
