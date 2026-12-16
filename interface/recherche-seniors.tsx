"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MapPin, Search, X } from "lucide-react";
import { deptInfo, stageNames } from "../lib/catalogue-format";
import type { Commune } from "../lib/catalogue";
import { annuaireActuel } from "../lib/annuaire-client";
import { chemin } from "../lib/chemins.mjs";
let geographie: typeof import("../lib/postal.mjs") | undefined;
async function lieuxEtCodes(){
  const [liste,index]=await Promise.all([annuaireActuel(),import("../lib/postal.mjs")]);
  geographie=index;
  return liste;
}
const libelleCode=(q:string, code:string)=>geographie?.libelleCode(q,code) || "Insee "+code;
const localiser=(list:Commune[],q:string,dept="",proposer=false)=>geographie?.localiser(list,q,dept,proposer)||[];

type Props = {
  recherche: string;
  lieu?: Commune;
  departement: string;
  annees: number[];
  annee: string;
  statut: string;
};

type ChampProps = {
  texte: string;
  choix?: Commune;
  dept?: string;
  accueil?: boolean;
  titre?: string;
  modifier: (texte: string, lieu?: Commune) => void;
};

export function ChampCommune({ texte, choix, dept = "", accueil, titre, modifier }: ChampProps) {
  const [ouvert, ouvrir] = useState(false);
  const [actif, pointer] = useState(-1);
  const [communes, charger] = useState<Commune[]>([]);
  const saisie = useRef<HTMLInputElement>(null);
  const liste = useRef<HTMLUListElement>(null);
  const uid = useId();
  const id = accueil ? "commune-accueil" : titre ? "commune-" + uid : "commune-senior";
  const options = useMemo(() =>
    ouvert && !choix && texte.trim().length >= 2 ? localiser(communes, texte, dept, true) : [],
    [communes, dept, texte, choix, ouvert]);

  useEffect(() => {
    if (actif >= 0) liste.current?.children[actif]?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [actif]);

  function fermer() {
    ouvrir(false);
    pointer(-1);
  }
  function selection(c: Commune) {
    fermer();
    modifier(c[1], c);
    if (!accueil) saisie.current?.focus();
  }
  function saisir(valeur: string) {
    modifier(valeur);
    pointer(-1);
    ouvrir(true);
  }
  function suggerer() {
    ouvrir(true);
    // Le formulaire GET reste utilisable même en cas d’échec des suggestions.
    if (!communes.length) lieuxEtCodes().then(charger).catch(() => {});
  }

  return (
    <div className="senior-town">
      <label className={accueil ? "visually-hidden" : undefined} htmlFor={id}>{titre || "Commune, code postal ou Insee"}</label>
      <div className="senior-input">
        <MapPin size={19} aria-hidden="true" />
        <input ref={saisie} id={id} className="field" placeholder={accueil || titre ? "Commune ou code postal" : "Ex. Limoges ou 87000"}
          autoComplete="off" maxLength={100} role="combobox" aria-expanded={options.length > 0}
          aria-autocomplete="list" aria-controls={id + "-liste"} enterKeyHint="search"
          aria-activedescendant={options[actif] ? id + "-" + actif : undefined}
          name="q" value={texte}
          onChange={e => saisir(e.target.value)}
          onFocus={suggerer}
          onBlur={fermer}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") fermer();
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              ouvrir(true);
              if (options.length) pointer(e.key === "ArrowDown"
                ? (actif + 1) % options.length : actif <= 0 ? options.length - 1 : actif - 1);
            }
            if (e.key === "Enter" && options[actif]) {
              e.preventDefault();
              selection(options[actif]);
            }
          }} />
        {choix && <input type="hidden" name="code" value={choix[0]} />}
        {!choix && <input type="hidden" name="saisie" value="1" />}
        {texte && <button type="button" aria-label="Effacer la commune" onClick={() => {
          saisir(""); saisie.current?.focus();
        }}><X size={18} /></button>}
      </div>
      <ul ref={liste} role="listbox" aria-label="Communes proposées" id={id + "-liste"} hidden={!options.length}>
        {options.map((c, i) => <li role="option" key={c[0]} id={id + "-" + i}
          aria-selected={actif === i} onMouseDown={e => e.preventDefault()}
          onClick={() => selection(c)}>
          <strong>{c[1]}</strong> <span>{deptInfo[c[2]]?.[0]} ({c[2]}) · {libelleCode(texte, c[0])}</span>
        </li>)}
      </ul>
    </div>
  );
}

