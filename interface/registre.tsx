"use client";
import { chemin, autonome } from "../lib/chemins.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Landmark,
  List,
  ListFilter,
  Map as MapIcon,
  MapPin,
  RotateCcw,
  Search,
  ShoppingBasket,
  X,
} from "lucide-react";
import { campaigns, years } from "../lib/catalogue-registre";
import edition from "../data/edition.json";
import {
  contexteMarche,
  csvDownload,
  campaignFields,
  dateFr,
  deptInfo,
  estChiffree,
  euros,
  familyNames,
  ficheLink,
  fieldLabel,
  marketFields,
  marketStages,
  montantTarif,
  naturesTarif,
  num,
  quantiteMarche,
  prixUnitaireMarche,
  stageNames,
  where,
} from "../lib/catalogue-format";
import { analyserRecherche, correspondRecherche } from "../lib/recherche.mjs";
import { recherchePaniers } from "../lib/seniors.mjs";
import { depenseConstatee } from "../lib/dossier-communal.mjs";
import { correspondFamille, libelleNoel } from "../lib/noel.mjs";
import { codePostal, codesDuPostal, localiser, postalRegistre } from "../lib/postal.mjs";
import { annuaireActuel } from "../lib/annuaire-client";
import type { Campaign, Commune, Market, RecordBase } from "../lib/catalogue";
import {
  anneesCOG,
  anneeValide,
  dernierCOG,
  couverture,
  etatCommune,
  libellesEtat,
  preuvesCommune,
  colonnesCommunes,
  ligneCommune,
  pageCommune,
} from "../lib/couverture";
import {
  chercherDansAnnuaire, clear, filtresAvances, lireVue, ouvrirVue, registreInitial, urlRegistre,
  type EtatVue, type Filters, type Vue,
} from "../lib/navigation-registre.mjs";
import CarteCampagnes from "./carte-campagnes";
const size = 10;
const curated = [
  "87085-2026",
  "69273-2024",
  "94046-2025",
  "80021-2017",
  "44047-2024",
  "85191-2024",
];
function weight(r: RecordBase) {
  const idx = curated.indexOf(r.code + "-" + r.year);
  return idx < 0 ? 100 : idx;
}
const filtresEtat: Record<string, string> = {
  remise: "remise",
  reperee: "campagne",
  "marche-seul": "marche",
  inconnue: "inconnue",
  absent: "inconnue",
};
const documentation: Record<string, string> = {
  campagne: "Avec au moins une campagne",
  remise: "Remise documentée",
  reperee: "Campagne repérée, remise à établir",
  "marche-seul": "Marché seul",
  inconnue: "Sans campagne ni marché rattaché",
  marche: "Avec marché",
  absent: "Sans campagne ni marché rattaché",
};
const tris: Record<string, string> = {
  recent: "Plus récents",
  ancien: "Plus anciens",
  nom: "Commune de A à Z",
};
function libelleFiltre(cle: ReturnType<typeof filtresAvances>[number], f: Filters, marche: boolean) {
  const libelle = (noms: Record<string, string>, valeur: string) =>
    Object.hasOwn(noms, valeur) ? noms[valeur] : valeur;
  switch (cle) {
    case "region": return f.region;
    case "dept": return Object.hasOwn(deptInfo, f.dept) ? deptInfo[f.dept][0] + " (" + f.dept + ")" : f.dept;
    case "stage": return libelle(marche ? marketStages : stageNames, f.stage);
    case "family": return f.family === "noel" ? libelleNoel : libelle(familyNames, f.family);
    case "money": return f.money === "depense" ? "Dépenses constatées" : "Avec montant ou prix";
    case "coverage": return libelle(documentation, f.coverage);
    case "sort": return "Tri · " + libelle(tris, f.sort);
  }
}
function communeVisible(code: string, annee: string, filtre: string) {
  if (!filtre) return true;
  if (filtre === "campagne") return preuvesCommune(code, annee)[0] > 0;
  if (filtre === "marche") return preuvesCommune(code, annee)[2] > 0;
  return etatCommune(code, annee) === filtresEtat[filtre];
}
function countLabel(n: number, s: string, p: string) {
  return num(n) + " " + (n === 1 ? s : p);
}
function Select({
  children,
  label,
  value,
  change,
  calendar = false,
}: {
  children: React.ReactNode;
  label: string;
  value: string;
  change: (s: string) => void;
  calendar?: boolean;
}) {
  return (
    <span className={"selectbox" + (calendar ? " cal" : "")}>
      {calendar && <CalendarDays size={15} />}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        {children}
      </select>
      <ChevronDown size={14} className="chev" aria-hidden="true" />
    </span>
  );
}
export function Registre() {
  const [registre, setRegistre] = useState(() => registreInitial(dernierCOG));
  const { tab, vues } = registre;
  const vue = vues[tab];
  const { f, affichage, more, page } = vue;
  const [ready, setReady] = useState(false);
  const modifier = (patch: Partial<EtatVue>) => {
    setRegistre(prev => ouvrirVue(prev, tab, { ...prev.vues[tab], ...patch }));
  };
  const [markets, setMarkets] = useState<Market[] | null>(null),
    [listeGeo, setListeGeo] = useState<{
      annee: number;
      lignes: Commune[];
    } | null>(null),
    [loadError, setLoadError] = useState(""),
    [retry, setRetry] = useState(0);
  const millesime = anneeValide(f.year) ? Number(f.year) : dernierCOG;
  const communes = listeGeo?.annee === millesime ? listeGeo.lignes : null;
  const tableRef = useRef<HTMLDivElement>(null);
  const boutonFiltres = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function read() {
      const cible = lireVue(location.search, anneesCOG, years);
      setRegistre(prev => ouvrirVue(prev, cible.tab, cible.vue));
      setReady(true);
    }
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const u = urlRegistre(location.href, tab, vue);
    if (u.href !== location.href) history.replaceState(history.state, "", u);
  }, [tab, vue, ready]);
  useEffect(() => {
    if (tab === "marches" && markets && f.year && !markets.some(r => String(r.year) === f.year)) {
      setRegistre(prev => {
        const marches = prev.vues.marches;
        if (prev.tab !== "marches" || marches.f.year !== f.year) return prev;
        return ouvrirVue(prev, "marches", { ...marches, page: 1, f: { ...marches.f, year: "" } });
      });
    }
  }, [tab, markets, f.year]);
  const set = (name: keyof Filters, val: string | boolean) => {
    modifier({ f: { ...f, [name]: val }, page: 1 });
  };
  const changeTab = (v: Vue, cible?: EtatVue) => {
    if (v === tab) return;
    const suivant = ouvrirVue(registre, v, cible);
    const u = urlRegistre(location.href, v, suivant.vues[v]);
    history.pushState(history.state, "", u);
    setRegistre(suivant);
  };
  const recherche = analyserRecherche(f.q);
  const sujet = recherchePaniers(f.q);
  const cp = postalRegistre(f.q);
  const codesPostaux = codesDuPostal(cp);
  const lookup = (r: RecordBase) => [
    r.city, r.code, r.dept, where(r), r.region, r.org, r.title,
    (r as Campaign).eligibility,
    tab === "campagnes" && sujet.termes.includes("noel") ? "Noël" : "",
  ].filter(Boolean).join(" ");
  const marketList = markets || [];
  const filtered = useMemo(() => {
    if (tab === "communes") return [];
    const data: RecordBase[] = tab === "marches" ? marketList : campaigns;
    const list = data.filter(
      (r) =>
        (!f.year || String(r.year) === f.year) &&
        (!f.region || r.region === f.region) &&
        (!f.dept || r.dept === f.dept) &&
        (!f.stage || r.stage === f.stage) &&
        ((tab === "campagnes" && f.family === "noel") || correspondFamille(r as Campaign, f.family)) &&
        (!f.money || (f.money === "depense"
          ? tab === "campagnes" && depenseConstatee(r)
          : tab === "marches"
            ? r.amount != null || (r as Market).unitPrice != null ||
              (r as Market).unitPriceMin != null ||
              (r as Market).unitPriceMax != null
            : estChiffree(r as Campaign))) &&
        (cp ? codesPostaux.includes(r.code || "") :
          correspondRecherche(tab === "campagnes" ? sujet : recherche, r.code, () => lookup(r))),
    );
    return list.sort((a, b) => {
      if (f.sort === "nom")
        return a.city.localeCompare(b.city, "fr") || b.year - a.year;
      if (f.sort === "ancien")
        return a.year - b.year || a.city.localeCompare(b.city, "fr");
      if (f.sort === "selection" && tab === "campagnes") {
        const d = weight(a) - weight(b);
        if (d) return d;
      }
      return b.year - a.year || a.city.localeCompare(b.city, "fr");
    });
  }, [f, tab, markets]);
  const towns = useMemo(() => {
    if (!communes || tab !== "communes") return [];
    return communes
      .filter(
        (c) =>
          (!f.region || deptInfo[c[2]]?.[1] === f.region) &&
          (!f.dept || c[2] === f.dept) &&
          communeVisible(c[0], f.year, f.coverage) &&
          (cp ? codesPostaux.includes(c[0]) :
            correspondRecherche(recherche, c[0], () => c.join(" ") + " " + (deptInfo[c[2]] || []).join(" "))),
      )
      .sort(
        (a, b) => a[1].localeCompare(b[1], "fr") || a[0].localeCompare(b[0]),
      );
  }, [tab, communes, f]);
  const isTown = tab === "communes",
    isMarket = tab === "marches",
    n = isTown ? towns.length : filtered.length;
  const needCommunes = isTown || (tab === "campagnes" && !n && f.q.trim().length >= 2);
  useEffect(() => {
    let stopped = false;
    setLoadError("");
    const lire = async <T,>(url: string) => {
      const r = await fetch(url);
      if (!r.ok) throw Error();
      return r.json() as Promise<T>;
    };
    if (isMarket && !markets) {
      lire<Market[]>(chemin("/donnees/marches.json"))
        .then(lignes => { if (!stopped) setMarkets(lignes); })
        .catch(() => { if (!stopped) setLoadError("Le fichier des marchés n’a pas pu être chargé."); });
    } else if (needCommunes && !communes) {
      const chargement = millesime === dernierCOG
        ? annuaireActuel()
        : autonome ? import("../lib/geographie-serveur").then(m => m.annuaireAnnuel(millesime))
          : lire<Commune[]>("/api/annuaire/" + millesime);
      chargement
        .then(lignes => { if (!stopped) setListeGeo({ annee: millesime, lignes }); })
        .catch(() => { if (!stopped) setLoadError("L’annuaire n’a pas pu être chargé."); });
    }
    return () => { stopped = true; };
  }, [isMarket, needCommunes, retry, markets, communes, millesime]);
  const max = Math.max(1, Math.ceil(n / size)),
    actual = Math.min(page, max),
    start = (actual - 1) * size;
  const pending = isMarket ? !markets : isTown ? !communes : false;
  const carte = (autonome || ready) && tab === "campagnes" && affichage === "carte";
  const actifs = filtresAvances(f);
  const filteredAny = !!(f.q || (!isTown && f.year) || actifs.length);
  const bilan = couverture(f.year).bilan;
  const ddYears = isTown
    ? anneesCOG
    : isMarket
      ? Array.from(new Set(marketList.map((r) => r.year))).sort((a, b) => b - a)
      : years;
  const regions = Array.from(
    new Set(
      Object.values(deptInfo)
        .map((v) => v[1])
        .concat(campaigns.map((c) => c.region || "")),
    ),
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "fr"));
  const hitTowns = tab === "campagnes" && !n && f.q && communes
    ? localiser(communes, f.q, f.dept).filter(c =>
        (!f.region || deptInfo[c[2]]?.[1] === f.region) && (cp || !codePostal(f.q) || c[0] === f.q.trim()))
    : [];
  const [exportEnCours, exportation] = useState(false);
  const [erreurExport, signalerExport] = useState(false);
  const save = async () => {
    if (exportEnCours) return;
    signalerExport(false);
    if (isTown) {
      csvDownload(
        "panier-public-communes-" + (f.year || "tous-exercices") + ".csv",
        towns.map((c) => ligneCommune(c, f.year)),
        colonnesCommunes,
      );
      return;
    }
    if (isMarket) {
      csvDownload("panier-public-marches.csv", filtered as unknown as Record<string, unknown>[], marketFields);
      return;
    }
    exportation(true);
    try {
      const { campaignsById } = await import("../lib/catalogue");
      const selection = filtered.map(c => {
        const fiche = campaignsById.get(c.id);
        if (!fiche) throw Error("Fiche absente");
        return fiche;
      });
      csvDownload("panier-public-campagnes.csv", selection as unknown as Record<string, unknown>[], campaignFields);
    } catch { signalerExport(true); }
    finally { exportation(false); }
  };
  const go = (next: number) => {
    modifier({ page: next });
    if (tableRef.current && tableRef.current.getBoundingClientRect().top < 0)
      tableRef.current.scrollIntoView({ block: "start" });
  };
  return (
    <section className="register" data-initial={!ready ? "" : undefined}>
      <div className="reg-title">
        <div>
          <span className="eyebrow rule">
            <time dateTime={edition.date}>Édition du {dateFr(edition.date)}</time>
          </span>
          <h2>Les colis de Noël</h2>
        </div>
        <button
          type="button"
          className="btn light export"
          onClick={save}
          disabled={pending || !n || exportEnCours}
          aria-busy={exportEnCours}
          title="Télécharger tous les résultats de la sélection au format CSV"
        >
          <Download size={16} /> <span>{exportEnCours ? "Préparation…" : <>Exporter <span className="export-format">CSV</span></>}</span>
        </button>
      </div>
      {erreurExport && <p role="alert">Le téléchargement a échoué. Réessayez ou <a href={chemin("/export")}>consultez les fichiers complets</a>.</p>}
      <div className="panel data-panel" ref={tableRef}>
        <div className="tabs" aria-label="Jeu de données">
          {(
            [
              ["campagnes", "Distributions", ShoppingBasket],
              ["marches", "Marchés publics", Archive],
              ["communes", "Annuaire", Landmark],
            ] as const
          ).map(([v, t, Icon]) => (
            <button
              key={v}
              className={tab === v ? "on" : ""}
              type="button"
              aria-pressed={tab === v}
              onClick={() => changeTab(v)}
            >
              <Icon size={16} />
              {t}
            </button>
          ))}
        </div>
        <div className="filters">
          <label className="searchbox">
            <Search size={17} />
            <input
              aria-label="Commune, code postal ou Insee, département, organisme ou bénéficiaires"
              placeholder={isTown ? "Commune, code postal ou Insee…" : "Commune, code postal, public…"}
              value={f.q}
              onChange={(e) => set("q", e.target.value)}
            />
            {f.q && (
              <button
                type="button"
                onClick={() => set("q", "")}
                aria-label="Effacer la recherche"
              >
                <X size={14} />
              </button>
            )}
          </label>
          <Select
            calendar
            value={f.year}
            label={isTown ? "Exercice de l’annuaire" : "Année"}
            change={(v) => set("year", v)}
          >
            <option value="">
              {isTown
                ? "Tous exercices · COG " + dernierCOG
                : "Toutes les années"}
            </option>
            {ddYears.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </Select>
          <button
            type="button"
            className={"btn filters-toggle" + (more ? " toggled" : "")}
            ref={boutonFiltres}
            onClick={() => modifier({ more: !more })}
            aria-expanded={more}
          >
            <ListFilter size={16} /> Filtres{actifs.length > 0 && <b>{actifs.length}</b>}
          </button>
        </div>
        {codePostal(f.q) && (
          <div className="context-line">
            {cp ? "Code postal " + cp + " · communes du référentiel actuel" : (
              <>Code Insee {f.q.trim()} · <button type="button" className="reset"
                onClick={() => set("q", "CP " + f.q.trim())}>Utiliser le code postal {f.q.trim()}</button></>
            )}
          </div>
        )}
        {more && (
          <div className="advanced">
            <label>
              {isTown
                ? "Région ou collectivité actuelle"
                : "Région ou collectivité"}
              <Select
                value={f.region}
                label="Région ou collectivité"
                change={(v) => set("region", v)}
              >
                <option value="">Tous les territoires</option>
                {regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
            </label>
            <label>
              Département
              <Select value={f.dept} label="Département" change={(v) => set("dept", v)}>
                <option value="">Tous les départements</option>
                {Object.keys(deptInfo).sort().map((d) => (
                  <option key={d} value={d}>{d} · {deptInfo[d][0]}</option>
                ))}
              </Select>
            </label>
            {!isTown ? (
              <>
                <label>
                  État de la preuve
                  <Select
                    value={f.stage}
                    label="État de la preuve"
                    change={(v) => set("stage", v)}
                  >
                    <option value="">Tous les états</option>
                    {Object.entries(isMarket ? marketStages : stageNames).map(
                      ([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ),
                    )}
                  </Select>
                </label>
                {!isMarket && (
                  <label>
                    Type de campagne
                    <Select
                      value={f.family === "noel" ? "" : f.family}
                      label="Type de campagne"
                      change={(v) => set("family", v)}
                    >
                      <option value="">Toutes les campagnes de Noël</option>
                      {Object.entries(familyNames).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <label>
                  Ordre d’affichage
                  <Select
                    value={f.sort}
                    label="Trier les résultats"
                    change={(v) => set("sort", v)}
                  >
                    <option value="selection">
                      {isMarket ? "Année décroissante" : "Sélection éditoriale"}
                    </option>
                    {Object.entries(tris).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </label>
                {isMarket ? (
                  <label className="check">
                    <input type="checkbox" checked={f.money === true}
                      onChange={(e) => set("money", e.target.checked)} />{" "}
                    Avec montant ou prix publié
                  </label>
                ) : (
                  <label>
                    Montant
                    <Select label="Filtrer par montant"
                      value={f.money === "depense" ? "depense" : f.money ? "1" : ""}
                      change={v => set("money", v === "depense" ? "depense" : v === "1")}>
                      <option value="">Tous les dossiers</option>
                      <option value="1">Avec montant ou prix publié</option>
                      <option value="depense">Dépenses constatées</option>
                    </Select>
                  </label>
                )}
              </>
            ) : (
              <label>
                Documentation
                <Select
                  label="Documentation"
                  value={f.coverage}
                  change={(v) => set("coverage", v)}
                >
                  <option value="">Toutes les communes</option>
                  {Object.entries(documentation)
                    .filter(([k]) => (k !== "marche" && k !== "absent") || k === f.coverage)
                    .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </label>
            )}
          </div>
        )}
        {!more && actifs.length > 0 && (
          <div className="active-filters" role="group" aria-label="Filtres actifs">
            {actifs.map(cle => {
              const label = libelleFiltre(cle, f, isMarket);
              return (
                <button key={cle} type="button" aria-label={"Retirer le filtre « " + label + " »"}
                  onClick={() => {
                    set(cle, clear[cle]);
                    boutonFiltres.current?.focus({ preventScroll: true });
                  }}>
                  {label} <X size={15} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}
        {tab === "campagnes" && sujet.seniors && (
          <div className="context-line">
            <a href={"/seniors?" + new URLSearchParams({
              q: sujet.codes[0] || sujet.termes.filter(t => !/^(?:\d+ ans|ccas|cias|noel)$/.test(t)).join(" "),
              departement: f.dept, annee: f.year, statut: f.stage,
            })}>Consulter les conditions par commune</a>
          </div>
        )}
        <div className="resultline">
          <span aria-live="polite">
            {pending
              ? "Chargement…"
              : isTown
                ? countLabel(n, "commune", "communes")
                : isMarket
                  ? countLabel(n, "notice ou lot", "notices et lots")
                  : countLabel(n, "campagne", "campagnes")}{" "}
            {!pending && isTown && (
              <span className="faint">
                · référentiel au 1ᵉʳ janvier {millesime}
              </span>
            )}
            {!pending && !isTown && (
              <span className="faint">· {f.year || "toutes années"}</span>
            )}
          </span>
          <div className="reg-display-tools">
            {filteredAny && (
              <button
                type="button"
                className="reset"
                onClick={() => {
                  modifier({ f: isTown ? { ...clear, year: f.year } : clear, page: 1 });
                }}
              >
                <RotateCcw size={13} /> Réinitialiser
              </button>
            )}
            {tab === "campagnes" && (autonome || ready) && (
              <div
                className="reg-display"
                role="group"
                aria-label="Affichage des distributions"
              >
                {(
                  [
                    ["carte", "Carte", MapIcon],
                    ["liste", "Liste", List],
                  ] as const
                ).map(([v, nom, Icon]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={affichage === v}
                    onClick={() => {
                      modifier({ affichage: v, page: 1 });
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    {nom}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {isTown && (
          <div className="context-line">
            <b>
              {f.year
                ? "Couverture nationale de " + f.year
                : "Couverture nationale, tous exercices"}
            </b>
            {" · "}
            {num(bilan.remise)} avec remise documentée, {num(bilan.campagne)}{" "}
            avec une autre trace de campagne, {num(bilan.marche)} avec un marché
            seul et {num(bilan.inconnue)} sans campagne ni marché rattaché.{" "}
            <a href={"/enquetes?annee=" + millesime}>État des enquêtes</a> ·{" "}
            <a href="/methode#couverture">Méthode et sources</a>
          </div>
        )}
        {isMarket && (
          <p className="context-line">
            Un plafond ou une estimation peut couvrir plusieurs années.
            Seul un justificatif de paiement permet de connaître la dépense réelle.
          </p>
        )}
        {loadError && (
          <div role="alert" className="empty">
            <p>{loadError}</p>
            <button className="btn light" onClick={() => setRetry(retry + 1)}>
              Réessayer
            </button>
          </div>
        )}
        {carte && n > 0 && (
          <CarteCampagnes
            lignes={filtered}
            annee={f.year}
            cadrerResultats={
              !!(f.year || f.region || f.dept || f.stage || f.family || f.money || f.q)
            }
          />
        )}
        {!carte && !pending && n > 0 && (
          <div className="table-scroll">
            <table className="registry-table" role="table" aria-label={isTown ? "Annuaire des communes" : isMarket ? "Marchés publics" : "Campagnes de distribution"}>
              <thead role="rowgroup">
                {isTown ? (
                  <tr>
                    <th>Commune</th>
                    <th>Code INSEE</th>
                    <th>Documentation</th>
                  </tr>
                ) : (
                  <tr>
                    <th>{isMarket ? "Territoire / acheteur" : "Territoire"}</th>
                    <th>Année</th>
                    <th>{isMarket ? "Procédure" : "Paniers"}</th>
                    <th>{isMarket ? "Montant publié" : "Montant"}</th>
                  </tr>
                )}
              </thead>
              <tbody role="rowgroup">
                {isTown
                  ? towns.slice(start, start + size).map((c) => (
                      <tr key={c[0]} role="row">
                        <td role="cell">
                          <a
                            className="city-name"
                            href={pageCommune(c[0], f.year)}
                          >
                            {c[1]}
                          </a>
                          <small>
                            {(deptInfo[c[2]] || [])[0]} · {c[2]}
                          </small>
                        </td>
                        <td role="cell"><span className="mobile-field" aria-hidden="true">Insee</span>{c[0]}</td>
                        <td role="cell" className="town-doc">
                          <span
                            className={
                              "pill " +
                              (etatCommune(c[0], f.year) === "remise"
                                ? "ok"
                                : "")
                            }
                          >
                            {etatCommune(c[0], f.year) === "inconnue"
                              ? "Sans campagne ni marché"
                              : libellesEtat[etatCommune(c[0], f.year)]}
                          </span>
                        </td>
                      </tr>
                    ))
                  : filtered.slice(start, start + size).map((r, i) => (
                      <tr key={r.id} role="row">
                        <td role="cell">
                          <div className="loccell">
                            <span className={"place-icon tone" + (i % 4)}>
                              <MapPin size={16} strokeWidth={1.8} />
                            </span>
                            <div>
                              <a
                                className="city-name"
                                href={ficheLink(r, isMarket)}
                              >
                                {r.city || r.org}
                              </a>
                              <small>{where(r) || r.org}</small>
                            </div>
                          </div>
                        </td>
                        <td role="cell">
                          <span className="year-chip">{r.year}</span>
                        </td>
                        <td role="cell">
                          <span className="mobile-field" aria-hidden="true">{isMarket ? "Procédure" : "Paniers"}</span>
                          {isMarket ? (
                            <span className="shorttype">
                              {fieldLabel(r.stage, marketStages)}
                              {quantiteMarche(r as Market) && <small>{quantiteMarche(r as Market)} colis</small>}
                            </span>
                          ) : (
                            <>
                              {r.q == null ? (
                                <span className="faint" title="Nombre de paniers non renseigné">
                                  <span aria-hidden="true">—</span>
                                  <span className="visually-hidden">Nombre non renseigné</span>
                                </span>
                              ) : (
                                <b className="tab-num">{num(r.q)}{(r as Campaign).approx ? "*" : ""}</b>
                              )}
                              <small className="registry-stage" data-stage={r.stage}>
                                {fieldLabel(r.stage, stageNames)}
                              </small>
                            </>
                          )}
                        </td>
                        <td role="cell">
                          <span className="mobile-field" aria-hidden="true">{isMarket ? "Montant publié" : "Montant"}</span>
                          {r.amount != null ? (
                            <>
                              <b className="tab-num">{euros(r.amount)}</b>
                              <small>
                                {r.tax || "Fiscalité n. p."}
                                {isMarket ? " · " + contexteMarche(r as Market) :
                                  " · " +
                                    ({
                                      budget: "budget",
                                      devis: "devis",
                                      commande: "commande",
                                      depense: "dépense",
                                      valeur: "valeur",
                                    }[r.amountKind || ""] || "publié")}
                              </small>
                            </>
                          ) : isMarket && prixUnitaireMarche(r as Market) ? (
                            <>
                              <b className="tab-num">{prixUnitaireMarche(r as Market)}</b>
                              <small>par unité · {(r as Market).unitTax || "Fiscalité n. p."}</small>
                            </>
                          ) : !isMarket && typeof r.unit === "number" ? (
                            <>
                              <b className="tab-num">{euros(r.unit)}</b>
                              <small>
                                {(r as Campaign).unitKind === "estime" ? "Estimation par panier" :
                                  (r as Campaign).unitKind === "valeur" ? "Valeur par panier" : "Prix par panier"} {(r as Campaign).unitTax || ""}
                              </small>
                            </>
                          ) : !isMarket && (r as Campaign).tarifs?.length ? (
                            <TarifsRegistre tarifs={(r as Campaign).tarifs!} />
                          ) : (
                            <>
                              <span className="faint">—</span>
                              <small>À documenter</small>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        )}
        {!pending && n === 0 && !loadError && (
          <div className="empty">
            <FolderOpen size={29} />
            <h3>
              {isTown
                ? "Aucune commune trouvée"
                : "Aucune fiche pour cette recherche"}
            </h3>
            {hitTowns.length ? (
              <>
                <p>Consultez le dossier communal pour vérifier les autres années et les sources disponibles.</p>
                {hitTowns.map(([code, nom, dept]) => (
                  <p key={code}>
                    <a className="txt-btn" href={pageCommune(code, f.year)}>
                      {nom} · {deptInfo[dept]?.[0]} ({dept})
                    </a>
                  </p>
                ))}
              </>
            ) : (
              <p>Essayez un autre nom ou élargissez les filtres.</p>
            )}
            {f.q && (actifs.some(cle => cle !== "sort") || f.year) && (
              <button type="button" className="btn green" onClick={() =>
                modifier({ f: { ...clear, q: f.q, sort: f.sort }, page: 1 })
              }>
                Retirer les filtres et garder la recherche
              </button>
            )}
            {tab === "campagnes" && (
              <button
                className="btn light"
                type="button"
                onClick={() => changeTab("communes", chercherDansAnnuaire(f, millesime))}
              >
                Chercher dans l’annuaire
              </button>
            )}
          </div>
        )}
        {!carte && n > 0 && !pending && (
          <div className="pager">
            <span>
              {num(start + 1)}–{num(Math.min(start + size, n))} sur {num(n)}
            </span>
            <div>
              <button
                aria-label="Page précédente"
                disabled={actual === 1}
                onClick={() => go(actual - 1)}
              >
                <ChevronLeft size={17} />
              </button>
              <span>
                {num(actual)} / {num(max)}
              </span>
              <button
                aria-label="Page suivante"
                disabled={actual === max}
                onClick={() => go(actual + 1)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
        )}
      </div>
      {!carte && (
        <p className="table-foot">
          <FileText size={14} />
          {tab === "campagnes"
            ? "Un tiret indique une donnée non renseignée. L’astérisque signale un volume arrondi ou une borne. Les totaux peuvent inclure plusieurs publics."
            : tab === "marches"
              ? "Les notices et les lots peuvent concerner une même opération d’achat."
              : "Référentiel communal de l’Insee au 1ᵉʳ janvier " + millesime + "."}
        </p>
      )}
    </section>
  );
}

function TarifsRegistre({ tarifs }: { tarifs: NonNullable<Campaign["tarifs"]> }) {
  return <>{tarifs.map((t,i) => (
    <div key={i} className="reg-tarif">
      <b className="tab-num">{montantTarif(t)}</b>
      <small>{t.format} · {naturesTarif[t.nature].toLocaleLowerCase("fr")}</small>
    </div>
  ))}</>;
}
