import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { chercherCommunes, rechercherLieux } from "../lib/postal.mts";
import { lieuxHorsAnnuaire } from "../portable/catalogue-registre.mjs";
import { precisions } from "../lib/dossier-communal.mts";

const annuaire = [
  ["30350","Le Vigan","30"], ["46334","Le Vigan-en-Quercy","46"], ["69149","Oullins-Pierre-Bénite","69"],
  ["74173","Megève","74"], ["75056","Paris","75"], ["78646","Versailles","78"],
  ["93066","Saint-Denis","93"], ["97411","Saint-Denis","974"],
];
const anciens = [
  ["46334","Le Vigan","46"], ["69149","Oullins","69"], ["02475","Menneville","02"],
  ["EPCI-1","Communauté de communes de la Vallée","74"],
];
const lieux = (q, ...criteres) => {
  const {exacts, proches} = rechercherLieux(annuaire, anciens, q, ...criteres);
  return {exacts:exacts.map(l => l[0]+" "+l[1]), proches:proches.map(l => l[0]+" "+l[1])};
};

test("Un nom, un code postal ou un code Insee mène à la commune, et un choix écarte ses homonymes", () => {
  assert.deepEqual(lieux("paris").exacts, ["75056 Paris"]);
  assert.deepEqual(lieux("75056").exacts, ["75056 Paris"]);
  assert.deepEqual(lieux("75001", "", true).exacts, ["75056 Paris"]);
  // 78646 est un code Insee, et 78000 le code postal de la même commune.
  assert.equal(chercherCommunes(annuaire, "78000", "", true).postal, "78000");
  assert.equal(chercherCommunes(annuaire, "78646").postal, "");
  assert.deepEqual(lieux("st denis").exacts, ["93066 Saint-Denis", "97411 Saint-Denis"]);
  assert.deepEqual(lieux("saint-denis", "93").exacts, ["93066 Saint-Denis"]);
  assert.deepEqual(lieux("saint-denis", "", false, "97411").exacts, ["97411 Saint-Denis"]);
});

test("Les fiches publiées sous un ancien nom ou pour une collectivité restent trouvables", () => {
  assert.deepEqual(lieux("Oullins").exacts, ["69149 Oullins"]);
  assert.deepEqual(lieux("02475").exacts, ["02475 Menneville"]);
  // Le nom d'usage d'une commune renommée ne doit pas mener à son seul homonyme.
  assert.deepEqual(lieux("le vigan").exacts, ["30350 Le Vigan", "46334 Le Vigan"]);
  assert.deepEqual(lieux("le vigan", "", false, "30350").exacts, ["30350 Le Vigan"]);
  assert.deepEqual(lieux("le vigan", "30").exacts, ["30350 Le Vigan"]);
  // Une même commune n'est proposée qu'une fois.
  assert.deepEqual(lieux("oulli"), {exacts:[], proches:["69149 Oullins-Pierre-Bénite"]});
  assert.deepEqual(lieux("vallee").proches, ["EPCI-1 Communauté de communes de la Vallée"]);
  for (const q of ["", "  ", "Parsi"]) assert.deepEqual(lieux(q), {exacts:[], proches:[]});
});

test("Seuls les noms absents de l’annuaire accompagnent la recherche", async () => {
  const fiches = [
    {code:"75056",city:"Paris",dept:"75"}, {code:"69149",city:"Oullins",dept:"69"}, {code:"69149",city:"Oullins",dept:"69"},
    {code:"69149",city:"Oullins-Pierre-Bénite",dept:"69"}, {code:"CD-13",city:"Bouches-du-Rhône",dept:"13"}, {code:null,city:"Sans code",dept:"13"},
  ];
  assert.deepEqual(lieuxHorsAnnuaire(fiches, annuaire), [["69149","Oullins","69"], ["CD-13","Bouches-du-Rhône","13"]]);
  const lire = async nom => JSON.parse(await readFile(new URL("../public/donnees/"+nom+".json", import.meta.url), "utf8"));
  const publies = lieuxHorsAnnuaire(await lire("campagnes"), await lire("communes"));
  assert.ok(JSON.stringify(publies).length < 20_000, "La liste doit rester négligeable dans le module de recherche");
});

