import { normaliserRecherche } from "./recherche.mts";
import { mentionSenior, pisteMunicipale } from "./seniors.mts";
import { campagneNoel } from "./noel.mts";
import { urlPublique } from "./source-publique.mts";

export const anneeCourante = () => Number(new Intl.DateTimeFormat("fr-FR", {
  year: "numeric", timeZone: "Europe/Paris",
}).format(new Date()));
export function anneeAdmise(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 2004 && v <= anneeCourante();
}

// Le document doit désigner ce public. Le nom de l'organisme ne suffit pas.
export function publicDocumente(description: string) {
  return mentionSenior(normaliserRecherche(description));
}

export const precisionNoel = "Précisez le type de panier ou de colis destiné aux aînés et son lien avec Noël ou les fêtes de fin d’année.";
export function panierDeNoelDocumente(description: string) {
  // Seul le texte décrivant la campagne établit le lien avec les fêtes.
  return pisteMunicipale(normaliserRecherche(description)) &&
    campagneNoel({ family: "festif", title: "", note: description });
}

export const outilProposer = "proposer_distribution";
export const outilSuivre = "suivre_proposition";
export const outilCommune = "rechercher_commune";
export const schemaProposition = {
  type: "object",
  additionalProperties: false,
  required: ["code_insee", "annee", "organisme", "url_source", "preuve"],
  properties: {
    code_insee: { type: "string", pattern: "^(?:[0-9]{5}|2[AB][0-9]{3})$", description: "Code INSEE, à vérifier avec rechercher_commune." },
    // Au chargement d’un Worker, l’horloge peut encore indiquer 1970. Le schéma
    // est mis en cache. anneeAdmise contrôle la borne haute à chaque requête.
    annee: { type: "integer", minimum: 2004, description: "Année de la remise, de 2004 à l’année en cours à Paris. Distinguer la date de parution." },
    organisme: { type: "string", minLength: 2, maxLength: 180 },
    url_source: { type: "string", format: "uri", maxLength: 2048, description: "Lien HTTPS direct d'une source publique ouverte et relue." },
    preuve: { type: "string", minLength: 15, maxLength: 1200, description: "Nommer le panier ou colis de Noël ou de fin d’année, sa date de remise effective et son contenu s’il est connu. Préciser comment la source désigne les aînés ou retraités parmi les bénéficiaires, par exemple par un âge minimum. Si plusieurs publics sont visés, les nommer et préciser à qui correspond le décompte. Sans données personnelles." },
    repere: { type: "string", maxLength: 220, description: "Page, titre de rubrique ou date de la publication." },
    quantite: { type: ["integer", "null"], minimum: 1, maximum: 1000000, description: "Nombre exact de colis remis seulement, sinon null." },
  },
} as const;

export const schemaCommune = {
  type: "object", additionalProperties: false, required: ["nom"],
  properties: {
    nom: { type: "string", minLength: 1, maxLength: 80 },
    departement: { type: "string", minLength: 2, maxLength: 3 },
  },
} as const;
export const schemaSuivi = {
  type: "object", additionalProperties: false, required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

export const outils = [
  { name: outilCommune, title: "Rechercher une commune", description: "Trouve le code INSEE par nom et département, sans écrire. Avec le code INSEE exact dans nom, renvoie aussi les fiches du registre et les 50 derniers dépôts du compte connecté pour éviter les doublons.", inputSchema: schemaCommune, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: outilProposer, title: "Déposer une preuve de remise de paniers de Noël", description: "Dépose pour vérification une source relue attestant la remise de paniers garnis de Noël ou de fin d’année aux aînés ou retraités de 2004 à l’année en cours. Une distribution mixte doit viser explicitement ce public. Ne publie rien. N'utilise pas cet outil pour une autre occasion, une annonce, une commande ou une recherche sans résultat. Demande à l'utilisateur son accord avant l'envoi s'il ne l'a pas déjà donné.", inputSchema: schemaProposition, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: outilSuivre, title: "Suivre une proposition", description: "Affiche l'état de la proposition de l'utilisateur connecté, pas celles des autres.", inputSchema: schemaSuivi, annotations: { readOnlyHint: true, openWorldHint: false } },
];

export function objet(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
export function nombreMots(v: unknown, min: number, max: number) {
  return typeof v === "string" && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v) && v.trim().length >= min && v.length <= max;
}
export function validerProposition(raw: unknown) {
  if (!objet(raw) || Object.keys(raw).some(k => !Object.hasOwn(schemaProposition.properties,k))) return null;
  const { code_insee, annee, organisme, url_source, preuve, repere, quantite } = raw;
  if (typeof code_insee !== "string" || !/^(?:[0-9]{5}|2[AB][0-9]{3})$/.test(code_insee) ||
    !anneeAdmise(annee) ||
    !nombreMots(organisme, 2, 180) || !nombreMots(url_source, 8, 2048) || !nombreMots(preuve, 15, 1200) ||
    !publicDocumente(String(preuve)) || !panierDeNoelDocumente(String(preuve)) ||
    (repere !== undefined && !nombreMots(repere, 1, 220)) ||
    (quantite != null && (typeof quantite !== "number" || !Number.isInteger(quantite) || quantite < 1 || quantite > 1_000_000))) return null;
  const url = urlPublique(url_source);
  if (!url || url.length > 2048) return null;
  return { code: code_insee, annee, organisme: String(organisme).trim(), url,
    preuve: String(preuve).trim(), repere: typeof repere === "string" ? repere.trim() : null,
    quantite: typeof quantite === "number" ? quantite : null };
}
export function adressePourDoublon(href: string) {
  const u = new URL(href);
  for (const k of [...u.searchParams.keys()]) if (/^(utm_.+|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  // Un repère de page fait partie du justificatif, notamment pour les bulletins.
  return u.href;
}
