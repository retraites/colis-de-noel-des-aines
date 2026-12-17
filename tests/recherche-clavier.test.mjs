import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

// Exercer les gestionnaires du site sans charger le DOM, React ou Leaflet.
async function gestionnaire(fichier, nom) {
  const source = await readFile(new URL("../" + fichier, import.meta.url), "utf8");
  const bloc = source.match(new RegExp("^([ \\t]*)function " + nom + "\\([\\s\\S]*?^\\1}", "m"));
  assert.ok(bloc, nom);
  const code = fichier.endsWith(".tsx") ? stripTypeScriptTypes(bloc[0]) : bloc[0];
  const isole = code.replace('import("__SUGGESTIONS__")', 'Promise.resolve(agence)');
  return contexte => runInNewContext("(" + isole + ")", contexte);
}
const [recherche, navigationClavier, naviguerCommunes] = await Promise.all([
  gestionnaire("portable/demarrage.mjs", "recherche"),
  gestionnaire("interface/carte-communale.tsx", "navigationClavier"),
  gestionnaire("interface/formulaire.tsx", "naviguerCommunes"),
]);

function accueil() {
  const actions = {}, attributs = {}, destinations = [];
  let demande;
  const liste = {
    hidden: true, children: [],
    append(li) { this.children.push(li); },
    replaceChildren() { this.children = []; },
  };
  const champ = {
    id: "commune", form: { elements: {} }, closest: () => true,
    addEventListener(type, fn) { actions[type] = fn; },
    getAttribute: () => "liste",
    setAttribute(cle, valeur) { attributs[cle] = valeur; },
    removeAttribute(cle) { delete attributs[cle]; },
  };
  const document = {
    activeElement: champ, querySelector: () => champ, getElementById: () => liste,
    createElement: () => ({ setAttribute() {}, append() {}, scrollIntoView() {}, click() { this.onclick(); } }),
  };
  const agence = {
    suggestions() {
      demande = Promise.withResolvers();
      return demande.promise;
    },
  };
  const location = { assign: url => destinations.push(url) };
  recherche({ document, location, stylesComplets() {}, agence })();
  async function saisir(texte) {
    champ.value = texte;
    const fin = actions.input();
    await Promise.resolve();
    return { ...demande, fin };
  }
  const touche = key => actions.keydown({ key, preventDefault() {} });
  return { saisir, touche, attributs, destinations, liste };
}

const limoges = [["87085", "Limoges", "87"]];
const paris = [["75056", "Paris", "75"]];

test("Échap pendant le chargement garde les suggestions fermées", async () => {
  const { saisir, touche, liste, attributs } = accueil();
  const attente = await saisir("Lim");
  touche("Escape");
  attente.resolve(limoges);
  await attente.fin;
  assert.equal(liste.hidden, true);
  assert.equal(attributs["aria-expanded"], "false");
});

test("Changer de texte rend immédiatement l’ancienne commune inaccessible avec Entrée", async () => {
  const { saisir, touche, destinations, attributs } = accueil();
  const avant = await saisir("Lim");
  avant.resolve(limoges);
  await avant.fin;
  touche("ArrowDown");
  assert.equal(attributs["aria-activedescendant"], "commune-0");
  const apres = await saisir("Pa");
  assert.equal(attributs["aria-activedescendant"], undefined);
  touche("Enter");
  assert.deepEqual(destinations, []);
  apres.resolve(paris);
  await apres.fin;
  touche("ArrowDown");
  touche("Enter");
  assert.deepEqual(destinations, ["./seniors.html?q=75056#campagnes"]);
});

test("Un échec tardif ne masque pas les résultats d’une nouvelle demande identique", async () => {
  const { saisir, touche, liste } = accueil();
  const avant = await saisir("Lim");
  touche("Escape");
  const apres = await saisir("Lim");
  apres.resolve(limoges);
  await apres.fin;
  avant.reject(new Error("Indisponible"));
  await avant.fin;
  assert.equal(liste.hidden, false);
});

test("Après Échap, les flèches rouvrent les homonymes et Entrée respecte la composition", () => {
  const candidats = [["60597", "Saint-Sauveur"], ["80718", "Saint-Sauveur"]];
  let ouvert = true, actif = 0, choix;
  function touche(key, isComposing = false) {
    naviguerCommunes({
      candidats, suggestions: ouvert ? candidats : [], actif,
      ouvrir: v => { ouvert = v; }, pointer: v => { actif = v; }, choisir: v => { choix = v; },
    })({ key, nativeEvent: { isComposing }, preventDefault() {} });
  }
  touche("Escape");
  assert.deepEqual([ouvert, actif], [false, -1]);
  touche("ArrowDown");
  assert.deepEqual([ouvert, actif], [true, 0]);
  touche("Escape");
  touche("ArrowUp");
  assert.deepEqual([ouvert, actif], [true, 1]);
  touche("Enter", true);
  assert.equal(choix, undefined);
  touche("Enter");
  assert.equal(choix, candidats[1]);
});

test("Après « Situer », fermer la fiche rend le focus à la carte, sans le reprendre ailleurs", () => {
  const document = { body: {} }, actions = {};
  class Element {
    isConnected = true;
    focus() { document.activeElement = this; }
    matches() { return this === repere; }
    closest() { return this === lien ? fiche : null; }
  }
  const repere = new Element(), lien = new Element(), autre = new Element();
  const cadre = Object.assign(new Element(), {
    querySelectorAll: () => [], getBoundingClientRect: () => ({}),
    addEventListener(type, fn) { actions[type] = fn; },
  });
  const fiche = { setAttribute() {}, querySelector: s => s === ".atlas-popup a" ? lien : null,
    contains: el => el === lien };
  const evenement = { popup: { getElement: () => fiche } };
  const carte = {
    getContainer: () => cadre,
    on(type, fn) { actions[type] = fn; return this; },
    closePopup() { actions.popupclose(evenement); },
  };
  navigationClavier({ document, HTMLElement: Element })(carte);
  cadre.focus();
  actions.popupopen(evenement);
  lien.focus();
  actions.keydown({ target: lien, key: "Escape", preventDefault() {} });
  assert.equal(document.activeElement, cadre);
  repere.focus();
  actions.popupopen(evenement);
  assert.equal(document.activeElement, lien);
  document.activeElement = document.body; // Leaflet a déjà retiré la fiche.
  carte.closePopup();
  assert.equal(document.activeElement, repere);
  actions.popupopen(evenement);
  autre.focus();
  carte.closePopup();
  assert.equal(document.activeElement, autre);
  repere.focus();
  actions.popupopen(evenement);
  repere.isConnected = false;
  carte.closePopup();
  assert.equal(document.activeElement, cadre);
});