// Exécuter les fonctions du démarrage avec un document minimal, sans navigateur.
const source = await readFile(new URL("../portable/demarrage.mjs", import.meta.url), "utf8");
const bloc = source.slice(source.indexOf("let annuaire;"), source.indexOf("async function demarrer(){"))
  .replace('import("__SUGGESTIONS__")', "ouvrir()");
function site({reponse, adresse = "", saisie = {}, ouvrir}) {
  const journal = [], actions = {}, etat = new Map();
  const element = nom => {
    const el = {nom, children:[], textContent:"", append(...e) { this.children.push(...e); },
      replaceChildren(...e) { this.children = e; }, setAttribute() {}};
    return el;
  };
  const zone = element("section"), champs = Object.fromEntries(["q","departement","annee","statut"].map(n => [n,{value:""}]));
  const bouton = {setAttribute:(n,v) => etat.set(n,v), removeAttribute:n => etat.delete(n)};
  const champ = {id:"commune", value:saisie.q || "", closest:() => true, addEventListener() {}, setAttribute() {}, removeAttribute() {},
    getAttribute:() => "liste", form:{elements:{}, querySelector:() => bouton, submit:() => journal.push("formulaire"),
      addEventListener:(type,fn) => { actions[type] = fn; }}};
  const contexte = {
    query:new URLSearchParams(adresse), stylesComplets() {}, setTimeout, racine:{prepend:el => journal.push(el.textContent)},
    ouvrir:ouvrir || (async () => ({rechercher:async (...criteres) => { journal.push(criteres.join("|")); return reponse; }})),
    FormData:class { get(nom) { return saisie[nom] ?? null; } },
    location:{assign:url => journal.push("ouvrir "+url), replace:url => journal.push("remplacer "+url)},
    document:{createElement:element, getElementById:id => id==="campagnes" ? zone : element("ul"),
      querySelector:s => s===".senior-search" ? {elements:champs} : champ},
  };
  const {recherche, repondre, signalerPanne} = runInNewContext("(()=>{"+bloc+"\nreturn {recherche,repondre,signalerPanne}})()", contexte);
  recherche();
  let retenu = false;
  const envoyer = () => actions.submit({preventDefault() { retenu = true; }});
  const textes = el => typeof el==="string" ? el : el.children.length ? el.children.map(textes).join(" ") : el.textContent;
  return {journal, champs, etat, envoyer, repondre, signalerPanne, retenu:() => retenu, liens:() => zone.children.at(-1).children.map(li => li.children[0].href),
    affiche:() => zone.children.map(textes).join(" / ")};
}
const paris = ["./commune-75056.html","Paris","Paris (75) · Insee 75056"];
const saintDenis = [["./commune-93066.html","Saint-Denis","Seine-Saint-Denis (93)"],["./commune-97411.html","Saint-Denis","La Réunion (974)"]];

test("Entrée ouvre la page de la seule commune trouvée, sinon laisse partir le formulaire", async () => {
  const direct = site({saisie:{q:" paris ",saisie:"1"}, reponse:{exacts:[paris],proches:[]}});
  await direct.envoyer();
  assert.deepEqual(direct.journal, ["paris||true|", "ouvrir ./commune-75056.html"]);
  assert.ok(direct.retenu() && !direct.etat.has("aria-busy"));
  for (const reponse of [{exacts:saintDenis,proches:[]}, {exacts:[],proches:[paris]}, {exacts:[],proches:[]}]) {
    const page = site({saisie:{q:"saint-denis",departement:"93",code:"93066"}, reponse});
    await page.envoyer();
    assert.deepEqual(page.journal, ["saint-denis|93|false|93066", "formulaire"]);
  }
  // Les filtres demandent le registre, et un annuaire indisponible ne bloque personne.
  const filtre = site({saisie:{q:"paris",annee:"2024"}, reponse:{exacts:[paris],proches:[]}});
  await filtre.envoyer();
  assert.deepEqual(filtre.journal, ["formulaire"]);
  const panne = site({saisie:{q:"paris"}, ouvrir:async () => { throw Error("Coupure"); }});
  await panne.envoyer();
  assert.deepEqual(panne.journal, ["formulaire"]);
  const vide = site({saisie:{q:"  "}});
  await vide.envoyer();
  assert.ok(!vide.retenu() && !vide.journal.length);
});

