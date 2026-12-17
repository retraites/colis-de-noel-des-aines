import { build } from "vite";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { pages, descriptions } from "./pages.mjs";
import { noticeLicence } from "./licence.mjs";
import { donneesRegistre } from "./catalogue-registre.mjs";

const dossier = fileURLToPath(new URL(".", import.meta.url));
const racine = resolve(dossier, "..");
const sortie = resolve(racine, "out");
const rendu = process.argv.includes("--rendu");

await build({
  configFile: false, root: dossier, base: "./", envFile: false,
  publicDir: rendu ? false : resolve(racine, "public"),
  css: { postcss: { plugins: [] } },
  define: { __PANIER_AUTONOME__: "true" },
  resolve: { alias: [
    { find: "panier-local/jsx-runtime", replacement: resolve(dossier, "jsx-runtime.mjs") },
    { find: "next/navigation", replacement: resolve(dossier, "adaptateurs.mjs") },
    { find: /^(?:\.\.\/)+lib\/enquetes-db$/, replacement: resolve(dossier, "adaptateurs.mjs") },
  ] },
  plugins: [!rendu && donneesRegistre(), {
    name: "inventaire-code-public",
    async generateBundle() {
      if (rendu) return;
      const fichiers = [...this.getModuleIds()]
        .filter(id => id.replaceAll("\\", "/").startsWith(racine.replaceAll("\\", "/") + "/")).map(id => relative(racine, id.split("?")[0]).replaceAll("\\", "/"))
        .filter(id => /^(app|lib|interface)\//.test(id) && /\.(tsx?|mts|css)$/.test(id));
      await mkdir(resolve(racine, "work"), { recursive: true });
      await writeFile(resolve(racine, "work/fichiers-portables.json"), JSON.stringify([...new Set(fichiers)].sort()));
    },
  }],
  oxc: { jsx: { runtime: "automatic", importSource: "panier-local" } },
  build: {
    manifest:true, modulePreload:false, cssCodeSplit: false, target: "es2022", outDir: rendu ? resolve(racine, "work/rendu-autonome") : sortie,
    emptyOutDir: true, chunkSizeWarningLimit: 5000,
    ...(rendu ? { ssr: resolve(dossier, "rendu.tsx") } : {rollupOptions:{preserveEntrySignatures:"strict",input:{index:resolve(dossier,"index.html"),suggestions:resolve(dossier,"suggestions.ts"),registre:resolve(dossier,"registre.tsx"),details:resolve(dossier,"details.tsx")}}}),
  },
});
if (!rendu) {
  // La recherche et les réservations ne dépendent ni du registre ni des outils
  // de suivi. Réutiliser leur JSX dans un seul module autonome pour le navigateur.
  await build({
    configFile:false, root:dossier, base:"./", envFile:false, publicDir:false,
    css:{postcss:{plugins:[]}},
    define:{__PANIER_AUTONOME__:"true"},
    resolve:{alias:[
      {find:"panier-local/jsx-runtime",replacement:resolve(dossier,"jsx-runtime.mjs")},
      {find:"react/jsx-runtime",replacement:"preact/jsx-runtime"},
      {find:/^react$/,replacement:"preact/compat"},
    ]},
    oxc:{jsx:{runtime:"automatic",importSource:"panier-local"}},
    plugins:[{
      name:"styles-des-missions-deja-publies",
      enforce:"pre",
      resolveId(id){if(id.endsWith(".css"))return "\0styles-integres"},
      load(id){if(id==="\0styles-integres")return "export {}"},
    }],
    build:{manifest:".vite/participation.json",modulePreload:false,target:"es2022",
      outDir:sortie, emptyOutDir:false,
      rollupOptions:{preserveEntrySignatures:"strict",input:resolve(dossier,"participer.tsx")}
    }
  });
  await mkdir(sortie, { recursive: true });
  const html = await readFile(resolve(sortie, "index.html"), "utf8");
  for (const [page, titre] of Object.entries(pages)) {
    const description = descriptions[page];
    if (!description || /["<>&]/.test(description)) throw Error("Description invalide pour " + page);
    await writeFile(resolve(sortie, page + ".html"), html
      .replace(/<title>.*?<\/title>/, "<title>" + titre + " · Collectif citoyen</title>")
      .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + description + '">'));
  }
  await writeFile(resolve(sortie, ".nojekyll"), "");
  await writeFile(resolve(sortie, "donnees/licence.txt"), noticeLicence);
  await writeFile(resolve(sortie, "configuration.json"), await readFile(resolve(dossier, "configuration.json")));
}
