// Génération hors ligne. Les documents sont des pistes à examiner, jamais des preuves automatiques.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleDocument, rapprocherFile } from "../lib/file-recherche.mts";
import { classerPistes } from "../lib/seniors.mts";
import { missionDepense } from "../lib/dossier-communal.mts";

const donnees = new URL("../public/donnees/", import.meta.url);
const sortie = new URL("../out/donnees/", import.meta.url);
const lire = nom => JSON.parse(readFileSync(new URL(nom + ".json", donnees), "utf8"));

export function idMission(url) {
  return "m" + createHash("sha256").update(cleDocument(url)).digest("hex").slice(0, 16);
}

// Un même bulletin peut attester plusieurs distributions. La mission financière
// suit l'identifiant de la campagne, même si sa première source est remplacée.
export function idMissionDepense(fiche) {
  return "m" + createHash("sha256").update("depense:" + fiche).digest("hex").slice(0, 16);
}

function missionsDepenses(campagnes, paiements) {
  const payees = new Set(paiements.filter(p => Number.isSafeInteger(p.centimes) && p.centimes > 0)
    .map(p => p.code + "/" + p.annee));
  // Commencer par les dossiers où il existe déjà une piste chiffrée.
  const rang = c => c.amount != null ? 0 : c.unit != null || c.tarifs?.length ? 1 : 2;
  return campagnes.filter(c => missionDepense(c, payees.has(c.code + "/" + c.year)))
    .sort((a, b) => rang(a) - rang(b) || a.city.localeCompare(b.city, "fr") || a.id.localeCompare(b.id))
    .map(c => {
      if (!c.id || !c.code || !c.city || !c.sources.length) throw Error("Campagne financière incomplète.");
      const [piece, ...suite] = c.sources;
      for (const s of c.sources) verifierLien(s.url);
      const indice = c.amountKind === "budget" ? "Le budget est connu. "
        : c.amountKind === "commande" ? "La commande est connue. "
        : c.unit != null || c.tarifs?.length ? "Un tarif est connu. " : "";
      return {
        id: idMissionDepense(c.id), fiche: c.id, code: c.code, commune: c.city, annee: c.year,
        statut: "depense", titre: c.title, url: piece.url,
        motif: indice + "Cherchez un justificatif public du total réellement payé pour les seuls colis de Noël des aînés.",
        canal: "registre", priorite: 0, editeur: c.org, date: null,
        rattachement: "relu", manque: "depense", indiceRemise: false,
        ...(suite.length ? { complements: suite.map(({ url, title }) => ({ url, title })) } : {}),
      };
    });
}

function verifierLien(url) {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password ||
      [...u.searchParams.keys()].some(n => /^(?:access[_-]?token|authorization|signature|x-amz-signature|x-goog-signature|token|password|api[_-]?key|sessionid)$/i.test(n))) {
    throw Error("Lien documentaire non public ou invalide.");
  }
}

// Même classement que lib/documents.ts, y compris les citations ajoutées après la collecte.
export function construireMissions(pieces, campagnes, paiements = []) {
  const citations = new Map();
  for (const c of campagnes) for (const s of c.sources) {
    const cle = cleDocument(s.url);
    if (!citations.has(cle)) citations.set(cle, new Set());
    citations.get(cle).add(c.id);
  }
  const pistes = classerPistes(rapprocherFile(pieces, campagnes), campagnes)
    .filter(p => p.seniors && (p.statut === "a_lire" || p.statut === "a_recouper"))
    .sort((a, b) => a.priorite - b.priorite || (b.annee || 0) - (a.annee || 0));
  const docs = new Map();
  for (const p of pistes) {
    verifierLien(p.url);
    const id = idMission(p.url);
    const cle = cleDocument(p.url);
    const deja = docs.get(id);
    if (deja && cleDocument(deja.url) !== cle) throw Error("Collision de deux identifiants de mission.");
    if (deja) continue;
    const m = {
      id, code: p.code ?? null, commune: p.commune ?? null, annee: p.annee ?? null,
      statut: p.statut, titre: p.titre, url: p.url, motif: p.motif || null,
      canal: p.canal, priorite: p.priorite, editeur: p.editeur, date: p.date ?? null,
      rattachement: p.rattachement, manque: p.manque, indiceRemise: !!p.indiceRemise,
    };
    if (p.complements?.length) m.complements = p.complements.map(({ url, title }) => {
      verifierLien(url);
      return { url, title };
    });
    if (citations.has(cle)) m.fiches = [...citations.get(cle)].sort();
    docs.set(id, m);
  }
  // Une place sur trois pour les pièces déjà en attente. Conserver intégralement
  // leur ordre, leurs identifiants, leurs réservations et leurs liens profonds.
  const depenses = missionsDepenses(campagnes, paiements);
  const autres = [...docs.values()];
  const missions = [];
  for (let d = 0, p = 0; d < depenses.length || p < autres.length;) {
    if (d < depenses.length) missions.push(depenses[d++]);
    if (d < depenses.length) missions.push(depenses[d++]);
    if (p < autres.length) missions.push(autres[p++]);
  }
  if (new Set(missions.map(m => m.id)).size !== missions.length)
    throw Error("Collision de deux identifiants de mission.");
  return { version: 1, missions };
}

