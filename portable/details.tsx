import {useEffect, useRef} from "react";
import {createRoot} from "react-dom/client";
import {Partage} from "../interface/partage";
import {ActionsCommune, SuiviProvider} from "../interface/alertes";
function Initialiser({el}:{el:HTMLElement}){
 const lance=useRef(false);
 useEffect(()=>{
  if(lance.current)return;
  function envoyer(){const bouton=el.querySelector<HTMLButtonElement>("button:not(:disabled)");if(!bouton||lance.current)return;
   lance.current=true;observer.disconnect();bouton.focus();bouton.click()}
  const observer=new MutationObserver(envoyer);observer.observe(el,{attributes:true,subtree:true,childList:true});
  envoyer();return ()=>observer.disconnect()
 },[]);return null
}
export function activer(parent:HTMLElement){
 const params=parent.dataset.partage && JSON.parse(parent.dataset.partage);
 if(!params)parent.classList.remove("actions-ville");
 createRoot(parent).render(<SuiviProvider>{params?<Partage {...params}/>:<ActionsCommune code={parent.dataset.code!}/>}<Initialiser el={parent}/></SuiviProvider>);
}
