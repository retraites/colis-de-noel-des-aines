// Valeurs complétées une fois les pages et les fragments publics rendus.
const edition = "__EDITION_PWA__";
const modulesPublics = /* MODULES_PUBLICS */ [];
const empreintes = /* EMPREINTES_LOTS */ {};
/* NOM_FRAGMENT */

const racine = self.registration.scope;
const prefixe = "colis-noel:" + racine + ":";
const pages = prefixe + edition + ":pages";
const dossiers = prefixe + edition + ":dossiers";
const choix = prefixe + "choix";
const accueil = "index.html";
const secours = "hors-ligne.html";
const communs = [accueil, secours, "commune.html", "fiche.html", "marche.html",
  "visuels/carte-mobile.webp", "visuels/carte-moyenne.webp", "visuels/carte-large.webp",
  "favicon.svg", "app.webmanifest", "pwa.js", "visuels/noel-mobile.avif", "visuels/noel-large.avif"];
const ressources = new Set([...communs, ...modulesPublics]);
const adresse = nom => new URL(nom, racine).href;
const maxDossiers = 24;
const maxOctets = 1024 * 1024;

async function autorise() {
  try {
    const valeur = await caches.match(adresse("etat-lecture"), {cacheName:choix});
    return !!valeur && await valeur.text() === "oui";
  } catch {
    return false;
  }
}

function publicUniquement(r) {
  return r.status === 200 && !r.redirected && r.type !== "opaque" &&
    !/\b(private|no-store)\b/i.test(r.headers.get("Cache-Control") || "") &&
    !/(?:\*|authorization|cookie)/i.test(r.headers.get("Vary") || "");
}

async function installer() {
  const cache = await caches.open(pages);
  await Promise.all(communs.map(async nom => {
    const url = adresse(nom);
    const r = await fetch(url, {credentials:"omit", cache:"no-cache", redirect:"error", priority:"low"});
    if (!publicUniquement(r)) throw Error("Page publique indisponible");
    await cache.put(url, r);
  }));
  await self.skipWaiting();
}

self.addEventListener("install", e => e.waitUntil(installer()));

// Entre deux éditions, vérifier les octets déjà sur cet appareil. Un lot
// corrigé, retiré ou illisible disparaît sans aucun téléchargement de dossier.
async function reprendreLots(ancien) {
  const cache = await caches.open(ancien);
  const cles = (await cache.keys()).slice(-maxDossiers);
  await Promise.all(cles.map(async cle => {
    const url = cle.url;
    if (!url.startsWith(racine)) return;
    const nom = url.slice(racine.length);
    const m = /^fiches\/(annuel|commune|fiche|marche)-(\d{1,3})\.json$/.exec(nom);
    const attendu = m && empreintes[m[1]]?.[Number(m[2])];
    if (!attendu) return;
    const r = await caches.match(url, {cacheName:ancien});
    if (!r || !publicUniquement(r)) return;
    const corps = await r.arrayBuffer();
    if (corps.byteLength > maxOctets) return;
    const hash = await crypto.subtle.digest("SHA-256", corps);
    if (btoa(String.fromCharCode(...new Uint8Array(hash, 0, 16))) === attendu) {
      await memoriser(nom, new Response(corps, {headers:{"Content-Type":"application/json"}}));
    }
  }));
}

self.addEventListener("activate", e => e.waitUntil((async () => {
  const anciens = (await caches.keys()).filter(k => k.startsWith(prefixe) && k !== pages && k !== dossiers && k !== choix);
  const lots = anciens.filter(k => k.endsWith(":dossiers"));
  if (await autorise()) await Promise.all(lots.map(nom => reprendreLots(nom).catch(() => {})));
  await Promise.all(anciens.map(k => caches.delete(k)));
  await self.clients.claim();
})()));

