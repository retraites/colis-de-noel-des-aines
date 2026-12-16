import { notFound } from "next/navigation";
import { Fiche } from "../../../interface/fiche";
import { campaigns, ficheLink, marketCount } from "../../../lib/catalogue";
import pistes from "../../../public/donnees/pistes-a-recouper.json";
import anciennesFiches from "../../../data/anciennes-fiches.json";
const renvois = new Map(Object.entries(anciennesFiches));
type Props = { params: Promise<{ id: string }> };
async function get(p: Props) {
  const { id } = await p.params;
  const fiche = renvois.get(id) ?? id;
  return campaigns.find((r) => r.id === fiche);
}
export async function generateMetadata(p: Props) {
  const r = await get(p);
  if (!r) {
    const { id } = await p.params;
    return {
      title: pistes.some((x) => x.id === id)
        ? "Piste à recouper"
        : "Fiche introuvable",
    };
  }
  const title = r.city + " " + r.year + " · " + r.title;
  return {
    title,
    description: r.note,
    alternates: { canonical: ficheLink(r) },
    openGraph: {
      title,
      description: r.note,
      url: ficheLink(r),
      images: ["/visuels/noel.webp"],
      locale: "fr_FR",
      type: "article",
    },
  };
}
export default async function Page(p: Props) {
  const r = await get(p);
  if (!r) {
    const { id } = await p.params,
      signal = pistes.find((x) => x.id === id);
    if (!signal) notFound();
    return (
      <main className="wrap sub-main" id="contenu">
        <a className="crumb" href="/enquetes">
          Enquêtes
        </a>
        <div className="sub-title">
          <span className="eyebrow rule">PISTE À RECOUPER</span>
          <h1>
            {signal.commune} <em>{signal.annee}.</em>
          </h1>
          <p>{signal.motif}</p>
        </div>
        <section className="panel detailpanel">
          <h2>Vérification de la source</h2>
          <p>
            Cette piste est conservée à son adresse d’origine. Les indicateurs
            et les exports de campagnes l’excluent tant qu’une publication en
            accès libre ne permet pas de confirmer les chiffres.
          </p>
          <p>
            <a
              href={
                "/commune/" +
                signal.code +
                "?annee=" +
                signal.annee +
                "#enquete"
              }
            >
              Consulter le dossier annuel
            </a>
          </p>
        </section>
      </main>
    );
  }
  const other = campaigns.filter((c) => c.code === r.code);
  return (
    <Fiche
      r={r}
      type="fiche"
      other={other}
      contracts={marketCount[r.code || ""] || 0}
    />
  );
}
