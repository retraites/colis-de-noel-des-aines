const MAX_OCTETS = 12_000;

// La taille annoncée est facultative. Limiter aussi la lecture effective du flux.
export async function lire(request, maximum=MAX_OCTETS) {
  if (Number(request.headers.get("content-length")) > maximum) return { erreur: 413 };
  if (!request.body) return { erreur: 400 };
  const reader = request.body.getReader();
  let data = new Uint8Array(Math.min(MAX_OCTETS,maximum));
  let longueur = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const taille = longueur + value.byteLength;
      if (taille > maximum) {
        await reader.cancel().catch(() => {});
        return { erreur: 413 };
      }
      if (taille>data.byteLength) {
        const suite = new Uint8Array(Math.min(maximum,Math.max(taille,data.byteLength*2)));
        suite.set(data);
        data = suite;
      }
      data.set(value, longueur);
      longueur += value.byteLength;
    }
    const texte = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, longueur));
    return { contenu: JSON.parse(texte) };
  } catch {
    return { erreur: 400 };
  }
}
