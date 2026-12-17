import edition from "../data/edition.json" with { type: "json" };
import { site } from "./reseaux.mjs";

export const officielle = "https://www.data.gouv.fr/pages/legal/licences/etalab-2-0";
export const perimetre = "Le collectif applique la Licence Ouverte 2.0 aux seules données du registre qu’il est habilité à placer sous cette licence.";
export const exclusions = "Cette licence ne cède aucun droit sur les documents sources, les marques, les visuels ou le code du site. Les données de tiers restent soumises aux conditions de leurs producteurs.";
export const attribution = "Collectif « Les colis de Noël des aînés » · " + site + " · Mise à jour du catalogue du " + edition.date;

// Une date par édition, commune à la charte et à la notice jointe aux exports.
export const noticeLicence = [
  "Les colis de Noël des aînés — Licence Ouverte 2.0",
  perimetre + "\n" + exclusions,
  "Vous pouvez copier, adapter et redistribuer les données couvertes, y compris à des fins commerciales. Mentionnez la source et la date de dernière mise à jour des informations réutilisées.",
  "Exemple d’attribution pour cette édition du catalogue\n" + attribution,
  "Si vous utilisez une autre version, reportez sa propre date de mise à jour. Pour les données de tiers, conservez leurs références et leurs dates. Évitez toute confusion sur la provenance des chiffres ou sur un éventuel soutien du collectif.",
  "Texte officiel de la Licence Ouverte 2.0\n" + officielle,
  "Charte et corrections\n" + site + "charte.html",
].join("\n\n") + "\n";
