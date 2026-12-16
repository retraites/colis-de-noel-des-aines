"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Modification, Suivi } from "../lib/suivis-locaux.mts";
import type { Campaign } from "../lib/catalogue";
import { autonome, chemin, telechargerJSON } from "../lib/chemins.mts";
import { annuaireActuel } from "../lib/annuaire-client";
import { limite, changerSuivis, lireSauvegarde, nouvellesFiches, reunirSuivis, sauvegarde,
  type Historique } from "../lib/suivis-locaux.mts";

function cle() {
  const dossier = autonome ? new URL("./", location.href).pathname : "/";
  return "panier-public:alertes:v1:" + dossier;
}

function historique() {
  let texte;
  try { texte = localStorage.getItem(cle()); }
  catch { throw Error("Le stockage local est bloqué. Autorisez les données du site pour suivre une commune."); }
  return texte === null ? [] : lireSauvegarde(texte);
}

function enregistrer(liste: Historique) {
  const texte = JSON.stringify(sauvegarde(liste));
  lireSauvegarde(texte);
  try {
    if (liste.length) localStorage.setItem(cle(), texte);
    else localStorage.removeItem(cle());
  } catch { throw Error("Enregistrement impossible. Vérifiez l’espace et les permissions du navigateur."); }
}

export function useSuiviNavigateur() {
  const [suivis, charger] = useState<Suivi[]>([]);
  const [attente, patienter] = useState(true);
  const [erreur, informer] = useState("");
  const [message, annoncer] = useState("");
  const requete = useRef(0);
  const modification = useRef(false);
  const actualiser = useCallback(async (action?: Modification | {action:"import"; donnees:Historique}) => {
    if (modification.current) return;
    const numero = ++requete.current;
    if (action) { modification.current = true; patienter(true); annoncer(""); }
    try {
      if (!action && !historique().length) {
        charger([]); informer(""); return;
      }
      // Aucune commune suivie n’est incluse dans l’URL. Un seul fichier public
      // est revalidé, quel que soit le nombre d’abonnements du navigateur.
      const [communes, reponse] = await Promise.all([
        annuaireActuel(), fetch(chemin("/donnees/campagnes.json"), { cache: "no-cache" }),
      ]);
      if (!reponse.ok) throw Error("Le registre est momentanément indisponible.");
      const fiches = await reponse.json() as Campaign[];
      if (numero !== requete.current) return;
      if (!Array.isArray(fiches) || !fiches.length || !fiches.every(f => typeof f?.id === "string"))
        throw Error("Registre incomplet. Les alertes n’ont pas été modifiées.");
      const villes = new Map(communes.map(v => [v[0], v]));
      // Relire après les opérations réseau pour tenir compte des autres onglets.
      let liste = historique();
      if (action) {
        if (action.action !== "import" && action.action !== "retirer" && !villes.has(action.code))
          throw Error("Cette commune ne figure plus dans l’annuaire.");
        liste = action.action === "import" ? reunirSuivis(liste, action.donnees, villes)
          : changerSuivis(liste, action, fiches);
        enregistrer(liste);
        if (action.action === "import") annoncer("Import terminé. Vos suivis ont été regroupés dans ce navigateur.");
      }
      charger(nouvellesFiches(liste, villes, fiches));
      informer("");
    } catch (e) {
      if (numero === requete.current) informer(e instanceof Error && e.name === "Error" ? e.message :
        "Impossible de consulter le registre. Aucun suivi n’a été modifié.");
    } finally {
      if (numero === requete.current) { patienter(false); modification.current = false; }
    }
  }, []);
  useEffect(() => {
    void actualiser();
    const verifier = () => { if (!document.hidden) void actualiser(); };
    const synchroniser = (e: StorageEvent) => { if (e.key === cle() || e.key === null) verifier(); };
    const retour = (e: PageTransitionEvent) => { if (e.persisted) verifier(); };
    const minuterie = window.setInterval(verifier, 120000);
    document.addEventListener("visibilitychange", verifier);
    window.addEventListener("pageshow", retour);
    window.addEventListener("storage", synchroniser);
    return () => {
      window.clearInterval(minuterie);
      document.removeEventListener("visibilitychange", verifier);
      window.removeEventListener("pageshow", retour);
      window.removeEventListener("storage", synchroniser);
    };
  }, [actualiser]);

  function exporter() {
    try { telechargerJSON("panier-public-alertes.json", sauvegarde(historique())); }
    catch (e) { annoncer((e as Error).message); }
  }
  async function importer(fichier?: File) {
    try {
      annoncer("");
      let texte: string;
      if (fichier) {
        if (fichier.size > limite) throw Error("Ce fichier dépasse la limite de 4 Mo.");
        texte = await fichier.text();
      } else {
        if (autonome) return;
        // Lecture explicite des anciens suivis uniquement sur le site d’origine.
        const rep = await fetch("/api/alertes?sauvegarde=1", { cache: "no-store" });
        if (!rep.ok) throw Error("Impossible de récupérer vos anciens suivis. Vérifiez votre connexion au site d’origine.");
        texte = await rep.text();
      }
      const donnees = lireSauvegarde(texte);
      if (!donnees.length) return annoncer("Aucun suivi à récupérer.");
      await actualiser({ action: "import", donnees });
    } catch (e) { annoncer(e instanceof Error ? e.message : "Import impossible."); }
  }
  return { suivis, attente, erreur, actualiser, exporter, importer, message };
}
