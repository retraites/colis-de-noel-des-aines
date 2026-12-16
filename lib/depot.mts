import annuaire from "../public/donnees/communes.json" with { type: "json" };
import { adressePourDoublon, anneeAdmise, nombreMots, objet, panierDeNoelDocumente, precisionNoel, publicDocumente } from "./contribution-ia.mts";
import { cleLieu } from "./seniors.mts";
import { urlPublique } from "./source-publique.mts";

type Fiche = { city: string; year: number; code: string | null; dept?: string | null };
type Commune = [string, string, string];
export const communes = annuaire as Commune[];
export const codes = new Map(communes.map(row => [row[0], row]));
export const noms = communes.map(row => [row, cleLieu(row[1])] as const);

type Depot = {
  code: string | null; commune: string; annee: number; organisme: string;
  source: string; observations: string; fiche?: string; reference?: string;
};
const champs = ["commune", "annee", "code_insee", "organisme", "source", "observations", "fiche", "reference"];
const codeInsee = /^(?:[0-9]{5}|2[AB][0-9]{3})$/;

export function validerFormulaire(raw: unknown, chercher: (id: string) => Fiche | undefined): Depot | string {
  if (!objet(raw) || Object.entries(raw).some(([k,v]) => !champs.includes(k) ||
    (k !== "annee" && (typeof v !== "string" || !nombreMots(v,0,3500))))) return "Formulaire invalide.";
  const champ = (k: string) => String(raw[k] ?? "").trim();
  const commune = champ("commune"), code = champ("code_insee").toUpperCase();
  const fiche = champ("fiche"), reference = champ("reference"), organisme = champ("organisme");
  const observations = champ("observations");
  const annee = typeof raw.annee === "string" && /^\d{4}$/.test(raw.annee) ? Number(raw.annee) : raw.annee;
  if (!anneeAdmise(annee)) return "Indiquez une année entre 2004 et l’année en cours.";
  if (!commune || commune.length > 180 || (code && !codeInsee.test(code)) ||
    organisme.length > 220 || fiche.length > 300 || !/^[a-zA-Z0-9-]{16,80}$/.test(reference))
    return "Vérifiez la commune, le code INSEE et l’organisme.";
  const source = urlPublique(raw.source);
  if (!source || source.length > 2048 || !nombreMots(raw.source,8,2048))
    return "Indiquez un lien HTTPS public de 2 048 caractères au maximum.";
  if (observations.length < 10) return "Décrivez la pièce en 10 à 3 500 caractères.";
  const base = { source, observations, reference, annee, organisme: organisme || "Organisme non précisé" };
  const dept = commune.match(/\s*\((\d{2,3}|2[AB])\)$/i);
  const nom = cleLieu(dept ? commune.slice(0,dept.index) : commune);
  const departement = dept?.[1].toUpperCase();
  if (fiche) {
    // Une ancienne commune ou un territoire intercommunal peut manquer à l'annuaire courant.
    const cible = chercher(fiche);
    if (!cible || cible.year !== annee || (cleLieu(cible.city) !== cleLieu(commune) &&
      (cleLieu(cible.city) !== nom || cible.dept !== departement)) || (code && code !== cible.code))
      return "La commune et l’année doivent correspondre à la fiche associée.";
    return { ...base, fiche, commune: cible.city, code: cible.code && codeInsee.test(cible.code) ? cible.code : null };
  }
  if (!publicDocumente(observations))
    return "Indiquez comment la source désigne les aînés ou retraités parmi les bénéficiaires, par exemple par un âge minimum.";
  if (!panierDeNoelDocumente(observations)) return precisionNoel;
  const correspondances = noms.filter(([[c,,d],n]) => (!code || c === code) &&
    (!departement || departement === d) && (n === nom || c.toLowerCase() === nom));
  if (correspondances.length !== 1)
    return "Sélectionnez la commune dans la liste pour vérifier son département et son code INSEE.";
  const [[c, ville, d]] = correspondances[0];
  return { ...base, commune: ville + " (" + d + ")", code: c };
}

export async function empreinteDepot(p: Depot) {
  // Conserver page, opération, chiffres et ponctuation. Un bulletin peut décrire plusieurs remises.
  const norm = (s: string) => s.normalize("NFC").toLocaleLowerCase("fr").trim().replace(/\s+/g," ");
  const cle = [p.code || norm(p.commune), p.annee, p.fiche || "", adressePourDoublon(p.source),
    norm(p.organisme), norm(p.observations)];
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(cle)));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
}

type Recu = { id: string; etat: string; commune: string; annee: number; code: string | null; empreinte: string | null };
export async function deposer(db: D1Database, auteur: string, p: Depot) {
  if (!auteur) return { status: 401, body: { message: "Connexion requise." } };
  const empreinte = await empreinteDepot(p);
  const reference = p.reference || "ia-" + empreinte;
  const id = crypto.randomUUID(), maintenant = Date.now();
  // Le quota, les deux contraintes d’unicité et la relecture du reçu partagent une transaction.
  const [, retour] = await db.batch<Recu>([
    db.prepare("INSERT INTO propositions (id,auteur,reference,empreinte,code,commune,annee,organisme,source,observations,fiche,cree) "+
      "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM propositions WHERE auteur=? AND cree>?)<15 "+
      "ON CONFLICT DO NOTHING")
      .bind(id,auteur,reference,empreinte,p.code,p.commune,p.annee,p.organisme,p.source,p.observations,p.fiche || null,
        maintenant,auteur,maintenant-3600000),
    db.prepare("SELECT id,etat,commune,annee,code,empreinte FROM propositions "+
      "WHERE auteur=? AND (reference=? OR empreinte=?) ORDER BY (reference=?) DESC LIMIT 1")
      .bind(auteur,reference,empreinte,reference),
  ]);
  const recu = retour.results[0];
  if (!recu) return { status: 429, body: { message: "Limite de 15 propositions par heure. Réessayez plus tard." } };
  if (recu.empreinte && recu.empreinte !== empreinte)
    return { status: 409, body: { message: "Cette référence correspond déjà à une autre proposition. Créez un nouvel envoi." } };
  const { etat, commune, annee, code } = recu;
  return { status: recu.id === id ? 201 : 200,
    body: { id: recu.id, etat, deja_recue: recu.id !== id, commune, annee, code_insee: code } };
}
