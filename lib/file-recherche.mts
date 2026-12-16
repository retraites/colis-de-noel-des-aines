type Piece = { url: string; statut: string; documents: string[] };
type Fiche = { id: string; sources: { url: string }[] };

export function cleDocument(lien: string) {
  try {
    const u = new URL(lien);
    if (!["http:", "https:"].includes(u.protocol)) return lien;
    const h = u.hostname;
    const p = u.pathname.replace(/\/+$/, "");
    const social: [RegExp, RegExp, string][] = [
      [/(^|\.)(x|twitter)\.com$/, /\/status\/(\d+)/, "x"],
      [/(^|\.)linkedin\.com$/, /(?:activity[-:]|ugcPost[-:]|share[-:])(\d{10,})/i, "linkedin"],
      [/(^|\.)instagram\.com$/, /\/(?:p|reels?|tv)\/([\w-]+)/, "instagram"],
      [/(^|\.)facebook\.com$/, /\/(?:posts|videos|reel|permalink)\/(\d+|pfbid\w+)$/, "facebook"],
    ];
    for (const [site, pattern, reseau] of social) {
      const match = site.test(h) && p.match(pattern);
      if (match) return reseau + "/" + match[1];
    }
    const query = u.search.slice(1).split("&").filter(x => x && !/^(?:utm_|fbclid=|gclid=)/i.test(x)).join("&");
    return u.protocol + "//" + u.host + p + (query ? "?" + query : "");
  } catch {
    return lien;
  }
}

export function rapprocherFile<T extends Piece>(pieces: readonly T[], campagnes: readonly Fiche[]) {
  const sources = new Map<string, Set<string>>();
  for (const c of campagnes)
    for (const s of c.sources) {
      const cle = cleDocument(s.url);
      const fiches = sources.get(cle) ?? new Set<string>();
      fiches.add("/fiche/" + encodeURIComponent(c.id));
      sources.set(cle, fiches);
    }
  return pieces.map(piece => {
    const cites = sources.get(cleDocument(piece.url));
    if (piece.statut !== "a_lire" || !cites) return piece;
    return { ...piece, statut: "cite", documents: [...new Set([...piece.documents, ...cites])].sort() };
  });
}
