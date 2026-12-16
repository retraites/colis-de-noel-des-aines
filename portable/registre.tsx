import { createRoot } from "react-dom/client";
import { Registre } from "../interface/registre";
import { SuiviProvider } from "../interface/alertes";
const cible=document.getElementById("registre-actif")!;
const champ=cible.querySelector<HTMLInputElement>(".searchbox input");
const saisie=champ?.value;
const focus=champ&&document.activeElement===champ;
const section=cible.querySelector(".register");
const observer=new MutationObserver(()=>{
 if(section?.isConnected)return;
 observer.disconnect();
 const commande=cible.dataset.commande;
 delete cible.dataset.commande;
 if(commande!==undefined){
   const bouton=cible.querySelectorAll<HTMLButtonElement>(".register button")[Number(commande)];
   if(bouton)requestAnimationFrame(()=>{bouton.focus();bouton.click()});
   return;
 }
 if(!focus)return;
 const input=cible.querySelector<HTMLInputElement>(".searchbox input"); input?.focus();
 if(saisie&&input){ Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(input,saisie);input.dispatchEvent(new Event("input",{bubbles:true}))}
});
observer.observe(cible,{childList:true});

createRoot(cible).render(<SuiviProvider><Registre /></SuiviProvider>);
