import { campaigns, withAmounts } from "./catalogue";
import { couverture } from "./couverture";

// Le bilan national regroupe chaque code communal actuel une seule fois.
// Les campagnes intercommunales restent comptées dans les indicateurs par fiche.
const bilan = couverture("").bilan;
const documentees = bilan.remise + bilan.campagne;
export const indicateurs = {
  communes: bilan.communes,
  documentees,
  taux: new Intl.NumberFormat("fr-FR", {
    style: "percent", maximumFractionDigits: 1,
  }).format(bilan.communes ? documentees / bilan.communes : 0),
  campagnes: campaigns.length,
  distributions: campaigns.filter(c => c.stage === "distribue").length,
  chiffrees: withAmounts.length,
  avecTarifs: campaigns.filter(c => c.tarifs?.length).length,
  tarifs: campaigns.reduce((total, c) => total + (c.tarifs?.length || 0), 0),
};
