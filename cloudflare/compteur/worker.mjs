import html from "./tableau.html";
import {servir, nettoyer} from "./service.mjs";

export default {
  fetch(req,env) {return servir(req,env,html);},
  async scheduled(e,env) {await nettoyer(env,e.scheduledTime);}
};
