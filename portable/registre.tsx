import { hydrateRoot } from "react-dom/client";
import { Registre } from "../interface/registre";
import { SuiviProvider } from "../interface/alertes";
const cible=document.getElementById("registre-actif")!;
const champ=cible.querySelector<HTMLInputElement>(".searchbox input");
const saisie=champ?.value;
const focus=champ&&document.activeElement===champ;
// Conserver le <picture> déjà décodé. Le reconstruire déclenche une seconde
// requête, visible comme un écran vide sur une connexion lente.
cible.querySelector("button[aria-busy=true]")?.removeAttribute("aria-busy");
const observer=new MutationObserver(()=>{
 if(cible.querySelector(".register[data-initial]"))return;
 observer.disconnect();
 const commande=cible.dataset.commande;
 delete cible.dataset.commande;
 if(commande!==undefined){
   const bouton=cible.querySelectorAll<HTMLButtonElement>(".register button:not(.atlas-direct button)")[Number(commande)];
   if(bouton)requestAnimationFrame(()=>{bouton.focus();bouton.click()});
   return;
 }
 if(!focus)return;
 const input=cible.querySelector<HTMLInputElement>(".searchbox input"); input?.focus();
 if(saisie&&input){ Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(input,saisie);input.dispatchEvent(new Event("input",{bubbles:true}))}
});
observer.observe(cible,{childList:true,subtree:true,attributes:true,attributeFilter:["data-initial"]});

hydrateRoot(cible,<SuiviProvider><Registre /></SuiviProvider>);
