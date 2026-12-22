// Un montant ou une heure coupés en fin de ligne se lisent mal, surtout sur un téléphone.
// Même espace que dans les nombres mis en forme par Intl et dans l'image de partage.
export function insecables(texte: string) {
  return texte.replace(/(\d) (?=\d{3}(?!\d)|[€%]|h(?![a-zà-ÿ]))/g, "$1\u202f")
    .replace(/(\d\u202fh) (?=\d\d(?!\d))/g, "$1\u202f");
}
