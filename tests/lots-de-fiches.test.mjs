import assert from "node:assert/strict";
import { test } from "node:test";
import { fichierFragment, lireFragment, recomposer, remplir } from "../portable/lire-fragment.mjs";
import { rangerLot } from "../portable/ranger-lot.mjs";
import { modeleSansFiche, valeurs } from "../portable/communes-sans-fiche.mjs";

const icone = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799"></path></svg>';
const page = (ville, extra = "") => '<main class="wrap" id="contenu"><h1>' + ville + '<!-- --> <em>2026</em></h1><p>' + icone +
  'Distribution annoncée</p>' + extra + '<a class="btn light" href="./commune.html?code=' + ville.length + '">Voir l’historique</a></main>';

test("Un lot rangé rend chaque page au caractère près et n’écrit qu’une fois le balisage partagé", () => {
  const pages = {
    "75056":page("Paris"), "2A004":page("Ajaccio", "<p>Colis &amp; repas 🎄</p><p></p>"), copie:page("Paris"),
    unique:"<main>Rien de commun</main>", texte:"Sans balise", vide:"",
  };
  for (let i=0; i<20; i++) pages["f"+i] = page("Ville n° "+i, i%3 ? "" : "<ul><li>Pièce " + i + "</li></ul>" + icone);
  const lot = rangerLot(pages);
  assert.deepEqual(Object.keys(lot.corps), Object.keys(pages));
  for (const id in pages) assert.equal(recomposer(lot.commun, lot.corps[id]), pages[id], id);
  assert.equal(lot.commun.split(icone).length, 2);
  assert.ok(JSON.stringify(lot).length < JSON.stringify(pages).length/2);
  // Un lot inchangé doit garder la même empreinte d'une édition à l'autre.
  assert.equal(JSON.stringify(rangerLot(pages)), JSON.stringify(lot));
});

test("Une page que le rangement altérerait arrête la publication", () => {
  assert.throws(() => rangerLot({a:"<main>Balise ouverte <"}), /altérée/);
});

test("Le lecteur recompose la fiche demandée et refuse un lot incomplet ou inattendu", async t => {
  const id = "75056-2026-colis", debut = '<a href="#contenu">Aller au contenu</a><header></header>', fin = "<footer></footer>";
  const pages = {[id]:page("Paris"), "2A004-2026-colis":page("Ajaccio")};
  const lot = {debut, fin, ...rangerLot(pages)};
  const {fetch} = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  const lire = (contenu, cle = id) => {
    globalThis.fetch = async url => {
      assert.equal(url, "./fiches/" + fichierFragment("fiche", cle));
      return Response.json(contenu);
    };
    return lireFragment("fiche", new URLSearchParams({id:cle}));
  };
  assert.equal(await lire(lot), debut + pages[id] + fin);
  assert.equal(await lire(lot, "absente"), null);
  // Une ancienne édition ou un lot tronqué laisse l'application afficher la fiche.
  assert.equal(await lire({debut, fin, corps:pages}), null);
  assert.equal(await lire({...lot, commun:undefined}), null);
  assert.equal(await lire({...lot, corps:{[id]:["<main id=\"contenu\"><script>1</script></main>"]}}), null);
});

// Sans effectif connu, vidée de ses habitants, un seul habitant de 65 ans ou plus, plusieurs milliers.
const communes = [
  ["07119","Le Lac-d'Issarlès","07"], ["97601","Acoua","976"], ["55039","Beaumont-en-Verdunois","55"],
  ["26018","Aulan","26"], ["2A004","Ajaccio","2A"],
];
const accents = s => s.replaceAll("'","&#x27;");
function rendue(code, extra = "") {
  const [,nom,dept] = communes.find(c => c[0]===code);
  const [,,,,territoire,effectif] = valeurs([code,nom,dept]);
  return '<main class="wrap" id="contenu"><h1>'+accents(nom)+'<em>.</em></h1><p>'+territoire+' · Code INSEE <!-- -->'+code+'</p><p>'+effectif+
    '</p><button data-diffuser="{&quot;code&quot;:&quot;'+code+'&quot;,&quot;titre&quot;:&quot;'+accents(nom)+'&quot;}"></button>'+
    '<a href="./contribuer.html?'+new URLSearchParams({commune:nom})+'&amp;code_insee='+code+'&amp;annee=2026">Proposer une source</a>'+
    '<div data-mairie="'+code+'" data-dept="'+dept+'"></div>'+extra+'</main>';
}

test("Les communes sans fiche partagent un modèle qui rend chaque page au caractère près", async t => {
  const modele = await modeleSansFiche(communes, async code => rendue(code));
  assert.doesNotMatch(modele, /Issarl|07119|Ardèche/);
  for (const commune of communes) assert.equal(remplir(modele, valeurs(commune)), rendue(commune[0]), commune[1]);
  assert.match(remplir(modele, valeurs(communes[1])), /Effectif des 65 ans ou plus indisponible/);
  assert.match(remplir(modele, valeurs(communes[3])), /<strong>1<\/strong> <!-- -->habitant<!-- -->/);

  const debut = '<a href="#contenu">Aller au contenu</a><header></header>', fin = "<footer></footer>";
  const lot = {debut, fin, ...rangerLot({"07001":page("Accons")}), modele, sansFiche:{"07119":valeurs(communes[0])}};
  const {fetch} = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  const lire = (contenu, code) => {
    globalThis.fetch = async () => Response.json(contenu);
    return lireFragment("commune", new URLSearchParams({code}));
  };
  assert.equal(await lire(lot, "07119"), debut + rendue("07119") + fin);
  assert.equal(await lire(lot, "07001"), debut + page("Accons") + fin);
  // Ne jamais montrer une commune pour une autre, ni une page tronquée.
  assert.equal(await lire(lot, "07120"), null);
  assert.equal(await lire({...lot, modele:undefined}, "07119"), null);
  assert.equal(await lire({...lot, sansFiche:undefined}, "07119"), null);
});

test("Une page sans fiche qui dépendrait d’une donnée oubliée arrête la publication", async () => {
  await assert.rejects(modeleSansFiche(communes, async code => rendue(code, "<p>"+code.length+code[0]+"</p>")), /ne convient pas à/);
  // Sans exemple assez parlant, les pages gardent leur rendu habituel.
  assert.equal(await modeleSansFiche([communes[1], communes[4]], async code => rendue(code)), null);
});
