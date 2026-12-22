import { recomposer } from "./lire-fragment.mjs";

// En deçà, un renvoi prend autant de place que le texte qu'il remplace.
const court = 24;
// Au-delà, chercher plus loin les reprises d'une même balise ne fait plus rien gagner.
const reprises = 24;

// Les pages d'un lot répètent presque tout leur balisage. Il est écrit une seule fois
// dans un passage commun, et chaque page garde ses propres textes et des renvois.
// Une « balise » désigne ici une balise entière ou le texte entre deux balises.
export function rangerLot(pages) {
  const decoupees = Object.entries(pages).map(([id,html])=>[id,html.match(/<[^>]*>|[^<]+/g)||[]]);
  const presences = new Map();
  for (const [,balises] of decoupees) {
    for (const b of new Set(balises)) presences.set(b,(presences.get(b)||0)+1);
  }
  const rangees=[], debuts=[0], places=new Map();
  let commun="";

  function ranger(balise) {
    if (!places.has(balise)) places.set(balise,[]);
    if (places.get(balise).length<reprises) places.get(balise).push(rangees.length);
    rangees.push(balise);
    commun+=balise;
    debuts.push(commun.length);
  }
  // Le plus long passage déjà rangé qui se retrouve dans la page à partir d'ici.
  function reprendre(balises,i) {
    let place=0, nombre=0;
    for (const p of places.get(balises[i])||[]) {
      let n=1;
      while (i+n<balises.length && rangees[p+n]===balises[i+n]) n++;
      if (n>nombre) { place=p; nombre=n; }
    }
    return {nombre,position:debuts[place],longueur:debuts[place+nombre]-debuts[place]};
  }

  const corps=Object.create(null);
  for (const [id,balises] of decoupees) {
    const morceaux=[];
    const ecrire=texte=>{
      if (typeof morceaux.at(-1)==="string") morceaux[morceaux.length-1]+=texte;
      else morceaux.push(texte);
    };
    const renvoyer=(position,longueur)=>{
      const [p,l]=morceaux.slice(-2);
      if (typeof l==="number" && p+l===position) morceaux[morceaux.length-1]+=longueur;
      else morceaux.push(position,longueur);
    };
    for (let i=0; i<balises.length;) {
      const connu=reprendre(balises,i);
      if (connu.longueur>=court) {
        renvoyer(connu.position,connu.longueur);
        i+=connu.nombre;
        continue;
      }
      // Balisage que d'autres pages partagent, jusqu'au prochain passage déjà rangé.
      let fin=i;
      while (fin<balises.length && presences.get(balises[fin])>1 &&
        (fin===i || reprendre(balises,fin).longueur<court)) fin++;
      const nouveau=balises.slice(i,fin).join("");
      if (nouveau.length>=court) {
        renvoyer(commun.length,nouveau.length);
        balises.slice(i,fin).forEach(ranger);
        i=fin;
      } else ecrire(balises[i++]);
    }
    corps[id]=morceaux;
  }
  // Aucune page ne doit changer d'un seul caractère.
  for (const id in pages) {
    if (recomposer(commun,corps[id])!==pages[id]) throw Error("Page altérée par le rangement "+id);
  }
  return {commun,corps};
}
