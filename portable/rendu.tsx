import { renderToString } from "react-dom/server";
import { chargerPage } from "./site";
export async function rendre(page: string, lien = "", apercu?: Parameters<typeof chargerPage>[2]) {
  return renderToString(await chargerPage(page, new URLSearchParams(lien),apercu));
}
