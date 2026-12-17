import { createHash } from "node:crypto";
import { urlPublique } from "./source-publique.mts";
import { cleDocument } from "./file-recherche.mts";

const etats = new Map([
  ["campagne", ["indice", "annonce", "prepare", "achete", "distribue", "inconnu"]],
  ["marche", ["consultation", "attribution", "execution"]],
  ["paiement", ["paye"]],
  ["verification", ["examen", "absence_partielle"]],
]);
const indications = ["budget", "commande", "devis", "valeur", "estimation", "plafond", "marche", "inconnu"];
const cle = /^[A-Za-z0-9][A-Za-z0-9_-]{0,249}$/;
const perimetres = ["commune", "collectivite", "groupement", "organisme", "non_precise"];

export function empreintePublique(valeur) {
  return createHash("sha256").update(JSON.stringify(valeur)).digest("hex").slice(0, 32);
}

function verifier(valide, champ) {
  if (!valide) throw Error("Preuve publique invalide, vérifier " + champ + ".");
}

function identifiant(valeur) {
  verifier(typeof valeur === "string" && cle.test(valeur), "l’identifiant");
  return valeur;
}

function reference(source, index) {
  let url = urlPublique(source.url);
  // Ne pas republier les liens personnalisés, de connexion ou de messagerie.
  // Une référence dont l'URL est omise reste repérable dans la fiche publique.
  if (url) {
    try {
      if (/@|(?:^|[?&#/])(?:data|key|auth|mailpoet_router|email|jwt|sig|[^/?&#=]*(?:token|signature)|password|session)=/i
        .test(decodeURIComponent(url))) url = null;
    } catch { url = null; }
  }
  const date = typeof source.date === "string" && /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(source.date)
    ? source.date : null;
  const page = source.page ?? Number(url && new URL(url).hash.match(/^#page=(\d+)$/)?.[1]);
  return {
    index, document: url ? empreintePublique(cleDocument(url)) : null, url, date,
    page: Number.isSafeInteger(page) && page > 0 ? page : null,
  };
}

function argent(m) {
  verifier(Number.isSafeInteger(m.centimes) && m.centimes >= 0 && ["HT", "TTC", null].includes(m.taxe),
    "le montant et la fiscalité");
  return { centimes: m.centimes, taxe: m.taxe };
}

function correction(c, depense, references) {
  if (c.type === "revision") return { type: c.type };
  if (c.type === "identifiant") return { type: c.type, ancien: identifiant(c.ancien) };
  verifier(c.type === "depense" && depense && Number.isSafeInteger(c.avant) && c.avant >= 0 &&
    c.avant !== depense.centimes && c.apres === depense.centimes &&
    Number.isInteger(c.source) && references[c.source]?.url, "la rectification");
  return { type: c.type, avant: c.avant, apres: c.apres, source: c.source };
}

// Ce noyau ne reçoit que des fiches relues et destinées au public. Il ne
// découvre aucune pièce et n'accorde aucun nouveau statut aux informations.
export function normaliserPreuves(prestation, fiches) {
  identifiant(prestation);
  const index = new Map();
  for (const f of fiches) {
    const { nature, annee, code, perimetre, etat } = f;
    verifier(etats.get(nature)?.includes(etat), "la nature et l’état");
    verifier(Number.isInteger(annee) && annee >= 1000 && annee <= 9999, "l’année");
    verifier(perimetres.includes(perimetre) && (code === null ? perimetre === "non_precise" :
      typeof code === "string" && /^[A-Z0-9-]{2,32}$/.test(code)), "le périmètre");
    const id = prestation + ":" + nature + ":" + identifiant(f.fiche);
    verifier(!index.has(id), "l’unicité des fiches");
    const references = f.references.map(reference);
    verifier(references.length, "les références");
    let depense = null, indication = null;
    if (f.montant?.nature === "depense") {
      verifier(nature === "campagne" || nature === "paiement", "la nature de la dépense");
      depense = argent(f.montant);
    } else if (f.montant) {
      verifier(indications.includes(f.montant.nature), "le montant indicatif");
      indication = { nature: f.montant.nature, ...argent(f.montant) };
    }
    verifier(nature !== "paiement" || depense, "le paiement");
    verifier(!depense || references.some(r => r.url), "le justificatif public de dépense");
    const paiement = f.paiement ? prestation + ":paiement:" + identifiant(f.paiement) : null;
    const corrections = (f.corrections ?? []).map(c => correction(c, depense, references));
    index.set(id, { id, fiche: f.fiche, code, annee, perimetre, nature, etat, references,
      depense, indication, paiement, corrections });
  }
  for (const ligne of index.values()) {
    if (!ligne.paiement) continue;
    const total = index.get(ligne.paiement);
    verifier(ligne.nature === "campagne" && !ligne.depense && total && ligne.annee === total.annee &&
      ligne.code === total.code && ligne.perimetre === total.perimetre, "le renvoi au paiement");
  }
  const preuves = [...index.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { version: 1, prestation, devise: "EUR", preuves };
}