test("Un double appui n’envoie la recherche qu’une fois et signale l’attente", async () => {
  const attente = Promise.withResolvers();
  const page = site({saisie:{q:"paris"}, ouvrir:() => attente.promise});
  const premier = page.envoyer(), second = page.envoyer();
  assert.equal(page.etat.get("aria-busy"), "true");
  attente.resolve({rechercher:async () => ({exacts:[paris],proches:[]})});
  await Promise.all([premier, second]);
  assert.deepEqual(page.journal, ["ouvrir ./commune-75056.html"]);
});

test("Un lien de recherche répond avec l’annuaire et ne montre jamais les campagnes d’autres communes", async () => {
  const direct = site({adresse:"q=75056", reponse:{exacts:[paris],proches:[]}});
  const suite = await Promise.race([direct.repondre(), new Promise(r => setTimeout(r,20,"en attente"))]);
  assert.equal(suite, "en attente"); // Rien d'autre ne se charge pendant l'ouverture de la page.
  assert.deepEqual(direct.journal, ["75056||false|", "remplacer ./commune-75056.html"]);
  assert.equal(direct.affiche(), "Recherche en cours… Lecture de l’annuaire des communes.");

  const homonymes = site({adresse:"q=saint-denis&saisie=1", reponse:{postal:"",exacts:saintDenis,proches:[]}});
  assert.equal(await homonymes.repondre(), true);
  assert.match(homonymes.affiche(), /^Plusieurs communes portent ce nom Choisissez la vôtre\. \/ .*Seine-Saint-Denis.*Réunion/);
  assert.deepEqual(homonymes.liens(), saintDenis.map(l => l[0]));
  assert.equal(homonymes.champs.q.value, "saint-denis");

  const postal = site({adresse:"q=01400&saisie=1", reponse:{postal:"01400",exacts:saintDenis,proches:[]}});
  assert.equal(await postal.repondre(), true);
  assert.match(postal.affiche(), /^Plusieurs communes correspondent à ce code/);
  const proches = site({adresse:"q=saint-den", reponse:{exacts:[],proches:saintDenis}});
  assert.equal(await proches.repondre(), true);
  assert.match(proches.affiche(), /^Aucune commune ne correspond exactement/);
  const rien = site({adresse:"q=Parsi", reponse:{exacts:[],proches:[]}});
  assert.equal(await rien.repondre(), true);
  assert.match(rien.affiche(), /^Aucune commune trouvée Vérifiez le nom/);
});

test("Les filtres et les pannes passent par le registre, une recherche vide garde la page telle quelle", async () => {
  for (const adresse of ["q=75056&annee=2024","departement=78","statut=distribue","page=2"]) {
    const page = site({adresse, reponse:{exacts:[paris],proches:[]}});
    assert.equal(await page.repondre(), false, adresse);
    assert.match(page.affiche(), /Lecture de toutes les fiches/);
    assert.deepEqual(page.journal, []);
  }
  const panne = site({adresse:"q=75056", ouvrir:async () => { throw Error("Coupure"); }});
  assert.equal(await panne.repondre(), false);
  // Le registre manque aussi : ne pas laisser croire que la recherche continue.
  panne.signalerPanne();
  assert.equal(panne.affiche(), "Recherche interrompue Vérifiez la connexion, puis relancez la recherche.");
  assert.deepEqual(panne.journal, []);
  const vide = site({adresse:"q=&saisie=1&departement=&annee="});
  assert.equal(await vide.repondre(), true);
  vide.signalerPanne();
  assert.equal(vide.affiche(), "");
  assert.match(vide.journal.at(-1), /^Certains outils sont indisponibles/);
});

test("La page commune garde les détails propres à une campagne et tait les phrases types de la collecte", async () => {
  const utile = "Retrait du 8 au 11 décembre à la salle des fêtes.";
  assert.equal(precisions({note:utile}), utile);
  assert.equal(precisions({note:null}), null);
  const collecte = await readFile(new URL("../scripts/territoires_valides.py", import.meta.url), "utf8");
  const notes = Object.fromEntries([...collecte.match(/^NOTES = \{([\s\S]*?)^\}/m)[1].matchAll(/"(\w+)": "([^"]+)"/g)].map(m => [m[1],m[2]]));
  for (const etat of ["indice","annonce","remise"]) assert.equal(precisions({note:notes[etat]}), null, etat);
  assert.equal(precisions({note:notes.partielle}), notes.partielle);
});
