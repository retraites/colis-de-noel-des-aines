import lignes from "../public/donnees/campagnes.json";
import type { Campaign } from "./catalogue";
// Entrée spécifique à la carte et à la liste. La compilation navigateur
// retire les pièces longues, disponibles dans les dossiers et dans le CSV.
export const campaigns = lignes as unknown as Campaign[];
export const years = [...new Set(campaigns.map(c=>c.year))].sort((a,b)=>b-a);
