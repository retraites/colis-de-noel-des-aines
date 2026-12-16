import { DatabaseSync } from "node:sqlite";
import { mkdirSync, realpathSync } from "node:fs";
import { resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { empreinteDepot, validerFormulaire } from "../lib/depot.mts";
import campagnes from "../public/donnees/campagnes.json" with { type: "json" };
import marches from "../public/donnees/marches.json" with { type: "json" };

const fiches = new Map([...campagnes, ...marches].map(c => [c.id, c]));
const racine = fileURLToPath(new URL("../", import.meta.url));
export const repertoire = resolve(racine, "out");
const etats = ["a_verifier", "analysee", "retenue", "integree", "classee", "verifiee"];
const champs = ["id","code","commune","annee","organisme","source","observations","fiche","etat","analyse","cree"];
const journal = ["id","proposition","avant","apres","motif","analyse","fiche","cree"];
const version = { format: "panier-public/redaction", version: 1 };

export function ouvrir(chemin = process.env.PANIER_DB || resolve(racine, "prive/redaction.sqlite")) {
  if (chemin !== ":memory:") {
    chemin = resolve(chemin);
    mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
    if (chemin.startsWith(repertoire + sep) || (realpathSync(dirname(chemin)) + sep).startsWith(repertoire + sep))
      throw Error("Choisissez une base hors du dossier public out.");
  }
  const db = new DatabaseSync(chemin);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS propositions (
      id TEXT PRIMARY KEY, code TEXT, commune TEXT NOT NULL, annee INTEGER NOT NULL,
      organisme TEXT NOT NULL, source TEXT NOT NULL, observations TEXT NOT NULL, fiche TEXT,
      etat TEXT NOT NULL, analyse TEXT, cree INTEGER NOT NULL, empreinte TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS empreinte_proposition ON propositions(empreinte);
    CREATE TABLE IF NOT EXISTS decisions (
      id TEXT PRIMARY KEY, proposition TEXT NOT NULL REFERENCES propositions(id),
      avant TEXT NOT NULL, apres TEXT NOT NULL, motif TEXT NOT NULL, analyse TEXT,
      fiche TEXT, cree INTEGER NOT NULL
    ) STRICT;`);
  return db;
}

function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const resultat = fn(); db.exec("COMMIT"); return resultat; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

function inserer(db, table, colonnes, ligne) {
  // La colonne des bases SQLite existantes est NOT NULL. La sentinelle 0 reste interne.
  const valeurs = colonnes.map(c => c === "annee" && ligne[c] === null ? 0 : ligne[c] ?? null);
  const existant = db.prepare("SELECT " + colonnes.join(",") + " FROM " + table + " WHERE id=?").get(ligne.id);
  if (existant) {
    if (colonnes.some((c, i) => existant[c] !== valeurs[i]))
      throw Error("Identifiant déjà présent avec un contenu différent. Import annulé.");
    return 0;
  }
  db.prepare("INSERT INTO " + table + " (" + colonnes.join(",") + ") VALUES (" +
    colonnes.map(() => "?").join(",") + ")").run(...valeurs);
  return 1;
}

// La validation d’un dépôt public est indépendante de l’outil d’administration.
export async function deposer(db, objet) {
  const p = validerFormulaire(objet, id => fiches.get(id));
  if (typeof p === "string") return { status: 400, body: { message: p } };
  const empreinte = await empreinteDepot(p);
  return transaction(db, () => {
    const deja = db.prepare("SELECT id FROM propositions WHERE empreinte=? LIMIT 1").get(empreinte);
    const id = deja?.id ?? randomUUID();
    if (!deja) inserer(db, "propositions", [...champs, "empreinte"],
      { ...p, id, empreinte, cree: Date.now(), etat: "a_verifier" });
    return { status: deja ? 200 : 201, body: { id, commune: p.commune, annee: p.annee, etat: "a_verifier", deja_recue: !!deja } };
  });
}
export function exporter(db) {
  return transaction(db, () => ({ ...version,
    propositions: db.prepare("SELECT " + champs.map(c => c === "annee" ? "NULLIF(annee,0) AS annee" : c).join(",") +
      " FROM propositions ORDER BY cree,id").all(),
    decisions: db.prepare("SELECT " + journal.join(",") + " FROM decisions ORDER BY cree,id").all(),
  }));
}

export async function importer(db, fichier) {
  if (fichier?.format === "panier-public/proposition" && fichier.version === 1) {
    const r = await deposer(db, fichier.proposition);
    if (r.status >= 400) throw Error(r.body.message);
    return { ajouts: r.status === 201 ? 1 : 0 };
  }
  if (fichier?.format !== version.format || fichier.version !== 1 ||
      !Array.isArray(fichier.propositions) || !Array.isArray(fichier.decisions))
    throw Error("Format de sauvegarde inconnu.");
  const lignes = [];
  for (const p of fichier.propositions) {
    if (!p || typeof p.id !== "string" || !p.id || !etats.includes(p.etat) ||
      (p.annee !== null && (!Number.isInteger(p.annee) || p.annee === 0))
      || typeof p.source !== "string" || typeof p.commune !== "string" || typeof p.observations !== "string")
      throw Error("Proposition non conforme.");
    lignes.push({ ...p, empreinte: await empreinteDepot(p) });
  }
  return transaction(db, () => {
    let ajouts = 0, historique = 0;
    for (const p of lignes) ajouts += inserer(db, "propositions", [...champs, "empreinte"], p);
    for (const d of fichier.decisions) {
      if (!d || typeof d.id !== "string" || !d.id || !etats.includes(d.apres)) throw Error("Décision non conforme.");
      historique += inserer(db, "decisions", journal, d);
    }
    return { ajouts, historique };
  });
}

export function decider(db, id, apres, motif, fiche = null) {
  if (!["a_verifier", "retenue", "classee", "integree"].includes(apres) || !motif?.trim())
    throw Error("Précisez l’état et le motif de votre décision.");
  return transaction(db, () => {
    const p = db.prepare("SELECT etat,annee,code,fiche,commune FROM propositions WHERE id=?").get(id);
    if (!p) throw Error("Proposition introuvable.");
    if (apres === "integree") {
      const cible = fiches.get(fiche);
      if (!cible || (p.annee !== 0 && cible.year !== p.annee) ||
        (p.code ? cible.code !== p.code : p.fiche !== fiche || p.commune !== cible.city))
        throw Error("Précisez l’identifiant d’une fiche publiée de la bonne commune et de la bonne année.");
    }
    inserer(db, "decisions", journal, { id: randomUUID(), proposition: id, avant: p.etat,
      apres, motif, fiche, cree: Date.now() });
    db.prepare("UPDATE propositions SET etat=? WHERE id=?").run(apres, id);
    return { id, etat: apres };
  });
}
