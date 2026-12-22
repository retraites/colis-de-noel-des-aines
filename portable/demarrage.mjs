// Les liens et formulaires GET du HTML pré-rendu fonctionnent sans charger le catalogue.
const local=location.pathname.match(/\/commune-([0-9]{5}|2[AB][0-9]{3})\.html$/);
const page=local?"commune":location.pathname.split("/").pop()?.replace(/\.html$/,"")||"index";
const query=new URLSearchParams(location.search), racine=document.getElementById("panier");
if(local)query.set("code",local[1]);
if(!local && page==="commune" && query.size===1 && /^(?:[0-9]{5}|2[AB]\d{3})$/.test(query.get("code"))){
 const lien=document.createElement("link"); lien.rel="canonical";
 lien.href="https://colisnoelretraites.fr/commune-"+query.get("code")+".html";
 document.head.append(lien);
}
let feuille;
function stylesComplets(){
  if(feuille)return;
  feuille=document.createElement("link");feuille.rel="stylesheet";feuille.href="__STYLES__";
  feuille.addEventListener("error",()=>{feuille.remove();feuille=null},{once:true});
  document.head.append(feuille);
}
const application=()=>{if(!["missions","relecture"].includes(page))stylesComplets();return import("__APPLICATION__")};
const interactives=new Set(["missions","relecture","contribuer","alertes"]);
const detail=["fiche","marche","commune"].includes(page);
function ancre(){
  if(!location.hash)return;
  try {document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()}catch{}
}
function neige(){
  const b=document.querySelector(".bouton-neige");if(!b)return;
  const cle="colis-noel:neige";let actif=true;
  try{actif=localStorage.getItem(cle)!=="off"}catch{}
  const chute=document.createElement("div");chute.className="chute-neige";chute.setAttribute("aria-hidden","true");
  const petit=matchMedia("(max-width:700px)"), reduire=matchMedia("(prefers-reduced-motion: reduce)");
  function ajouterFlocons(){
   if(petit.matches || chute.childElementCount)return;
   for(let i=0;i<36;i++) {
    const s=document.createElement("span"),t=i%5?2+i%4:11+i%7,d=18+i*7%13;
    s.style.cssText="left:"+(i*75.4878+7)%100+"%;width:"+t+"px;height:"+t+"px;opacity:.62;animation-duration:"+d+"s,"+(4+i%5)+"s;animation-delay:-"+(d*((i*.56984+.21)%1))+"s;--brise:"+(i%2?1:-1)*(12+i*11%24)+"px";
    if(i%5===0&&b.firstElementChild){const svg=b.firstElementChild.cloneNode(true);svg.setAttribute("width",t);svg.setAttribute("height",t);s.append(svg)}
    chute.append(s);
   }
  }
  function appliquer(){
    b.disabled=false;b.title=(actif?"Désactiver":"Activer")+" la neige";b.setAttribute("aria-pressed",String(actif));
    if(actif&&!reduire.matches){
      ajouterFlocons();
      if(!chute.isConnected)document.body.append(chute);
    }else chute.remove()
  }
  petit.addEventListener("change",appliquer);
  reduire.addEventListener("change",appliquer);
  b.onclick=()=>{actif=!actif;try{localStorage.setItem(cle,actif?"on":"off")}catch{}appliquer()};
  appliquer();
}
// Chaque commune a sa propre page, légère. L'annuaire suffit pour la trouver.
// Seuls les filtres d'année et d'état demandent tout le registre.
let annuaire;
function ouvrirAnnuaire(){
  return annuaire??=import("__SUGGESTIONS__").catch(erreur=>{annuaire=null;throw erreur});
}
async function chercher(champs){
  const q=(champs.get("q")||"").trim();
  if(!q||["annee","statut","page"].some(nom=>champs.get(nom)))return null;
  const agence=await ouvrirAnnuaire();
  return agence.rechercher(q,champs.get("departement")||"",champs.get("saisie")==="1",champs.get("code")||"");
}
function recherche(){
 const champ=document.querySelector('input[role="combobox"][name="q"]');
 if(!champ)return;
 const liste=document.getElementById(champ.getAttribute('aria-controls'));
 if(!liste)return;
 let actif=-1,code,version=0,envoi=false;
 // Une réponse tardive ne doit pas rouvrir une liste fermée ou remplacée.
 const fermer=()=>{version++;actif=-1;liste.hidden=true;champ.setAttribute("aria-expanded","false");champ.removeAttribute("aria-activedescendant")};
 async function actualiser(){
  fermer();
  if(code) {code.remove();code=null;const n=champ.form.elements.saisie;if(n)n.disabled=false}
  const demande=version,q=champ.value.trim();if(q.length<2)return;
  stylesComplets();
  try{
   const agence=await ouvrirAnnuaire();if(demande!==version)return;
   const rows=await agence.suggestions(q,champ.form.elements.departement?.value||"");
   if(demande!==version||document.activeElement!==champ||q!==champ.value.trim())return;
   liste.replaceChildren();
   for(const [id,ville,info]of rows.slice(0,12)){
    const li=document.createElement("li");li.setAttribute("role","option");li.setAttribute("aria-selected","false");li.id=champ.id+'-'+liste.children.length;
    const fort=document.createElement("strong"),span=document.createElement("span");fort.textContent=ville;span.textContent=info;li.append(fort," ",span);
    li.onmousedown=e=>e.preventDefault();
    li.onclick=()=>{fermer();if(champ.closest('.hero-lookup'))location.assign("./commune-"+id+".html");
    else{champ.value=ville;code=document.createElement("input");code.type="hidden";code.name="code";code.value=id;champ.form.append(code);const saisie=champ.form.elements.saisie;if(saisie)saisie.disabled=true;champ.focus()}};
    liste.append(li)
   }
   liste.hidden=!liste.children.length;champ.setAttribute("aria-expanded",String(!liste.hidden))
  }catch{if(demande===version)fermer()}
 }
 champ.form.elements.departement?.addEventListener("change",()=>{
   fermer();if(code){code.remove();code=null;champ.value="";const saisie=champ.form.elements.saisie;if(saisie)saisie.disabled=false}
 });
 champ.addEventListener("input",actualiser);champ.addEventListener("blur",fermer);
 champ.addEventListener("focus",()=>{
  // Prendre de l'avance sur la saisie. Un échec laisse le formulaire GET utilisable.
  ouvrirAnnuaire().then(agence=>agence.preparer()).catch(()=>{});
  if(!code&&champ.value)actualiser();
 });
 champ.form.addEventListener("submit",async e=>{
  if(!champ.value.trim())return;
  e.preventDefault();if(envoi)return;
  envoi=true;fermer();
  const bouton=champ.form.querySelector(".btn");bouton?.setAttribute("aria-busy","true");
  const r=await chercher(new FormData(champ.form)).catch(()=>null);
  envoi=false;bouton?.removeAttribute("aria-busy");
  // Les homonymes, les filtres et les noms inconnus passent par la page de recherche.
  if(r?.exacts.length===1)location.assign(r.exacts[0][0]);else champ.form.submit();
 });
 champ.addEventListener("keydown",e=>{
  if(e.isComposing)return;
  if(e.key==="Escape")return fermer();
  if(liste.hidden)return;
  if(e.key==="Enter"&&actif>=0){e.preventDefault();liste.children[actif].click();return}
  if(!["ArrowUp","ArrowDown"].includes(e.key))return;e.preventDefault();
  const n=liste.children.length;actif=e.key==="ArrowDown"?(actif+1)%n:actif<=0?n-1:actif-1;
  for(let i=0;i<n;i++)liste.children[i].setAttribute("aria-selected",String(i===actif));
  champ.setAttribute('aria-activedescendant',liste.children[actif].id);liste.children[actif].scrollIntoView({block:'nearest'});
 })
}
// La page de recherche contient d'avance les dernières campagnes. Ne pas les laisser
// passer pour la réponse pendant que l'annuaire ou le registre se charge.
let annonce,registreAttendu=false;
function annoncer(titre,texte,lieux=[]){
  const zone=document.getElementById("campagnes");if(!zone)return;
  if(!annonce){
    const p=document.createElement("p");p.className="senior-count";
    annonce=document.createElement("div");annonce.setAttribute("role","status");
    annonce.append(document.createElement("h2"),p);zone.replaceChildren(annonce);
  }
  annonce.children[0].textContent=titre;annonce.children[1].textContent=texte;
  if(!lieux.length)return;
  const liste=document.createElement("ul");liste.className="panel senior-choix";
  for(const [adresse,nom,info]of lieux){
    const li=document.createElement("li"),a=document.createElement("a"),fort=document.createElement("strong"),span=document.createElement("span");
    a.href=adresse;fort.textContent=nom;span.textContent=info;a.append(fort," ",span);li.append(a);liste.append(li);
  }
  zone.append(liste);
}
// Vrai lorsque la réponse est donnée sans charger le registre.
async function repondre(){
  const champs=["q","departement","annee","statut"];
  if(![...champs,"page"].some(nom=>query.get(nom)))return true;
  const formulaire=document.querySelector(".senior-search");
  for(const nom of champs){
    const champ=formulaire?.elements[nom],valeur=query.get(nom)||"";
    if(champ){champ.value=valeur;if(champ.value!==valeur)champ.value=""}
  }
  annoncer("Recherche en cours…","Lecture de l’annuaire des communes.");
  const r=await chercher(query).catch(()=>null);
  if(!r){
    registreAttendu=true;
    annoncer("Recherche en cours…","Lecture de toutes les fiches. Avec une connexion lente, comptez une vingtaine de secondes.");
    return false;
  }
  const {postal,exacts,proches}=r;
  // Ne rien charger d'autre pendant que la page de la commune s'ouvre.
  if(exacts.length===1){location.replace(exacts[0][0]);return new Promise(()=>{})}
  if(exacts.length)annoncer(postal ? "Plusieurs communes correspondent à ce code" : "Plusieurs communes portent ce nom","Choisissez la vôtre.",exacts);
  else if(proches.length)annoncer("Aucune commune ne correspond exactement","Voici les plus proches.",proches);
  else annoncer("Aucune commune trouvée","Vérifiez le nom, le code postal ou le département, puis relancez la recherche.");
  return true;
}
// Le dire à la place de la réponse attendue, pas en haut de page. Le formulaire GET reste utilisable.
function signalerPanne(){
  if(registreAttendu)return annoncer("Recherche interrompue","Vérifiez la connexion, puis relancez la recherche.");
  const msg=document.createElement('p');msg.setAttribute('role','alert');msg.className='wrap';msg.textContent='Certains outils sont indisponibles. Vérifiez la connexion puis rechargez cette page.';racine.prepend(msg);
}
async function demarrer(){
 if(page==="index")document.addEventListener("pointerdown",event=>{
   if(event.target.closest?.(".atlas-apercu")&&!event.target.closest(".atlas-direct"))document.documentElement.setAttribute("data-carte-demandee","");
 },{passive:true});
 let suivis=false;
 try{suivis=!!localStorage.getItem("panier-public:alertes:v1:"+new URL("./",location.href).pathname)}catch{}
 if(page==="missions" && !suivis){
   try {
     const interfaceMissions=await import("__PARTICIPATION__");
     interfaceMissions.activer();
   } catch {return application()}
   requestAnimationFrame(neige);ancre();return;
 }
 if(detail && query.size && !(local && racine.dataset.dossier && !query.has("annee"))){
   const chargement=racine.querySelector("[data-attente]");
   if(chargement){chargement.setAttribute("role","status");chargement.textContent="Ouverture du dossier…"}
   const fragment=await lireFragment(page,query);
   if(!fragment)return application();
   const main=racine.querySelector("main");
   const debut=fragment.indexOf("<main"),fin=fragment.lastIndexOf("</main>");
   if(!main||debut<0||fin<=debut)return application();
   // La page d'une commune sans fiche arrive sans en-tête ni pied de page.
   if(racine.querySelector("header"))main.outerHTML=fragment.slice(debut,fin+7);
   else{racine.innerHTML=fragment;racine.dataset.prerendu="1"}
   racine.dataset.fragment="1";
   const titre=racine.querySelector('h1')?.textContent?.trim();if(titre&&!local)document.title=titre+" · Colis de Noël";
   ancre();
 }
 const repondu=page==="seniors"&&query.size>0&&await repondre();
 if(interactives.has(page)||(!detail&&page!=="index"&&query.size&&!repondu)||suivis){
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return application()
 }
 requestAnimationFrame(()=>neige());recherche();
 if(page==="index"){
   const zone=document.querySelector(".register");
   if(zone){
    let actif=false;
    const charger=async()=>{
      if(actif)return;actif=true;obs?.disconnect();
      // Dès que la consultation commence, charger les ressources indépendantes
      // en parallèle sans attendre l'exécution de React ou la création de Leaflet.
      if(!document.documentElement.hasAttribute("data-criteres") && zone.querySelector(".atlas-apercu")){
        const fichiers=/* CARTE_JS */ [];
        for(const nom of [...fichiers,"donnees/carte/metropole.geojson","donnees/carte/reperes-metropole.json"]){
          const lien=document.createElement("link");
          lien.rel=nom.endsWith(".js")?"modulepreload":"preload";
          if(lien.rel==="preload")lien.as="fetch";
          lien.crossOrigin="anonymous";lien.href="./"+nom;
          document.head.append(lien);
        }
      }
      try{stylesComplets();await import("__REGISTRE__");zone.removeEventListener("click",memoriser)}catch{actif=false;zone.setAttribute("aria-busy","false");zone.insertAdjacentHTML("afterbegin",'<p role="alert">Chargement impossible. <a href="./index.html#registre">Réessayer</a></p>')}
    };
    const obs='IntersectionObserver'in window?new IntersectionObserver(es=>{if(es.some(x=>x.isIntersecting))charger()}):null;
    if(obs && !query.size && location.hash!=="#registre")obs.observe(zone.querySelector(".searchbox")||zone);else charger();
    zone.addEventListener("focusin",charger,{once:true});
    zone.addEventListener("pointerenter",charger,{once:true});
    // Conserver une commande actionnée avant l’arrivée du catalogue.
    function memoriser(event){
      const bouton=event.target.closest("button");if(!bouton||bouton.disabled||bouton.closest(".atlas-direct"))return;
      const indice=Array.from(zone.querySelectorAll("button:not(.atlas-direct button)")).indexOf(bouton);
      if(indice<0)return;
      const support=zone.parentElement;
      support.dataset.commande=String(indice);
      bouton.setAttribute("aria-busy","true");charger();
    }
    zone.addEventListener("click",memoriser);
   }
 }
 if(detail&&query.size){
   const donnerLaMain=()=>{stylesComplets();return import("__FICHE__")};
   const main=document.querySelector("main");
   if(main){
     const cible=main.querySelector(".actions-ville button");
     if(cible)cible.disabled=false;
     const montage=e=>{const action=e.target.closest('.actions-ville button');if(!action||action.closest("[data-actif]"))return;e.preventDefault();const parent=action.closest('.actions-ville');if(!parent||parent.dataset.actif)return;parent.dataset.actif="oui";action.setAttribute("aria-busy","true");donnerLaMain().then(m=>m.activer(parent)).catch(()=>{delete parent.dataset.actif;action.removeAttribute("aria-busy")})};
     main.addEventListener("click",montage);
     const mairie=main.querySelector("[data-mairie]");
     if(mairie)fetch("./donnees/sites-mairies/"+encodeURIComponent(mairie.dataset.dept)+".json").then(r=>r.ok?r.json():{}).then(d=>{
       const adresses=d[mairie.dataset.mairie]; if(!adresses)return;
       const p=document.createElement("p");p.className="audit-site";adresses.forEach((v,n)=>{if(!/^https?:\/\//i.test(v))return;const a=document.createElement("a");a.href=v;a.rel="noopener noreferrer";a.target="_blank";a.textContent=n?"Coordonnées sur Service-Public.fr":"Site de la mairie";p.append(a," ")});mairie.replaceChildren(p)
     }).catch(()=>{});
   }
 }
}
demarrer().catch(signalerPanne)
