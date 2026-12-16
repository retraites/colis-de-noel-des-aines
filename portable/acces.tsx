import { useState, useEffect, type FormEvent } from "react";
type Membre = { id:string;role:string;actif:boolean };
type Props={requete:<T>(path:string,body?:unknown)=>Promise<T>};
export default function GestionAcces({requete}:Props) {
  const [visible,montrer]=useState(false);
  const [membres,fixer]=useState<Membre[]>([]), [pseudo,nom]=useState(""), [resultat,retour]=useState<{id:string;cle:string}|null>(null);
  const [occupe,bloquer]=useState(false),[alerte,notifier]=useState(""), [ouvert,ouvrir]=useState(false);
  async function charger(){ const liste=await requete<{membres:Membre[]}>("/api/acces");fixer(liste.membres) }
  async function agir(body?:{action:string;id:string}){
    if(occupe)return;
    bloquer(true);notifier("");
    try{
      if(body){
        const r=await requete<{id:string;cle?:string}>("/api/acces",body);
        if(r.cle){montrer(false);retour({id:r.id,cle:r.cle});nom("");}
        else notifier("Accès révoqué.");
      }
      await charger();
    }catch(error){notifier(error instanceof Error ? error.message:"Opération impossible.")}
    finally{bloquer(false)}
  }
  useEffect(()=>{if(ouvert)void agir()},[ouvert]);
  function creer(e:FormEvent){e.preventDefault();if(!resultat&&pseudo.trim())void agir({action:"creer",id:pseudo.trim()})}
  return <details className="panel detailpanel espace-acces" onToggle={e=>{ouvrir(e.currentTarget.open);if(!e.currentTarget.open)retour(null)}}>
    <summary>Gérer les accès des relecteurs</summary>
    <p>Un accès personnel permet de lire les propositions privées et de donner un seul avis par dossier. Réservez-le à un membre de confiance. Donnez à chaque personne une seule clé, sous pseudonyme.</p>
    {!resultat&&<form onSubmit={creer}><label>Pseudonyme du relecteur<input className="field" placeholder="Ex. benevole-07" minLength={3} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{2,39}" title="Commencez par une lettre sans accent ou un chiffre." autoComplete="off" autoCapitalize="none" required value={pseudo} onChange={e=>nom(e.target.value)}/></label>
    <button className="btn green" type="submit" disabled={occupe}>Créer un accès</button></form>}
    {resultat&&<div><label>Clé de {resultat.id}, visible une seule fois
      <input type={visible?"text":"password"} autoComplete="off" className="field" readOnly value={resultat.cle} onFocus={e=>e.currentTarget.select()}/></label>
      <p>Transmettez cette clé en privé. Ne la publiez jamais sur GitHub et ne la communiquez à aucune IA.</p>
      <button className="btn green" type="button" onClick={async()=>{try{await navigator.clipboard.writeText(resultat.cle);notifier("Clé copiée.")}catch{notifier("Affichez la clé en privé puis sélectionnez le champ et copiez-la.")}}}>Copier la clé</button>
      <button className="btn light" type="button" aria-pressed={visible} onClick={()=>montrer(!visible)}>{visible?"Masquer la clé":"Afficher la clé"}</button>
      <button className="btn light" type="button" onClick={()=>{retour(null); notifier("")}}>J’ai conservé la clé</button>
    </div>}
    <p role="status">{alerte}</p>
    <ul>{membres.map(m=><li key={m.id}><strong>{m.id}</strong> · {m.role==="admin"?"Administrateur":m.actif?"Relecteur actif":"Accès révoqué"} {m.actif&&m.role==="relecteur"&&<button type="button" className="btn light" disabled={occupe} onClick={()=>{if(confirm("Révoquer définitivement l’accès de "+m.id+" ? Les avis passés seront conservés."))void agir({action:"revoquer",id:m.id})}}>Révoquer</button>}</li>)}</ul>
  </details>
}