// Uniquement les routes statiques publiques. Le cache ne reçoit ni les URL
// complètes des consultations, ni leurs en-têtes, ni leurs paramètres.
function route(url) {
  if (!url.href.startsWith(racine)) return null;
  const nom = url.pathname.slice(new URL(racine).pathname.length) || accueil;
  const communeLocale = nom.match(/^commune-(\d{5}|2[AB]\d{3})\.html$/);
  if(communeLocale) {
    if(url.search && !/^\?annee=20\d\d$/.test(url.search)) return null;
    const alias = new URL("commune.html",racine);
    alias.searchParams.set("code",communeLocale[1]);
    if(url.search)alias.searchParams.set("annee",url.searchParams.get("annee"));
    return route(alias);
  }
  if (!url.search && (ressources.has(nom) || /^fiches\/(?:annuel|commune|fiche|marche)-[0-9]{1,3}\.json$/.test(nom))) {
    return {nom};
  }
  if (!["commune.html", "fiche.html", "marche.html"].includes(nom)) return null;
  const q = url.searchParams;
  const commune = nom === "commune.html";
  const an = commune && q.get("annee");
  const code = q.get(commune ? "code" : "id");
  if (!code || q.size !== (an ? 2 : 1) || (an && !/^20\d{2}$/.test(an))) return null;
  if (commune ? !/^(?:\d{5}|2[AB]\d{3}|(?:CIAS|EPCI|CD|CT)-[0-9A-Z]{2,12})$/.test(code)
              : !/^[a-zA-Z0-9_-]{1,250}$/.test(code)) return null;
  const id = an ? code + "_" + an : code;
  const fragment = fichierFragment(an ? "annuel" : nom.slice(0, -5), id);
  return fragment && {nom, id, fragment:"fiches/" + fragment};
}

// Les fragments sont des lots publics. Ne garder que les derniers lots lus,
// avec leur taille décompressée et une borne stricte même en cas d'accès concurrents.
let file = Promise.resolve();
function memoriser(nom, reponse) {
  if (!publicUniquement(reponse) || !/^application\/json\b/i.test(reponse.headers.get("Content-Type") || "")) return;
  file = file.then(async () => {
    const corps = await reponse.arrayBuffer();
    if (corps.byteLength > maxOctets || !await autorise()) return;
    const cache = await caches.open(dossiers);
    const cle = adresse(nom);
    await cache.delete(cle);
    const liste = await cache.keys();
    for (const ancienne of liste.slice(0, Math.max(0, liste.length - maxDossiers + 1))) {
      await cache.delete(ancienne);
    }
    if (await autorise()) await cache.put(cle, new Response(corps, {headers:{"Content-Type":"application/json"}}));
  }).catch(() => {});
  return file;
}

self.addEventListener("message", e => {
  if (e.data !== "dossier-consulte" || !e.source?.url) return;
  const lien = route(new URL(e.source.url));
  if (!lien?.fragment) return;
  e.waitUntil((async () => {
    if (!await autorise()) return;
    const url = adresse(lien.fragment);
    if (await caches.match(url, {cacheName:dossiers})) return;
    const copie = await fetch(url, {credentials:"omit", redirect:"error", priority:"low", cache:"no-store"});
    await memoriser(lien.fragment, copie);
  })().catch(() => {}));
});

async function consulter(e, lien) {
  const {nom, fragment, id} = lien;
  const lot = nom.startsWith("fiches/");
  // Une seule copie persistante possible d’un lot, dans le cache géré
  // par le choix explicite. Ne pas en alimenter une deuxième dans le cache HTTP.
  if (lot && !await autorise()) return fetch(e.request, {cache:"no-store"});
  const asset = nom.startsWith("assets/");
  const cle = adresse(nom);
  const copie = () => caches.match(cle, {cacheName:lot ? dossiers : pages});
  if (asset) {
    const r = await copie().catch(() => null);
    if (r) return r;
  }
  try {
    const r = await fetch(e.request, lot ? {cache:"no-store"} : undefined);
    if (lot) e.waitUntil(Promise.resolve(memoriser(nom, r.clone())));
    else if (!nom.endsWith(".html") && publicUniquement(r)) {
      const sauvegarde = r.clone();
      e.waitUntil(caches.open(pages).then(c => c.put(cle, sauvegarde)).catch(() => {}));
    }
    return r;
  } catch (erreur) {
    if (fragment) {
      // Un lot peut contenir plusieurs communes et plusieurs années.
      // Si la fiche manque, ne jamais afficher une autre ville à sa place.
      const doc = await autorise() && await caches.match(adresse(fragment), {cacheName:dossiers});
      const json = doc && await doc.json().catch(() => null);
      if (!json?.corps || !(Object.hasOwn(json.corps, id) || Object.hasOwn(json.sansFiche || {}, id))) {
        return await caches.match(adresse(secours), {cacheName:pages}) || Response.error();
      }
    }
    const r = await copie();
    if (r) return r;
    if (e.request.mode === "navigate") return await caches.match(adresse(secours), {cacheName:pages}) || Response.error();
    throw erreur;
  }
}

self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET" || r.cache === "no-store" || r.headers.has("Authorization") || r.headers.has("Range")) return;
  const lien = route(new URL(r.url));
  if (!lien) return;
  if (r.mode !== "navigate" && r.referrer?.startsWith(racine) && !route(new URL(r.referrer))) return;
  e.respondWith(consulter(e, lien));
});
