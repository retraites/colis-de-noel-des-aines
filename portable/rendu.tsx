import { renderToStaticMarkup } from "react-dom/server";
import { chargerPage } from "./site";
export async function rendre(page: string, lien = "") {
  return renderToStaticMarkup(await chargerPage(page, new URLSearchParams(lien)));
}
