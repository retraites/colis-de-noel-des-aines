import { annuaireAnnuel } from "../../../../lib/geographie-serveur";
import {
  anneeValide,
  colonnesCommunes,
  ligneCommune,
} from "../../../../lib/couverture";
import { celluleCSV } from "../../../../lib/catalogue";
import type { Commune } from "../../../../lib/catalogue";

function exporter(rows: Commune[], annee: string) {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(enc.encode("\uFEFF" + colonnesCommunes.join(";") + "\r\n"));
    },
    pull(ctrl) {
      if (i >= rows.length) {
        ctrl.close();
        return;
      }
      const lines = [];
      const stop = Math.min(i + 350, rows.length);
      for (; i < stop; i++) {
        const row: Record<string, unknown> = ligneCommune(rows[i], annee);
        lines.push(colonnesCommunes.map((k) => celluleCSV(row[k])).join(";"));
      }
      ctrl.enqueue(enc.encode(lines.join("\r\n") + "\r\n"));
    },
  });
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ annee: string }> },
) {
  const { annee } = await params;
  if (!anneeValide(annee))
    return Response.json({ erreur: "Millésime inconnu." }, { status: 404 });
  const rows = annuaireAnnuel(Number(annee));
  if (new URL(request.url).searchParams.get("format") === "csv") {
    return new Response(exporter(rows, annee), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="panier-public-communes-' + annee + '.csv"',
        "Cache-Control": "private, no-cache",
      },
    });
  }
  return Response.json(rows, {
    headers: { "Cache-Control": "private, max-age=86400" },
  });
}