export function RechercheAccueil() {
  const [texte, saisir] = useState("");
  return (
    <form className="hero-lookup" action="/seniors#recherche" method="get" role="search" aria-label="Colis de Noël par commune">
      <ChampCommune accueil texte={texte} modifier={(valeur, commune) => {
        saisir(valeur);
        if (commune) window.location.assign(chemin("/seniors?q=" + encodeURIComponent(commune[0]) + "#campagnes"));
      }} />
      <button type="submit" className="btn green" aria-label="Rechercher">
        <Search size={19} aria-hidden="true" /><span>Rechercher</span>
      </button>
    </form>
  );
}

export function RechercheSeniors({ recherche, lieu, departement, annees, annee, statut }: Props) {
  const [texte, saisir] = useState(lieu?.[1] || recherche);
  const [choix, choisir] = useState(lieu);
  const [dept, changerDept] = useState(departement);
  function modifier(valeur: string, commune?: Commune) {
    saisir(valeur);
    choisir(commune);
  }
  return (
    <form className="senior-search panel" method="get" action="/seniors#recherche" role="search" aria-label="Colis de Noël des aînés">
      <ChampCommune texte={texte} choix={choix} dept={dept} modifier={modifier} />
      <label>Département
        <select className="field" name="departement" value={dept} onChange={e => {
          changerDept(e.target.value);
          if (choix && e.target.value && choix[2] !== e.target.value) modifier("");
        }}>
          <option value="">Tous les départements</option>
          {Object.keys(deptInfo).sort().map(d =>
            <option key={d} value={d}>{d} · {deptInfo[d][0]}</option>)}
        </select>
      </label>
      <label>Année
        <select className="field" name="annee" defaultValue={annee}>
          <option value="">Toutes</option>
          {annees.map(a => <option key={a}>{a}</option>)}
        </select>
      </label>
      <label>État de la campagne
        <select className="field" name="statut" defaultValue={statut}>
          <option value="">Tous les états</option>
          {Object.entries(stageNames).map(([v, libelle]) =>
            <option key={v} value={v}>{libelle}</option>)}
        </select>
      </label>
      <button className="btn green"><Search size={19} aria-hidden="true" />Rechercher</button>
    </form>
  );
}

export function AjouterCommune({ titre, action, codes, ajouter, inactif }: {
  titre: string; action: string; codes: string[]; ajouter: (c: Commune) => void; inactif?: boolean;
}) {
  const [texte, saisir] = useState("");
  const [choix, choisir] = useState<Commune>();
  const [message, informer] = useState("");
  const [liste, montrer] = useState<Commune[]>([]);
  function modifier(valeur: string, commune?: Commune) {
    saisir(valeur);
    choisir(commune);
    informer("");
    montrer([]);
  }
  function ajouterChoix(c: Commune) {
    if (inactif) return;
    if (codes.includes(c[0])) {
      informer(c[1] + " figure déjà dans votre sélection.");
      return;
    }
    ajouter(c);
    modifier("");
  }
  return <form className="ajout-ville" onSubmit={async e => {
    e.preventDefault();
    if (choix) return ajouterChoix(choix);
    if (!texte.trim()) return informer("Indiquez une commune ou un code postal.");
    try {
      const resultats = localiser(await lieuxEtCodes(), texte);
      if (resultats.length === 1) return ajouterChoix(resultats[0]);
      montrer(resultats);
      informer(resultats.length ? "Choisissez votre commune." : "Aucune commune trouvée. Vérifiez le nom ou le code postal.");
    } catch { informer("L’annuaire est indisponible. Réessayez dans un instant."); }
  }}>
    <ChampCommune texte={texte} choix={choix} titre={titre} modifier={modifier} />
    <button className="btn green" disabled={inactif}>{action}</button>
    {message && <p role="status">{message}</p>}
    {!!liste.length && <div className="choix-ville">{liste.map(c =>
      <button key={c[0]} type="button" className="btn light" onClick={() => ajouterChoix(c)}>
        {c[1]} ({c[2]}) · {libelleCode(texte, c[0])}
      </button>)}</div>}
  </form>;
}
