import type { Commune } from "./catalogue";
import {
  libellesEtat,
  etatCommune,
  pageCommune,
  preuvesCommune,
} from "./couverture";
import { etatEnquete, etatsEnquete, piecesAssociees } from "./enquete";
import type { DecisionEnquete } from "./enquete";
import { sourcesEnquete, fonds } from "./enquetes-sources";

export function dossierAnnuel(
  c: Commune,
  annee: number,
  decisions: Map<string, DecisionEnquete>,
) {
  const [code, nom, dept] = c;
  const { lectures, passages, aLire } = sourcesEnquete(code, annee),
    anneeTexte = String(annee);
  const [campagnes, remises, marches] = preuvesCommune(code, anneeTexte);
  const titres = passages.reduce((s, p) => s + p.examines, 0),
    candidats = passages.reduce((s, p) => s + p.candidats, 0);
  const derniere = decisions.get(code);
  const etat = etatEnquete(
    derniere,
    !!(titres || lectures.length || marches || campagnes),
    remises > 0,
  );
  const absenceLimitee =
    lectures.some((l) => l.absencePartielle) ||
    derniere?.action === "absence_partielle";
  return {
    code,
    nom,
    dept,
    etat,
    piece: etatCommune(code, anneeTexte),
    campagnes,
    remises,
    marches,
    titres,
    candidats,
    lectures,
    passages,
    aLire,
    absenceLimitee,
    derniere,
  };
}
export type Dossier = ReturnType<typeof dossierAnnuel>;
export const champsEnquete = [
  "annee",
  "code_insee",
  "commune",
  "departement_ou_collectivite",
  "etat_enquete",
  "preuve_campagne_ou_marche",
  "fiches_campagne",
  "dont_remises",
  "notices_ou_lots",
  "intitules_parcourus",
  "correspondances_avant_verification",
  "constats_sur_pieces",
  "absence_limitee_documentee",
  "dernier_acte_editorial",
  "nombre_annuel_remis_confirme",
  "depense_annuelle_constatee_euros",
  "fiscalite",
  "cout_moyen_comparable_euros",
  "sources_des_constats",
  "fonds_parcourus",
  "piece_editoriale",
  "dossier",
  "actes_en_attente_de_lecture",
  "liens_des_actes_en_attente",
];
export function exportEnquete(d: Dossier, annee: number, disponible: boolean) {
  const fin =
    d.etat === "inventaire" || d.etat === "absence" ? d.derniere : null;
  return [
    annee,
    d.code,
    d.nom,
    d.dept,
    disponible ? etatsEnquete[d.etat] : "Décisions indisponibles",
    libellesEtat[d.piece],
    d.campagnes,
    d.remises,
    d.marches,
    d.titres,
    d.candidats,
    d.lectures.length,
    d.absenceLimitee ? "oui" : "",
    d.derniere?.action,
    fin?.colis,
    fin?.centimes != null ? fin.centimes / 100 : null,
    fin?.fiscalite,
    fin?.comparable && fin.colis && fin.centimes != null
      ? Math.round(fin.centimes / fin.colis) / 100
      : null,
    d.lectures.map((l) => l.source.url).join(" | "),
    Array.from(
      new Set(d.passages.map((p) => fonds[p.sourceKey]?.url).filter(Boolean)),
    ).join(" | "),
    d.derniere
      ? [d.derniere.url, ...piecesAssociees(d.derniere).map((p) => p.url)].join(
          " | ",
        )
      : null,
    pageCommune(d.code, String(annee)) + "#enquete",
    d.aLire.length,
    d.aLire.map((p) => p.url).join(" | "),
  ];
}
