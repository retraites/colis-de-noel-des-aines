import assert from "node:assert/strict";
import test from "node:test";
import { insecables } from "../lib/typographie.mts";

test("Un montant ou une heure ne se coupe pas en fin de ligne", () => {
  for (const [texte, attendu] of [
    ["au plus 15 500 € pour une personne seule", "au plus 15~500~€ pour une personne seule"],
    ["12 000 €, ou 18 000 € pour un couple", "12~000~€, ou 18~000~€ pour un couple"],
    ["soit 27,20 € TTC et 1 234 567 colis", "soit 27,20~€ TTC et 1~234~567 colis"],
    ["remise de 5 %", "remise de 5~%"],
    ["de 9 h à 17 h, puis 13 h 30.", "de 9~h à 17~h, puis 13~h~30."],
    // Le reste de la phrase garde ses espaces ordinaires.
    ["70 ans, le 4 décembre 2026, 12 hôtes et 3 habitants", "70 ans, le 4 décembre 2026, 12 hôtes et 3 habitants"],
    ["Noël 2026 1500 colis", "Noël 2026 1500 colis"],
  ]) assert.equal(insecables(texte), attendu.replaceAll("~", "\u202f"));
});
