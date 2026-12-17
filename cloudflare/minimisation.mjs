import { demande } from "./automate.mjs";

const jour = 86_400_000;
// 90 jours après une clôture tracée, ou 365 jours après réception.
// Une intervention de relecture récente protège également les anciens dépôts.
const eligible = "p.minimise IS NULL AND p.cree<=? AND (" +
  "p.cree<=? OR (p.etat IN ('classee','integree') AND EXISTS (" +
  "SELECT 1 FROM journal_relecture j WHERE j.proposition=p.id AND j.tour=p.tour " +
  "AND j.decision=CASE p.etat WHEN 'integree' THEN 'integrer' ELSE 'ecarter' END))) " +
  "AND NOT EXISTS (SELECT 1 FROM journal_relecture j WHERE j.proposition=p.id AND j.cree>?)";

export async function minimiser(db, maintenant=Date.now()) {
  const seuils = [maintenant-90*jour, maintenant-365*jour, maintenant-90*jour];
  // Seul le Worker lit les remarques, pour conserver à l'identique le signal
  // de correction du canal privé, y compris si le robot est en retard.
  const [lot] = await db.batch([db.prepare(
    "SELECT p.id,p.observations FROM propositions p WHERE "+eligible+" ORDER BY p.cree,p.id LIMIT 40"
  ).bind(...seuils)]);
  if (!lot.results.length) return;
  const ids = lot.results.map(p=>p.id);
  const corrections = lot.results.filter(p=>demande(p.observations)).map(p=>p.id);
  const places = liste => liste.map(()=>"?").join(",");
  const signal = corrections.length
    ? "CASE WHEN id IN ("+places(corrections)+") THEN 'correction' ELSE '' END" : "''";
  // Revérifier les critères dans l'écriture atomique en cas de réouverture
  // concurrente. Le journal et les empreintes des reçus ne changent pas.
  await db.batch([db.prepare(
    "UPDATE propositions AS p SET minimise=?,organisme='Organisme non précisé',observations="+signal+
    " WHERE p.id IN ("+places(ids)+") AND "+eligible
  ).bind(maintenant,...corrections,...ids,...seuils)]);
}
