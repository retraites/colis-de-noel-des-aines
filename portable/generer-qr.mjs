import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import QRCode from "qrcode";
import { optionsQR } from "./qr.mjs";
import { site } from "./reseaux.mjs";

// Un module local à la demande. L’affiche dispose aussi de son image statique,
// pour pouvoir être imprimée directement même si JavaScript est désactivé.
export async function genererQR(sortie) {
  const [licence, png, module] = await Promise.all([
    readFile(new URL("../node_modules/qrcode/license", import.meta.url), "utf8"),
    QRCode.toBuffer(site, optionsQR),
    build({
      configFile:false, publicDir:false, envFile:false, base:"./",
      root:fileURLToPath(new URL(".", import.meta.url)),
      build:{
        target:"es2022", write:false, modulePreload:false,
        rollupOptions:{
          input:fileURLToPath(new URL("qr.mjs", import.meta.url)),
          preserveEntrySignatures:"strict",
        },
      },
    }),
    mkdir(new URL("visuels/", sortie), {recursive:true}),
  ]);
  if (module.output.length !== 1 || module.output[0].type !== "chunk") throw Error("Module QR non autonome");
  const licenceMIT = "/*! dijkstrajs · Copyright (C) 2008 Wyatt Baldwin · MIT\nqrcode\n" + licence + "\n*/\n";
  await Promise.all([
    writeFile(new URL("visuels/qr-accueil.png", sortie), png),
    writeFile(new URL("qr-partage.js", sortie), licenceMIT + module.output[0].code),
  ]);
}
