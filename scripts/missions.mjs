// Génération hors ligne. Les documents sont des pistes à examiner, jamais des preuves automatiques.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleDocument, rapprocherFile } from "../lib/file-recherche.mts";
import { classerPistes } from "../lib/seniors.mts";

const donnees = new URL("../public/donnees/", import.meta.url);
const sortie = new URL("../out/donnees/", import.meta.url);
const lire = nom => JSON.parse(readFileSync(new URL(nom + ".json", donnees), "utf8"));

export function idMission(url) {
  return "m" + createHash("sha256").update(cleDocument(url)).digest("hex").slice(0, 16);
}

function verifierLien(url) {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password ||
      [...u.searchParams.keys()].some(n => /^(?:access[_-]?token|authorization|signature|x-amz-signature|x-goog-signature|token|password|api[_-]?key|sessionid)$/i.test(n))) {
    throw Error("Lien documentaire non public ou invalide.");
  }
}

// Même classement que lib/documents.ts, y compris les citations ajoutées après la collecte.
export function construireMissions(pieces, campagnes) {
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
  return { version: 1, missions: [...docs.values()] };
}

export function genererMissions() {
  const resultat = construireMissions(lire("collecte/file-documentaire"), lire("campagnes"));
  mkdirSync(sortie, { recursive: true });
  writeFileSync(new URL("missions.json", sortie), JSON.stringify(resultat) + "\n");
  console.log(resultat.missions.length + " missions dans out/donnees/missions.json");
  return resultat;
}

const aide = [
  "node scripts/missions.mjs                    Générer le fichier public hors ligne",
  "node scripts/missions.mjs --code 29108 --annee 2026",
  "node scripts/missions.mjs --statut a_recouper --limite 10",
  "node scripts/missions.mjs --id IDENTIFIANT",
  'node scripts/missions.mjs --url "https://exemple.fr/bilan.pdf#page=5"',
  "Les filtres renvoient du JSON sur la sortie standard sans écrire de fichier.",
  "Avec --code, ajouter le dossier communal. Avec --url, rechercher aussi les citations et les examens passés.",
  "La limite porte seulement sur les missions. Une absence de résultat ne prouve aucune absence de distribution."
].join("\n");

export function rechercher(opts) {
  const code = opts.code?.toUpperCase();
  if (code !== undefined && !/^(?:\d{5}|2[AB]\d{3})$/.test(code)) throw Error("Code INSEE invalide.");
  if (opts.annee !== undefined && !/^\d{4}$/.test(opts.annee)) throw Error("Année invalide.");
  if (opts.statut !== undefined && !["a_lire", "a_recouper"].includes(opts.statut)) throw Error("Statut invalide.");
  if (opts.id !== undefined && !/^m[0-9a-f]{16}$/.test(opts.id)) throw Error("Identifiant de mission invalide.");
  if (opts.limite !== undefined && !/^[1-9]\d{0,5}$/.test(opts.limite)) throw Error("Limite invalide.");
  if (opts.url !== undefined) verifierLien(opts.url);
  const cle = opts.url && cleDocument(opts.url);
  const urlPresente = url => !cle || (url && cleDocument(url) === cle);
  const territoire = (c, a) => (!code || c === code) && (!opts.annee || a === Number(opts.annee));
  const pieces = lire("collecte/file-documentaire");
  const campagnes = lire("campagnes");
  const resultat = construireMissions(pieces, campagnes);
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