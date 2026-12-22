import { localiser, libelleCode, rechercherLieux } from "../lib/postal.mts";
import { annuaireActuel } from "../lib/annuaire-client";
import { deptInfo, isCommune } from "../lib/catalogue-format";
import type { Commune } from "../lib/catalogue";
// La compilation n’en garde que les lieux absents de l’annuaire actuel.
import lieux from "../public/donnees/campagnes.json";

const situer=(texte:string,[code,,dept]:Commune)=>
  [dept&&(deptInfo[dept]?.[0]||"")+" ("+dept+")",isCommune(code) ? libelleCode(texte,code) : "autre collectivité"].filter(Boolean).join(" · ");
export async function suggestions(texte:string,dept:string){
  return localiser(await annuaireActuel(),texte,dept,true).slice(0,12).map(c=>[c[0],c[1],situer(texte,c)]);
}
export async function rechercher(texte:string,dept:string,saisie:boolean,choix:string){
  const annuaire=await annuaireActuel(), noms=new Map(annuaire.map(c=>[c[0],c[1]]));
  const {postal,exacts,proches}=rechercherLieux(annuaire,lieux as unknown as Commune[],texte,dept,saisie,choix);
  // Seules les communes actuelles ont leur propre page.
  const decrire=(c:Commune)=>{
    const actuel=noms.get(c[0]);
    return [actuel ? "./commune-"+c[0]+".html" : "./commune.html?code="+encodeURIComponent(c[0]),c[1],
      situer(texte,c)+(actuel&&actuel!==c[1] ? " · aujourd’hui "+actuel : "")];
  };
  return {postal,exacts:exacts.map(decrire),proches:proches.map(decrire)};
}
export {annuaireActuel as preparer};
