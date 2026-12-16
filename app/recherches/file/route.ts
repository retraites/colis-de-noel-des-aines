import { file, pistesSeniors } from "../../../lib/documents";

export function GET(request: Request) {
  const pistesSeules = new URL(request.url).searchParams.get("public") === "seniors";
  const nom = pistesSeules ? "pistes-seniors" : "file-documentaire";
  return Response.json(pistesSeules ? pistesSeniors : file, {
    headers: { "Content-Disposition": 'attachment; filename="' + nom + '.json"' },
  });
}
