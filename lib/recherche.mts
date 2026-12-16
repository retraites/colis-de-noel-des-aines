export const normaliserRecherche = (value: string) =>
  String(value ?? "").toLocaleLowerCase("fr").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/æ/g, "ae")
    .replace(/[^a-z0-9]+/g, " ").trim();

const codeComplet = /^(?:\d{5}|2[ab]\d{3})$/i;

export function analyserRecherche(q: string) {
  const mots = normaliserRecherche(q).split(" ").filter(Boolean);
  return {
    codes: mots.filter((mot) => codeComplet.test(mot)).map((mot) => mot.toUpperCase()),
    termes: mots.filter((mot) => !codeComplet.test(mot)),
  };
}

export function correspondRecherche(
  recherche: ReturnType<typeof analyserRecherche>,
  code: string | null | undefined,
  texte: () => string,
) {
  if (!recherche.codes.every((attendu) => code?.toUpperCase() === attendu)) return false;
  if (!recherche.termes.length) return true;
  const normalise = normaliserRecherche(texte());
  return recherche.termes.every((mot) => normalise.includes(mot));
}
