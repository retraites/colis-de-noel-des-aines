import { annuaireAnnuel } from "../../../../lib/geographie-serveur";
import { anneeValide } from "../../../../lib/couverture";
import { celluleCSV } from "../../../../lib/catalogue";
import { decisionsExercice } from "../../../../lib/enquetes-db";
import {
  champsEnquete,
  dossierAnnuel,
  exportEnquete,
} from "../../../../lib/suivi-annuel";
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ annee: string }> },
) {
  const { annee } = await params;
  if (!anneeValide(annee))
    return Response.json({ erreur: "Millésime inconnu." }, { status: 404 });
  const an = Number(annee),
    communes = annuaireAnnuel(an),
    suivi = await decisionsExercice(an);
  const enc = new TextEncoder();
  let position = 0;
  const fichier = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(enc.encode("\uFEFF" + champsEnquete.join(";") + "\r\n"));
    },
    pull(ctrl) {
      if (position >= communes.length) {
        ctrl.close();
        return;
      }
      const fin = Math.min(position + 220, communes.length),
        lignes: string[] = [];
      for (; position < fin; position++) {
        const d = dossierAnnuel(communes[position], an, suivi.parCode);
        lignes.push(
          exportEnquete(d, an, suivi.disponible).map(celluleCSV).join(";"),
        );
      }
      ctrl.enqueue(enc.encode(lignes.join("\r\n") + "\r\n"));
    },
  });
  return new Response(fichier, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Disposition":
        'attachment; filename="enquetes-paniers-' + annee + '.csv"',
    },
  });
}
