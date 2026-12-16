import { deptInfo, num } from "../../lib/catalogue-format";
import { anneesCOG, anneeValide, dernierCOG, etatCommune, type BilanAnnuel } from "../../lib/couverture";
import { annuaireAnnuel } from "../../lib/geographie-serveur";

export const metadata = { title: "Couverture des communes par département" };
const pourcent = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const vide = (): BilanAnnuel => ({ communes: 0, remise: 0, campagne: 0, marche: 0, inconnue: 0 });
const taux = (b: BilanAnnuel) => (b.campagne + b.remise) / (b.communes || 1);
type Params = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const annee = typeof params.annee === "string" && anneeValide(params.annee) ? params.annee : "";
  const totaux = vide();
  const bilans = new Map<string, BilanAnnuel>();
  for (const [code, , dept] of annuaireAnnuel(Number(annee) || dernierCOG)) {
    const b = bilans.get(dept) ?? vide();
    b.communes++;
    b[etatCommune(code, annee)]++;
    bilans.set(dept, b);
  }
  const departements = [...bilans.keys()].sort();
  const dept = typeof params.departement === "string" && bilans.has(params.departement) ? params.departement : "";
  const tri = params.tri === "moins" || params.tri === "plus" ? params.tri : "code";
  const lignes = [...bilans].filter(([d]) => !dept || d === dept).sort(([d, a], [e, b]) =>
    (tri === "code" ? 0 : (taux(a) - taux(b)) * (tri === "moins" ? 1 : -1)) || d.localeCompare(e, "fr"));
  for (const [, b] of lignes) for (const cle of Object.keys(totaux) as (keyof BilanAnnuel)[]) totaux[cle] += b[cle];
  const annuaire = (d: string, couverture: string) => "/?vue=communes&annee=" + (annee || "toutes") +
    (d ? "&departement=" + d : "") + "&couverture=" + couverture + "#registre";
  const nom = (d: string) => deptInfo[d]?.[0] || d;
  return <main className="wrap sub-main" id="contenu">
    <div className="crumbs"><a href="/">Accueil</a> / Couverture territoriale</div>
    <div className="sub-title">
      <span className="eyebrow rule">État du recensement</span>
      <h1>Couverture <em>territoriale.</em></h1>
      <p>Repérez les communes déjà documentées et celles pour lesquelles une source serait utile. Une commune sans fiche peut aussi distribuer des paniers.</p>
    </div>
    <form className="panel barre-outils" action="/couverture#bilan">
      <label>Département ou collectivité
        <select className="field" name="departement" defaultValue={dept}>
          <option value="">France entière</option>
          {departements.map(d => <option value={d} key={d}>{d} · {nom(d)}</option>)}
        </select>
      </label>
      <label>Année
        <select className="field" name="annee" defaultValue={annee}>
          <option value="">Toutes les années</option>
          {anneesCOG.map(a => <option value={a} key={a}>{a}</option>)}
        </select>
      </label>
      <label>Afficher d’abord
        <select className="field" name="tri" defaultValue={tri}>
          <option value="code">Par numéro</option><option value="moins">Les moins couverts</option><option value="plus">Les plus couverts</option>
        </select>
      </label>
      <button className="btn green">Afficher</button>
      {dept && <a className="reinitialiser" href={"/couverture?annee=" + annee + "&tri=" + tri}>Toute la France</a>}
    </form>
    <section className="bilan-territoire" id="bilan">
      <h2>{dept ? nom(dept) : "France entière"} · {annee || "Toutes les années"}</h2>
      <p><strong>{pourcent.format(taux(totaux))}</strong> des communes ont une campagne recensée, soit{" "}
        <a href={annuaire(dept, "campagne")}>{num(totaux.remise + totaux.campagne)} sur {num(totaux.communes)}</a>.
      </p>
      <p>Chaque nombre ouvre l’annuaire correspondant. Les remises attestées sont incluses dans les campagnes.</p>
    </section>
    <div className="panel table-couverture">
      <div className="bilan-ligne bilan-labels">
        <span>Département ou collectivité</span><span>Couverture</span>
        <span>Avec campagne</span><span>Dont remise attestée</span><span>Marché seul</span><span>Sans campagne ni marché</span>
      </div>
      {lignes.map(([d, b]) => <section key={d} className="bilan-ligne">
        <h3>{d} · {nom(d)}</h3>
        <div><progress value={taux(b)} max="1" aria-label={"Couverture de " + nom(d)} /> {pourcent.format(taux(b))}</div>
        {([["campagne", "Avec campagne", b.remise + b.campagne], ["remise", "Dont remise attestée", b.remise],
          ["marche-seul", "Marché seul", b.marche], ["inconnue", "Sans campagne ni marché", b.inconnue]] as const).map(([filtre, titre, n]) =>
          <a key={filtre} href={annuaire(d, filtre)} aria-label={nom(d) + " · " + titre + " · " + n}>
            <span>{titre}</span>{num(n)}{filtre === "campagne" && " / " + num(b.communes)}
          </a>)}
      </section>)}
    </div>
    <p className="note-outils">Communes au 1ᵉʳ janvier {annee || dernierCOG}.{" "}
      <a href="/methode#couverture">Méthode et annuaires</a> · <a href="/contribuer">Proposer une source</a></p>
  </main>;
}
