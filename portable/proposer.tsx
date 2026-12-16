import { Formulaire } from "../interface/formulaire";
import { campaignsById, isCommune } from "../lib/catalogue";
import { markets } from "../lib/marches";
import "../app/contribuer/contribuer.css";

export async function proposer(p: Record<string, string>) {
  const campagne = campaignsById.get(p.fiche);
  const fiche = campagne || (p.fiche ? markets.find(m => m.id === p.fiche) : undefined);
  const initial = {
    commune: fiche?.city ?? (p.commune || "").slice(0, 180),
    code_insee: fiche?.code && isCommune(fiche.code) ? fiche.code : "",
    annee: fiche ? String(fiche.year) : /^\d{4}$/.test(p.annee) ? p.annee : "",
    fiche: fiche?.id || "", organisme: fiche?.org || "",
  };
  const configuration = { depot: "", contact: "" };
  if (typeof window !== "undefined") {
    try {
      const rep = await fetch("./configuration.json", { cache: "no-cache" });
      if (rep.ok) {
        const c = await rep.json() as { depot?: string; contact?: string };
        if (typeof c.depot === "string" && /^(\.\/|https:\/\/)/.test(c.depot)) configuration.depot = c.depot;
        if (typeof c.contact === "string" && /^(mailto:|https:\/\/)/.test(c.contact)) configuration.contact = c.contact;
      }
    } catch { /* L’export en fichier est toujours disponible. */ }
  }
  return <Formulaire initial={initial} marche={!!fiche && !campagne} signed={false} redacteur={false} entries={[]} configuration={configuration} />;
}
