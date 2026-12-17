import { urlPublique } from "./source-publique.mts";
import { cleLieu, trouverCommunes } from "./seniors.mts";
import type { Commune, RecordBase } from "./catalogue";

type Lieu = { commune: string | null; code: string | null; annee: number | string | null };
type Mission = Lieu & { id: string; rattachement: string; url: string; statut?: string; fiche?: string };
type Fiche = Pick<RecordBase, "id" | "title" | "year" | "code">;

export function parametresContribution({ commune, code, annee }: Lieu) {
  const p = new URLSearchParams();
  if (commune) p.set("commune", commune);
  if (commune && code && /^(?:\d{5}|2[AB]\d{3})$/.test(code)) p.set("code_insee", code);
  if (annee) p.set("annee", String(annee));
  return p;
}

export function lienDepot(m: Mission) {
  const p = parametresContribution({ ...m, code: m.rattachement === "relu" ? m.code : null });
  p.set("mission", m.id);
  if (m.statut === "depense") {
    // La pièce de remise est déjà publiée. Laisser le lien du paiement à saisir.
    if (m.fiche) p.set("fiche", m.fiche);
  } else {
    const source = urlPublique(m.url);
    if (source) p.set("source", source);
  }
  return "./contribuer.html?" + p;
}

// Une fiche départementale porte son propre identifiant. Le serveur valide
// ensuite l’existence de cette fiche, son nom et son année dans le catalogue.
export function lieuDuLotValide({ code_insee, fiche, annee }: {
  code_insee: string; fiche?: string; annee: number | string;
}) {
  if (/^cd-(?:\d{2,3}|2[ab])-\d{4}-/.test(fiche || ""))
    return !code_insee && fiche!.split("-")[2] === String(annee);
  return /^(?:\d{5}|2[AB]\d{3})$/.test(code_insee);
}

// Si la liste courte s’arrête sur un homonyme exact, proposer aussi les suivants.
export function suggestionsDepot(communes: Commune[], texte: string) {
  const pistes = trouverCommunes(communes, texte, "", true);
  const derniere = pistes.at(-1);
  return derniere && cleLieu(derniere[1]) === cleLieu(texte)
    ? trouverCommunes(communes, texte, "") : pistes;
}

// L’annuaire courant ne suffit ni pour une collectivité ni pour un ancien nom.
// Le formulaire retrouve le lieu et l’année à partir de la fiche choisie.
export function liensDossier(code: string, nom: string, nomActuel: string | undefined,
  annee: string, fiches: Fiche[]) {
  if (nomActuel === nom) {
    return [{ href: "/contribuer?" + parametresContribution({ commune: nom, code, annee }), titre: nom }];
  }
  return fiches.filter(f => f.code === code && (!annee || String(f.year) === annee))
    .map(f => ({ href: "/contribuer?fiche=" + encodeURIComponent(f.id), titre: f.year + " · " + f.title }));
}

type Cible = { fiche: string; annee: string };

// Une date saisie librement reste soumise à la borne de 2004. Pour une
// archive identifiée, le serveur rétablit l’année depuis sa propre référence.
export function anneeDuDepot(form: Cible, initial: Cible) {
  if (!form.annee) return null;
  if (form.fiche && form.fiche === initial.fiche && form.annee === initial.annee &&
      /^\d{4}$/.test(form.annee) && Number(form.annee) < 2004) return null;
  return Number(form.annee);
}

export function dossierDisponible(code: string, communes: ReadonlyMap<string, Commune>,
  campagnes: readonly Pick<RecordBase, "code">[]) {
  return communes.has(code) || campagnes.some(c => c.code === code);
}
