import { mkdir, readFile, writeFile } from "node:fs/promises";
import { empreintePublique, normaliserPreuves } from "../lib/preuves.mjs";
import { depenseConstatee } from "../lib/dossier-communal.mts";

function perimetre(code) {
  if (!code) return "non_precise";
  if (/^(?:\d{5}|2[AB]\d{3})$/.test(code)) return "commune";
  if (/^(?:CD|CT)-/.test(code)) return "collectivite";
  if (/^(?:EPCI|CIAS)-/.test(code)) return "groupement";
  return "organisme";
}

function montant(c, marche = false) {
  if (c.amount == null) return null;
  const centimes = Math.round(c.amount * 100);
  if (!Number.isFinite(c.amount) || centimes / 100 !== c.amount) throw Error("Montant public non exprimable au centime.");
  const nature = marche ? "marche" : c.amountKind || "inconnu";
  return { nature, centimes, taxe: c.tax ?? null };
}

// La trace structurée est produite par scripts/rectifications_valides.py.
// Ni le texte libre ni les éventuelles notes de relecture ne sont transférés.
function rectification(c) {
  const traces = (c.observations || []).filter(o => o.label === "Rectification de la dépense de Noël " + c.year);
  return traces.map(o => {
    const m = /^Le total payé passe de ([\d ]+),(\d{2}) € à ([\d ]+),(\d{2}) €\.$/.exec(o.value);
    if (!m || c.sources[o.sourceIndex]?.title !== o.label) throw Error("Historique de dépense incomplet.");
    const centimes = i => Number(m[i].replaceAll(" ", "") + m[i+1]);
    return { type: "depense", avant: centimes(1), apres: centimes(3), source: o.sourceIndex };
  });
}

export function preuvesColis({ campagnes, marches, paiements, journal, anciennes = {}, revisions = {} }) {
  const fiches = [];
  const historiques = new Map();
  for (const [ancien, actuel] of Object.entries(anciennes)) {
    if (!historiques.has(actuel)) historiques.set(actuel, []);
    historiques.get(actuel).push({ type: "identifiant", ancien });
  }
  const reglements = new Map();
  for (const p of paiements) {
    const fiche = p.code + "-" + p.annee;
    const url = p.source + "#page=" + p.page;
    reglements.set(fiche, { ...p, url });
    fiches.push({ fiche, nature: "paiement", code: p.code, perimetre: perimetre(p.code), annee: p.annee,
      etat: "paye", references: [{ url, page: p.page }],
      montant: { nature: "depense", centimes: p.centimes, taxe: p.taxe } });
  }
  for (const c of campagnes) {
    const cle = c.code + "-" + c.year;
    const p = reglements.get(cle);
    const somme = montant(c);
    // Le catalogue peut déjà reproduire le paiement sur la fiche. Conserver
    // le total une seule fois et vérifier la référence, jamais le seul montant.
    const reporte = p && depenseConstatee(c);
    if (reporte && (p.centimes !== somme.centimes || p.taxe !== somme.taxe ||
        !c.sources.some(s => s.url === p.url))) throw Error("Paiement annuel à recouper.");
    const corrections = [...(historiques.get(c.id) ?? [])];
    if (Object.hasOwn(revisions, c.id)) corrections.push({ type: "revision" });
    corrections.push(...rectification(c));
    fiches.push({ fiche: c.id, nature: "campagne", code: c.code, perimetre: perimetre(c.code),
      annee: c.year, etat: c.stage, references: c.sources, montant: reporte ? null : somme,
      paiement: reporte ? cle : null, corrections });
  }
  for (const m of marches) {
    fiches.push({ fiche: m.id, nature: "marche", code: m.code ?? null, perimetre: perimetre(m.code),
      annee: m.year, etat: m.stage, references: m.sources, montant: montant(m, true) });
  }
  for (const v of journal) {
    // Ces constats publics n'ont pas d'identifiant amont. Une conclusion
    // différente pour la même pièce constitue un autre constat.
    fiches.push({ fiche: empreintePublique([v.code, v.year, v.source.url, v.conclusion]),
      nature: "verification", code: v.code, perimetre: perimetre(v.code), annee: v.year,
      etat: v.absencePartielle ? "absence_partielle" : "examen", references: [v.source] });
  }
  return normaliserPreuves("colis-noel-aines", fiches);
}

export async function publierPreuves(sortie) {
  const lire = async chemin => JSON.parse(await readFile(new URL("../" + chemin + ".json", import.meta.url), "utf8"));
  const [campagnes, marches, paiements, journal, anciennes, revisions] = await Promise.all([
    "public/donnees/campagnes", "public/donnees/marches", "public/donnees/paiements",
    "public/donnees/journal-verifications", "data/anciennes-fiches", "data/revisions-accessibles",
  ].map(lire));
  const donnees = preuvesColis({ campagnes, marches, paiements, journal, anciennes, revisions });
  const dossier = new URL("donnees/", sortie);
  await mkdir(dossier, { recursive: true });
  await writeFile(new URL("preuves.json", dossier), JSON.stringify(donnees) + "\n");
  return donnees.preuves.length;
}
