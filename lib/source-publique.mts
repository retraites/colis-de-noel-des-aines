// Une URL est une référence documentaire. Le serveur ne visite aucun lien de dépôt.
export function urlPublique(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  const valeur = raw.trim();
  if (!/^https:\/\/[^/\\?#\s]+/i.test(valeur) ||
      /[\u0000-\u001f\u007f\\\u202a-\u202e\u2066-\u2069]/u.test(valeur)) return null;
  try {
    const url = new URL(valeur);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    const hote = url.hostname.replace(/\.$/, "");
    const morceaux = hote.split(".");
    // Exiger un nom de domaine et exclure les adresses littérales, même normalisées.
    if (morceaux.length < 2 || hote.length > 253 ||
        morceaux.some(m => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(m)) ||
        !/[a-z]/.test(morceaux[morceaux.length - 1]) ||
        /(?:^|\.)(?:localhost|local|internal|onion|lan|home|invalid|arpa|intranet)$/.test(hote)) return null;
    url.hostname = hote;
    for (const nom of [...url.searchParams.keys()]) {
      if (/^(?:access[_-]?token|authorization|signature|x-amz-signature|x-goog-signature|token|password|api[_-]?key|sessionid)$/i.test(nom)) return null;
      if (/^(?:utm_.+|fbclid|gclid|msclkid)$/i.test(nom)) url.searchParams.delete(nom);
    }
    return url.href.length <= 2048 ? url.href : null;
  } catch {
    return null;
  }
}

// Dix chiffres d'une référence de dépôt ne forment pas un numéro de téléphone.
const reference = /(\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b)/i;
// Un numéro ne commence pas au milieu d'un nombre plus long, comme un SIRET.
const telephone = /(^|\D)(?:(?:\+|00)33\s?(?:\(0\)|0)?|0)[1-9](?:[ .-]?\d{2}){4}\b/g;

// Les coordonnées d'un particulier ne sont jamais nécessaires à la relecture.
export function sansCoordonnees(s: string) {
  return s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi, "[courriel retiré]")
    .split(reference).map((texte, i) => i % 2 ? texte : texte.replace(telephone, "$1[téléphone retiré]")).join("")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ");
}
