import pieces from "../public/donnees/collecte/file-documentaire.json";
import { campaigns, ficheLink } from "./catalogue";
import { rapprocherFile } from "./file-recherche.mjs";
import { classerPistes } from "./seniors.mjs";

type PieceIndexee = {
  url: string;
  titre: string;
  editeur: string;
  annee: number | null;
  code: string | null;
  commune: string | null;
  canal: string;
  plateforme?: string | null;
  lecture?: string | null;
  reference?: string | null;
  statut: string;
  motif: string | null;
  documents: string[];
  complements?: { url: string; title: string }[];
  rattachement: string;
  signalExtrait?: boolean;
  indiceRemise?: boolean;
};

const liens = new Set(campaigns.map(c => ficheLink(c)));
const rapprochee = rapprocherFile(pieces as PieceIndexee[], campaigns);
// Une pièce citée peut avoir un titre générique. Seule sa fiche publiée
// établit alors le public concerné. Les pistes sans fiche exigent un indice.
export const file = classerPistes(rapprochee, campaigns)
  .map(p => ({
    ...p,
    documents: p.documents.filter(url => liens.has(url)),
    indiceSenior: p.seniors,
    nouvelExercice: Boolean(p.code && p.annee && p.manque),
  }))
  .filter(p => p.statut === "cite"
    ? p.documents.length > 0
    : p.seniors && (p.statut === "a_lire" || p.statut === "a_recouper"));
export const piecesCitees = file.filter(p => p.statut === "cite");
export const pistesSeniors = file.filter(p => p.statut !== "cite").sort(
  (a, b) => a.priorite - b.priorite || (b.annee || 0) - (a.annee || 0),
);
