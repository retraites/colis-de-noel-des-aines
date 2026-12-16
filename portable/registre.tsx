import { createRoot } from "react-dom/client";
import { Registre } from "../interface/registre";
import { SuiviProvider } from "../interface/alertes";
const cible=document.getElementById("registre-actif")!;
const champ=cible.querySelector<HTMLInputElement>(".searchbox input");
const saisie=champ?.value;
const focus=champ&&document.activeElement===champ;
createRoot(cible).render(<SuiviProvider><Registre /></SuiviProvider>);
if(focus)requestAnimationFrame(()=>{
 const input=cible.querySelector<HTMLInputElement>(".searchbox input"); input?.focus();
 if(saisie&&input){ Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(input,saisie);input.dispatchEvent(new Event("input",{bubbles:true}))}
});
