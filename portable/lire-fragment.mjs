// Les noms de fichiers ne contiennent jamais de texte reçu dans l'URL.
const lots = { fiche:300, marche:36, commune:160, annuel:320 };

export function fichierFragment(page,id) {
  if (!Object.hasOwn(lots,page) || typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,250}$/.test(id)) return null;
  let hash = 2166136261;
  for (let i=0; i<id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i),16777619);
  hash = Math.imul(hash ^ (hash >>> 16),0x85ebca6b);
  return page + "-" + ((hash ^ (hash >>> 13)) >>> 0) % lots[page] + ".json";
}

// Le HTML provient exclusivement du rendu React publié avec le site. Refuser
// les éléments actifs inattendus et les liens extérieurs à la liste admise.
export function contenuValide(html) {
  return html.startsWith('<a href="#contenu"') && html.endsWith("</footer>") &&
    html.includes('id="contenu"') && html.includes("<header") &&
    !/<(?:script|iframe|frame|object|embed|base|meta|style|link|foreignObject|animate|set)\b|<[^>]*\s(?:on[a-z]+|srcdoc|formaction|action|srcset)\s*=|<[^>]*\s(?:href|src)\s*=(?!"(?:\.\/|#|https?:\/\/))/i.test(html);
}

// Une page rangée alterne ses propres textes et des renvois, position puis longueur,
// vers le balisage commun à son lot.
export function recomposer(commun,morceaux) {
  let html = "";
  for (let i=0; i<morceaux.length; i++) {
    const m = morceaux[i];
    html += typeof m==="string" ? m : commun.slice(m,m+morceaux[++i]);
  }
  return html;
}

// Les communes sans fiche partagent un modèle. Le lot ne garde que ce qui les distingue.
export const remplir = (modele,valeurs) => modele.replace(/\{(\d)\}/g,(_,n)=>valeurs[n]);

export async function lireFragment(page,query) {
  if (!Object.hasOwn(lots,page) || query.getAll("annee").length>1) return null;
  const ids = query.getAll(page==="commune" ? "code" : "id");
  if (ids.length!==1) return null;
  const annee=page==="commune" && query.get("annee");
  if (annee && !/^\d{4}$/.test(annee))return null;
  const id = annee ? ids[0]+"_"+annee : ids[0];
  const nom = fichierFragment(annee?"annuel":page,id);
  if (!nom) return null;
  // Avant la prise en charge par le worker, ne pas laisser de seconde
  // copie dans le cache HTTP. Le lecteur hors ligne applique ensuite le choix local.
  let cache = "no-store";
  try { if (globalThis.navigator?.serviceWorker?.controller) cache = "default"; } catch {}
  try {
    const reponse = await fetch("./fiches/" + nom, { mode:"same-origin", credentials:"omit", redirect:"error", cache });
    if (!reponse.ok) return null;
    const {debut,fin,commun,corps,modele,sansFiche} = await reponse.json();
    if (typeof debut!=="string" || typeof fin!=="string" || typeof commun!=="string" || !corps) return null;
    const contenu = Object.hasOwn(corps,id) ? Array.isArray(corps[id]) && recomposer(commun,corps[id]) :
      typeof modele==="string" && sansFiche && Object.hasOwn(sansFiche,id) && remplir(modele,sansFiche[id]);
    if (!contenu) return null;
    const html = debut + contenu + fin;
    return contenuValide(html) ? html : null;
  } catch {
    // Une édition partielle ou une coupure laisse le rendu React prendre le relais.
    return null;
  }
}
