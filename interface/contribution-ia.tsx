"use client";
import { useEffect, useState } from "react";
import { anneeCourante, outils, outilProposer } from "../lib/contribution-ia.mjs";

import { ClipboardCopy, Sparkles } from "lucide-react";
import { consigneIA, lireBrouillonIA, type Brouillon } from "../lib/brouillon-ia.mjs";

type Recu = {id:string; commune:string; annee:number; etat:string};
type Registre = {
  registerTool(tool:{ name:string; title?:string; description:string; inputSchema:object; annotations?:object; execute:(input:unknown)=>Promise<unknown> },options?:{signal:AbortSignal}):void|Promise<void>;
};

export function ContributionIA({signed, onRecu, draft, onDraft, disabled}: {
  signed: boolean;
  onRecu: (r: Recu) => void;
  draft: Brouillon;
  onDraft: (d: Brouillon) => void;
  disabled: boolean;
}) {
  const [texte, saisir] = useState("");
  const [message, informer] = useState("");
  const [manuel, montrer] = useState("");
  const [erreur, signaler] = useState("");
  const [disponible,setDisponible] = useState(false);
  useEffect(()=>{
    const registre = (document as Document & {modelContext?:Registre}).modelContext;
    if (!signed || typeof registre?.registerTool !== "function") return;
    const lifecycle = new AbortController();
    const register = async () => {
      try {
        for (const outil of outils) {
          if (lifecycle.signal.aborted) return;
          await registre.registerTool({...outil,async execute(input){
            try {
              const res=await fetch("/api/propositions-ia",{
                method:"POST",headers:{"Content-Type":"application/json"},
                body:JSON.stringify({outil:outil.name,arguments:input}),
              });
              const body=await res.json();
              if (res.ok && outil.name===outilProposer) onRecu(body as Recu);
              return {content:[{type:"text",text:JSON.stringify(body)}],isError:!res.ok};
            } catch {
              return {content:[{type:"text",text:"Panier public n’a pas pu traiter la demande."}],isError:true};
            }
          }},{signal:lifecycle.signal});
        }
        if (!lifecycle.signal.aborted) setDisponible(true);
      } catch {
        lifecycle.abort();
      }
    };
    void register();
    return ()=>lifecycle.abort();
  },[onRecu,signed]);

  async function copier() {
    const consigne = consigneIA(draft) + (draft.fiche ? "" :
      "\nLimite la recherche aux paniers garnis de Noël ou de fin d’année des aînés. Indique dans les observations le type de colis et son lien avec les fêtes. La date de publication seule ne suffit pas.");
    try {
      await navigator.clipboard.writeText(consigne);
      informer("Consigne copiée. Collez-la dans votre assistant.");
      montrer("");
    } catch {
      montrer(consigne);
      informer("Sélectionnez puis copiez la consigne ci-dessous.");
    }
  }
  function appliquer() {
    try {
      onDraft(lireBrouillonIA(texte, draft, anneeCourante()));
      saisir("");
      signaler("");
      informer("Formulaire prérempli. Relisez chaque champ avant l’envoi.");
    } catch (e) {
      signaler((e as Error).message);
    }
  }

  return <section className="panel detailpanel aide-ia">
    <h2><Sparkles size={21} aria-hidden="true" /> Aide avec une IA</h2>
    <p>Copiez une consigne pour votre assistant avec le lien, la commune, le code INSEE, l’année et l’organisme saisis. Votre résumé reste ici.</p>
    <button className="btn light" type="button" disabled={disabled} onClick={copier}>
      <ClipboardCopy size={17} /> Copier la consigne
    </button>
    {message && <p role="status">{message}</p>}
    {manuel && <textarea className="field" rows={6} aria-label="Consigne à copier" readOnly value={manuel} onFocus={e => e.currentTarget.select()} />}
    <label htmlFor="json-ia">Réponse JSON de votre assistant</label>
    <textarea id="json-ia" className="field" rows={3} value={texte} maxLength={12000}
      placeholder="Collez la réponse ici…" spellCheck={false}
      onChange={e => { saisir(e.target.value); signaler(""); informer(""); }} />
    <button type="button" className="btn light" disabled={disabled || !texte.trim()} onClick={appliquer}>
      Préremplir le formulaire
    </button>
    {erreur && <p role="alert" className="error">{erreur}</p>}
    <p>Le préremplissage remplace les champs du brouillon. Rien n’est envoyé automatiquement.</p>
    <details>
      <summary>Utiliser l’application Panier public</summary>
      <p>{disponible ? "Les outils sont disponibles dans cet onglet." : "Dans un assistant compatible, utilisez l’application Panier public."}
        {" "}Après connexion, demandez-lui de chercher le code INSEE ou de suivre une proposition.
        L’outil proposer_distribution concerne les remises attestées de paniers de Noël ou de fin d’année aux aînés de 2004 à {anneeCourante()}.
        Relisez la source avant de confirmer l’envoi. Pour une annonce ou un achat, utilisez le formulaire.</p>
    </details>
  </section>;
}
