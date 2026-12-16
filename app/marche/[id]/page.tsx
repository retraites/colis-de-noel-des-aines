import { notFound } from "next/navigation";
import { Fiche } from "../../../interface/fiche";
import { campaigns, ficheLink, marketCount } from "../../../lib/catalogue";
import { markets } from "../../../lib/marches";
type Props = { params: Promise<{ id: string }> };
async function get(p: Props) {
  const { id } = await p.params;
  return markets.find((r) => r.id === id);
}
export async function generateMetadata(p: Props) {
  const r = await get(p);
  if (!r) return { title: "Marché introuvable" };
  const title = (r.city || r.org) + " · " + r.year + " · Marché public";
  return {
    title,
    description: r.title,
    alternates: { canonical: ficheLink(r, true) },
    openGraph: {
      title,
      description: r.title,
      url: ficheLink(r, true),
      images: ["/visuels/noel.webp"],
      type: "article",
    },
  };
}
export default async function Page(p: Props) {
  const r = await get(p);
  if (!r) notFound();
  return (
    <Fiche
      r={r}
      type="marche"
      other={r.code ? campaigns.filter((c) => c.code === r.code) : []}
      contracts={marketCount[r.code || ""] || 0}
    />
  );
}
