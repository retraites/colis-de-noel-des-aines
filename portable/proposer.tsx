import { fichierFragment } from "./lire-fragment.mjs";
import { Formulaire } from "../interface/formulaire";
import { isCommune } from "../lib/catalogue-format";
import { anneeAdmise } from "../lib/contribution-ia.mts";
import { urlPublique } from "../lib/source-publique.mts";
import "../app/contribuer/contribuer.css";

async function lireService() {
  const configuration = { depot: "", contact: "" };
  if (typeof window !== "undefined") {
    try {
      const rep = await fetch("./configuration.json", { cache: "no-cache", mode: "same-origin", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10000) });
      if (rep.ok) {
        const c = await rep.json() as { depot?: string; contact?: string };
        if (typeof c.depot === "string" && /^(\.\/|https:\/\/)/.test(c.depot)) configuration.depot = c.depot;
        if (typeof c.contact === "string" && /^(mailto:|https:\/\/)/.test(c.contact)) configuration.contact = c.contact;
      }
    } catch { /* L’export en fichier est toujours disponible. */ }
  }
  return configuration;
}

export async function proposer(p: Record<string, string>) {
  // Charger les paramètres du formulaire et la référence de la fiche en parallèle.
  const service = lireService();
  const estMarche = /^(decp|boamp)-/.test(p.fiche||"");
  let fiche;
  if (p.fiche && typeof window!=="undefined") {
    const nom=fichierFragment(estMarche?"marche":"fiche",p.fiche);
    if(nom)try {
      const rep=await fetch("./fiches/"+nom, {mode:"same-origin",credentials:"omit"});
      if(rep.ok) {
        const {references}=await rep.json();
        if(references&&Object.hasOwn(references,p.fiche))fiche={...references[p.fiche],id:p.fiche};
      }
    } catch {}
  }
  if(!fiche && p.fiche) {
    fiche=estMarche?(await import("../lib/marches")).markets.find(m=>m.id===p.fiche):(await import("../lib/catalogue")).campaignsById.get(p.fiche);
  }
  const prefill = /^m[a-f0-9]{16}$/.test(p.mission || "")
    ? {mission:p.mission,source:urlPublique(p.source) || ""}
    : {correction:p.correction === "1"};
  const initial = {
    commune: fiche?.city ?? (p.commune || "").slice(0, 180),
    code_insee: fiche ? (fiche.code && isCommune(fiche.code) ? fiche.code : "")
      : p.commune && p.code_insee && isCommune(p.code_insee) ? p.code_insee : "",
    annee: fiche ? String(fiche.year) : /^\d{4}$/.test(p.annee) && anneeAdmise(Number(p.annee)) ? p.annee : "",
    fiche: fiche?.id || "", organisme: fiche?.org || "",
  };
  const configuration = await service;
  return <Formulaire prefill={prefill} initial={initial} marche={!!fiche && estMarche} signed={false} redacteur={false} entries={[]} configuration={configuration} />;
}
