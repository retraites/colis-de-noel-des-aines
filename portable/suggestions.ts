import { localiser, libelleCode } from "../lib/postal.mts";
import { annuaireActuel } from "../lib/annuaire-client";
import { deptInfo } from "../lib/catalogue-format";
export async function suggestions(texte:string,dept:string){
  return localiser(await annuaireActuel(),texte,dept,true).slice(0,12).map(c=>[c[0],c[1],(deptInfo[c[2]]?.[0]||"")+" ("+c[2]+") · "+libelleCode(texte,c[0])]);
}
