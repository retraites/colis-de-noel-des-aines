import postcss from "postcss";

export function classesHtml(html, classes=new Set()) {
  for (const [, liste] of html.matchAll(/ class="([^"]+)"/g)) {
    for (const classe of liste.split(/\s+/)) classes.add(classe);
  }
  return classes;
}

// Les classes de toutes les fiches sont relevées à la construction. Garder les sélecteurs
// globaux et les sélecteurs complexes dès qu'une des classes peut correspondre.
// Les vues interactives demandent aussi la feuille Vite complète, mise en cache entre pages.
export function stylesInitiaux(css, html, supplement=[], page="") {
  const classes=classesHtml(html, new Set(["chute-neige","audit-site","senior-choix",...supplement]));
  if(page==="missions"||page==="relecture"){
    const prefixes=page==="missions" ? ["mi-","lot-"] : ["rel-","espace-acces"];
    for(const [,nom] of css.matchAll(/\.([A-Za-z_-][\w-]*)/g)) {
      if(prefixes.some(p=>nom.startsWith(p))) classes.add(nom);
    }
    for(const commun of ["field","btn","green","light","detailpanel","panel","outil-nav","incident-alerte","visually-hidden"])classes.add(commun);
  }
  const feuille=postcss.parse(css);
  feuille.walkRules(regle=>{
    if (regle.selectors.every(selecteur=>{
      if (selecteur.includes(":not(") || selecteur.includes(":is(") || selecteur.includes(":where(")) return false;
      const noms=[...selecteur.matchAll(/\.([a-zA-Z_-][\w-]*)/g)];
      return noms.length>0 && noms.every(([,nom])=>!classes.has(nom));
    })) regle.remove();
  });
  feuille.walkAtRules(r=>{if(r.nodes && !r.nodes.length) r.remove()});
  return feuille.toString();
}