export function genererMissions() {
  const resultat = construireMissions(lire("collecte/file-documentaire"), lire("campagnes"), lire("paiements"));
  mkdirSync(sortie, { recursive: true });
  writeFileSync(new URL("missions.json", sortie), JSON.stringify(resultat) + "\n");
  console.log(resultat.missions.length + " missions dans out/donnees/missions.json");
  return resultat;
}

const aide = [
  "node scripts/missions.mjs                    Générer le fichier public hors ligne",
  "node scripts/missions.mjs --code 29108 --annee 2026",
  "node scripts/missions.mjs --statut depense --annee 2025 --limite 10",
  "node scripts/missions.mjs --code CD-13 --annee 2025",
  "node scripts/missions.mjs --statut a_recouper --limite 10",
  "node scripts/missions.mjs --id IDENTIFIANT",
  'node scripts/missions.mjs --url "https://exemple.fr/bilan.pdf#page=5"',
  "Les filtres renvoient du JSON sur la sortie standard sans écrire de fichier.",
  "Avec --code, ajouter le dossier communal. Avec --url, rechercher aussi les citations et les examens passés.",
  "La limite porte seulement sur les missions. Une absence de résultat ne prouve aucune absence de distribution."
].join("\n");

export function rechercher(opts) {
  const code = opts.code?.toUpperCase();
  if (code !== undefined && !/^(?:\d{5}|2[AB]\d{3}|CD-(?:\d{2,3}|2[AB]))$/.test(code)) throw Error("Code territorial invalide.");
  if (opts.annee !== undefined && !/^\d{4}$/.test(opts.annee)) throw Error("Année invalide.");
  if (opts.statut !== undefined && !["depense", "a_lire", "a_recouper"].includes(opts.statut)) throw Error("Statut invalide.");
  if (opts.id !== undefined && !/^m[0-9a-f]{16}$/.test(opts.id)) throw Error("Identifiant de mission invalide.");
  if (opts.limite !== undefined && !/^[1-9]\d{0,5}$/.test(opts.limite)) throw Error("Limite invalide.");
  if (opts.url !== undefined) verifierLien(opts.url);
  const cle = opts.url && cleDocument(opts.url);
  const urlPresente = url => !cle || (url && cleDocument(url) === cle);
  const territoire = (c, a) => (!code || c === code) && (!opts.annee || a === Number(opts.annee));
  const pieces = lire("collecte/file-documentaire");
  const campagnes = lire("campagnes");
  const paiements = lire("paiements");
  const resultat = construireMissions(pieces, campagnes, paiements);
  const filtrees = resultat.missions.filter(m =>
    territoire(m.code, m.annee) && (!opts.id || opts.id === m.id) &&
    (!opts.statut || opts.statut === m.statut) &&
    (urlPresente(m.url) || m.complements?.some(s => urlPresente(s.url))));
  const res = { version: resultat.version, total: filtrees.length,
    missions: filtrees.slice(0, opts.limite ? Number(opts.limite) : undefined) };
  if (code || cle) {
    const retenu = c => territoire(c.code, c.year) && c.sources.some(s => urlPresente(s.url));
    res.dossier = {
      campagnes: campagnes.filter(retenu),
      marches: lire("marches").filter(retenu),
      paiements: paiements.filter(p => territoire(p.code, p.annee) && urlPresente(p.source)),
      verifications: lire("journal-verifications").filter(v =>
        territoire(v.code, v.year) && urlPresente(v.source?.url)),
      historique: rapprocherFile(pieces, campagnes).filter(p =>
        territoire(p.code, p.annee) && (urlPresente(p.url) || p.complements?.some(s => urlPresente(s.url))))
        .map(({ statut, titre, url, motif, documents, complements, code, annee }) =>
          ({ code, annee, statut, titre, url, motif, documents, complements })),
    };
  }
  return res;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const texte = { type: "string" };
    const { values } = parseArgs({ options: {
      code: texte, annee: texte, statut: texte, limite: texte, id: texte, url: texte,
      aide: { type: "boolean", short: "h" }, help: { type: "boolean" }
    } });
    if (values.aide || values.help) console.log(aide);
    else if (Object.keys(values).length) console.log(JSON.stringify(rechercher(values), null, 2));
    else genererMissions();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
