// Fonction autonome insérée au moment de publier, avant le <picture> de la carte.
// Elle ne dépend ni du catalogue des campagnes ni de la bibliothèque de zoom.
export function activerPoints(couche, donnees, normaliser) {
  if (document.documentElement.hasAttribute("data-criteres")) return;
  const {communes, cadres, zones, depts, fiches, archives} = donnees;
  const element = (tag, texte) => {
    const e = document.createElement(tag);
    if (texte !== undefined) e.textContent = texte;
    return e;
  };
  const lien = (href, texte) => {
    const a = element("a", texte);
    a.href = href;
    return a;
  };
  const dossier = code => "./commune.html?code=" + encodeURIComponent(code);
  const nombre = n => n.toLocaleString("fr-FR") + (n === 1 ? " commune" : " communes");

  // Un dialogue indépendant garde la saisie et le lien sous le doigt pendant
  // que le registre s'installe et que le fond interactif prend la relève.
  function ouvrir(villes, zone, clavier) {
    const groupe = villes.length > 1;
    const [code, nom] = zone || villes[0];
    const dialogue = element("dialog");
    dialogue.dataset.panneauDirect = "";
    dialogue.setAttribute("aria-labelledby","atlas-titre-direct");
    const entete = element("header");
    const titre = element("h2", groupe ? nombre(villes.length) : nom);
    titre.id = "atlas-titre-direct";
    const fermer = element("button","×");
    fermer.type = "button";
    fermer.dataset.fermer = "";
    fermer.setAttribute("aria-label","Fermer");
    fermer.onclick = () => dialogue.close();
    entete.append(titre,fermer);
    dialogue.append(entete);
    const liste = element("div");
    liste.dataset.liste = "";
    const ul = element("ul");
    if (groupe) {
      const departement = code => depts[code.slice(0,2)] || code.slice(0,2);
      let resultats = villes, depart = 0;
      const suite = element("button");
      suite.type = "button";
      suite.dataset.suite = "";
      function remplir() {
        const lignes = document.createDocumentFragment();
        for (const [code,nom,remise] of resultats.slice(depart, depart ? depart+30 : 12)) {
          const li = element("li");
          const a = lien(dossier(code));
          const signe = element("i");
          signe.className = "atlas-dot " + (remise ? "remise" : "autre");
          const texte = element("span", nom);
          texte.append(element("small",departement(code) + " · " + code));
          a.append(signe,texte,element("b","Dossier ›"));
          a.setAttribute("aria-label","Dossier de " + nom + " (" + code + ") · " +
            (remise ? "Remise attestée" : "Remise à établir"));
          li.append(a);
          for (const [ancien,ville,an] of archives[code] || []) {
            const archive = lien(dossier(ancien)+"&annee="+an,"Dossier de "+ville+" en "+an);
            archive.className = "atlas-archive";
            li.append(archive);
          }
          lignes.append(li);
        }
        ul.append(lignes);
        depart = ul.childElementCount;
        suite.textContent = "Voir plus · " + depart + " sur " + resultats.length;
        suite.hidden = depart >= resultats.length;
      }
      suite.onclick = e => {
        const prochain = depart;
        remplir();
        if (!e.detail) ul.children[prochain]?.firstElementChild.focus();
      };
      const vide = element("p","Aucune commune de ce groupe ne correspond.");
      vide.hidden = true;
      titre.setAttribute("aria-live","polite");
      liste.append(ul, suite, vide);
      remplir();
      if (villes.length > 4) {
        const champ = element("input");
        champ.type = "search";
        champ.placeholder = "Nom ou code Insee";
        champ.setAttribute("aria-label","Filtrer les communes du groupe par nom ou code Insee");
        champ.autocomplete = "off";
        let index;
        champ.oninput = () => {
          index ??= villes.map(([code,nom]) => normaliser([nom,code,departement(code),
            ...(archives[code] || []).flat()].join(" ")));
          const mots = normaliser(champ.value).split(" ").filter(Boolean);
          resultats = villes.filter((_,i)=>mots.every(m=>index[i].includes(m)));
          titre.textContent = nombre(resultats.length) + (mots.length ? " sur "+villes.length : "");
          ul.replaceChildren();
          depart = 0;
          remplir();
          vide.hidden = resultats.length > 0;
          liste.scrollTop = 0;
        };
        champ.onkeydown = e => {
          if (e.isComposing) return;
          const premier = ul.querySelector("a");
          if (e.key === "ArrowDown" && premier) {e.preventDefault();premier.focus();}
          if (e.key === "Enter" && resultats.length === 1) premier?.click();
        };
        if (clavier && !matchMedia("(pointer:coarse)").matches) champ.autofocus = true;
        dialogue.append(champ);
      }
    } else {
      const a = lien(dossier(code),zone ? "Ouvrir le dossier du territoire" : "Ouvrir le dossier communal");
      a.dataset.dossier = "";
      liste.append(a,ul);
      for (const [an,id,titre] of fiches[code]) {
        const li = element("li");
        li.append(lien("./fiche.html?id="+encodeURIComponent(id),an+" · "+titre));
        ul.append(li);
      }
    }
    dialogue.append(liste);
    dialogue.onclick = e => {
      if (e.target !== dialogue) return;
      const r = dialogue.getBoundingClientRect();
      if (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) dialogue.close();
    };
    dialogue.onclose = () => {
      dialogue.remove();
      if (clavier && !couche.isConnected) document.querySelector(".atlas-map")?.focus({preventScroll:true});
    };
    document.body.append(dialogue);
    dialogue.showModal();
  }

  // Les positions utilisent l'échelle de l'image centrée en object-fit: cover.
  // Une rotation peut changer l'image, donc aussi la composition de ses groupes.
  let format = -1;
  function dessiner() {
    const i = matchMedia("(max-width:520px)").matches ? 0 : matchMedia("(max-width:1040px)").matches ? 1 : 2;
    if (format === i) return;
    format = i;
    const {largeur,hauteur,groupes,territoires} = cadres[i];
    couche.style.setProperty("--pas","max(100cqw / "+largeur+", 100cqh / "+hauteur+")");
    const points = groupes.map(()=>[]);
    for (const commune of communes) points[commune[3+i]].push(commune);
    const boutons = document.createDocumentFragment();
    function ajouter([x,y], villes, zone) {
      const bouton = element("button");
      bouton.type = "button";
      bouton.dataset.type = zone ? "territoire" : villes.length === 1 ? "commune" : "groupe";
      bouton.style.left = "calc(50% + "+x+" * var(--pas))";
      bouton.style.top = "calc(50% + "+y+" * var(--pas))";
      bouton.tabIndex = boutons.childElementCount ? -1 : 0;
      bouton.setAttribute("aria-haspopup","dialog");
      bouton.setAttribute("aria-label",zone ? zone[2]+" · "+zone[1] :
        villes.length === 1 ? villes[0][1]+" · Ouvrir les fiches" : "Voir les "+nombre(villes.length)+" du groupe");
      bouton.onclick = e => {
        e.stopPropagation();
        ouvrir(villes,zone,e.detail === 0);
      };
      boutons.append(bouton);
    }
    groupes.forEach((pos,n)=>ajouter(pos,points[n]));
    territoires.forEach((pos,n)=>ajouter(pos,[],zones[n]));
    couche.replaceChildren(boutons);
  }
  dessiner();
  new ResizeObserver(dessiner).observe(couche);
  couche.onkeydown = e => {
    const dir = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if (!dir) return;
    e.preventDefault();
    let cible, score = Infinity;
    for (const b of couche.children) {
      const x = b.offsetLeft-e.target.offsetLeft, y = b.offsetTop-e.target.offsetTop;
      const d = x*dir[0]+y*dir[1];
      if (d <= 0) continue;
      const cout = (x*x+y*y)/d;
      if (cout < score) {score=cout;cible=b;}
    }
    if (cible) {
      e.target.tabIndex = -1;
      cible.tabIndex = 0;
      cible.focus({preventScroll:true});
    }
  };
  function liberer() {
    if (!couche.hasAttribute("data-appui") && !couche.querySelector(":focus-visible")) {
      couche.dispatchEvent(new Event("atlas-libre"));
    }
  }
  couche.addEventListener("focusout", () => requestAnimationFrame(liberer));
  couche.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    couche.dataset.appui = "";
    const fin = new AbortController();
    const terminer = () => {
      fin.abort();
      // Le clic suit pointerup, y compris sur les écrans tactiles.
      requestAnimationFrame(()=>{delete couche.dataset.appui;liberer();});
    };
    for (const type of ["pointerup","pointercancel","blur"]) {
      window.addEventListener(type,terminer,{signal:fin.signal});
    }
  };
}
