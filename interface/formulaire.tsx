"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, FileText, LockKeyhole, Send } from "lucide-react";
import { chemin, telechargerJSON, autonome } from "../lib/chemins.mjs";
import { brouillonCompatible, cleBrouillon } from "../lib/brouillon-contribution.mjs";
import { ContributionIA } from "./contribution-ia";
import { trouverCommunes } from "../lib/seniors.mjs";
import { anneeCourante, panierDeNoelDocumente, precisionNoel, publicDocumente } from "../lib/contribution-ia.mjs";
import { urlPublique } from "../lib/source-publique.mjs";
import type { Brouillon } from "../lib/brouillon-ia.mjs";
import type { Commune } from "../lib/catalogue";
function referenceDepot() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, "0")).join("");
}
type Form = Brouillon & { reference: string };
type Entry = { id: string; commune: string; annee: number; etat: string };
const ancienneCle = "panier-public-brouillon";
export function Formulaire({
  initial,
  marche,
  signed,
  redacteur,
  entries,
  configuration,
  prefill = {},
}: {
  initial: Pick<Brouillon, "commune" | "annee" | "fiche" | "code_insee" | "organisme">;
  marche: boolean;
  signed: boolean;
  redacteur: boolean;
  entries: Entry[];
  configuration?: { depot: string; contact: string };
  prefill?: { source?:string; mission?:string };
}) {
  const [form, setForm] = useState<Form>({
    ...initial,
    source: "",
    observations: "",
    reference: "",
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [sent, setSent] = useState<(Entry & { deja_recue?: boolean }) | null>(null),
    [loaded, setLoaded] = useState(false);
  const [mine, setMine] = useState(entries);
  const [exporte, confirmerExport] = useState(false);
  const enLigne = autonome ? !!configuration?.depot : signed;
  const ajouterRecuIA = useCallback((recu: Entry) => setMine(avant => [recu, ...avant.filter(x => x.id !== recu.id)]), []);
  const sending = useRef(false);
  const [relire, demanderRelecture] = useState(false);
  const cle = ancienneCle + ":" + cleBrouillon(initial) + (prefill.mission ? ":" + prefill.mission : "");
  useEffect(() => {
    let saved: Partial<Form> = {};
    let fromLegacy = false;
    try {
      const byContext = sessionStorage.getItem(cle);
      fromLegacy = byContext === null;
      const parsed = JSON.parse((byContext ?? sessionStorage.getItem(ancienneCle)) || "{}");
      if (parsed && typeof parsed === "object" && (!fromLegacy || brouillonCompatible(initial, parsed))) {
        demanderRelecture(parsed.relire === true);
        for (const k of ["commune", "code_insee", "annee", "fiche", "reference", "organisme", "source", "observations"] as const) {
          if (typeof parsed[k] === "string") saved[k] = parsed[k];
        }
        // Transférer uniquement les brouillons compatibles avec cette fiche.
        if (fromLegacy && Object.keys(saved).length) {
          sessionStorage.setItem(cle, JSON.stringify(saved));
          sessionStorage.removeItem(ancienneCle);
        }
      }
    } catch {}
    setForm({
      commune: saved.commune ?? initial.commune,
      code_insee: saved.code_insee ?? (saved.commune && saved.commune !== initial.commune ? "" : initial.code_insee),
      annee: saved.annee ?? (initial.annee || String(anneeCourante())),
      fiche: saved.fiche ?? initial.fiche,
      organisme: saved.organisme ?? initial.organisme,
      source: saved.source ?? prefill.source ?? "",
      observations: saved.observations ?? "",
      reference: saved.reference ?? referenceDepot(),
    });
    setLoaded(true);
  }, [cle, initial.commune, initial.annee, initial.fiche, initial.code_insee, initial.organisme]);
  useEffect(() => {
    if (loaded && !sent)
      try {
        sessionStorage.setItem(cle, JSON.stringify({ ...form, relire }));
      } catch {}
  }, [cle, form, loaded, sent, relire]);

  const [communes, setCommunes] = useState<Commune[]>([]);
  const [ouvert, ouvrir] = useState(false);
  const [actif, pointer] = useState(-1);
  const source = useRef<HTMLInputElement>(null);
  const anneeMax = anneeCourante();
  useEffect(() => {
    if (form.fiche || communes.length || (!ouvert && !form.commune)) return;
    const controller = new AbortController();
    fetch(chemin("/donnees/communes.json"), { signal: controller.signal })
      .then(r => r.ok ? r.json() : [])
      .then(data => { if (Array.isArray(data)) setCommunes(data); })
      .catch(() => {}); // Le serveur peut aussi reconnaître le nom saisi.
    return () => controller.abort();
  }, [ouvert, Boolean(form.commune),form.fiche,communes.length]);
  const suggestions = ouvert && !form.code_insee && form.commune.trim().length >= 2
    ? trouverCommunes(communes, form.commune, "", true) : [];
  function modifier(champs: Partial<Brouillon>) {
    setError("");
    confirmerExport(false);
    setForm({ ...form, ...champs, reference: referenceDepot() });
  }
  function choisir([code_insee, commune]: Commune) {
    modifier({ code_insee, commune });
    ouvrir(false);
    pointer(-1);
  }
  function completer(d: Brouillon) {
    modifier(d);
    demanderRelecture(true);
    source.current?.focus();
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || !loaded) return;
    const fichier = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "fichier";
    if (!fichier && !enLigne) return;
    if (!urlPublique(form.source))
      return setError("Indiquez un lien HTTPS public sans identifiants ni jeton d’accès.");
    if (!form.fiche && !publicDocumente(form.observations))
      return setError("Précisez comment la source désigne les aînés ou retraités, par exemple avec un âge minimum.");
    if (!form.fiche && !panierDeNoelDocumente(form.observations)) return setError(precisionNoel);
    let liste=communes;
    if(!form.fiche&&!form.code_insee&&!liste.length) {
      try {liste=await (await fetch(chemin("/donnees/communes.json"))).json();}
      catch {return setError("Impossible de vérifier la commune. Réessayez dans un instant.");}
    }
    const lieux = !form.fiche && !form.code_insee ? trouverCommunes(liste, form.commune, "") : [];
    if (lieux.length > 1)
      return setError("Plusieurs communes portent ce nom. Sélectionnez la bonne commune dans la liste.");
    if (!form.fiche && !form.code_insee && !lieux.length)
      return setError("Choisissez une commune de l’annuaire pour identifier le territoire.");
    const proposition = lieux.length === 1 ? { ...form, commune: lieux[0][1], code_insee: lieux[0][0] } : form;
    if (fichier) {
      setError("");
      telechargerJSON("proposition-panier-" + (proposition.code_insee || "collectivite") + "-" + proposition.annee + ".json", {
        format: "panier-public/proposition", version: 1, proposition,
      });
      confirmerExport(true);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(autonome ? configuration!.depot : "/api/propositions", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefill.mission ? {...proposition,mission:prefill.mission} : proposition),
      });
      const result = await response.json() as Entry & { message?: string; deja_recue?: boolean };
      if (!response.ok || !result.id) throw Error(result.message || "L’envoi n’a pas abouti. Votre brouillon est conservé.");
      setSent(result);
      ajouterRecuIA(result);
      try { sessionStorage.removeItem(cle); } catch {}
    } catch (e) {
      setError(e instanceof TypeError || e instanceof SyntaxError ? "Réception non confirmée. Votre brouillon est conservé dans cet onglet. Vous pouvez aussi télécharger votre proposition." : (e as Error).message || "L’envoi n’a pas abouti.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const contexte = new URLSearchParams();
  if (initial.fiche) contexte.set("fiche", initial.fiche);
  else {
    if (initial.commune) contexte.set("commune", initial.commune);
    if (initial.annee) contexte.set("annee", initial.annee);
  }
  const retour = "/contribuer" + (contexte.size ? "?" + contexte : "");
  const archives = mine.filter(x => ["classee", "integree", "verifiee"].includes(x.etat));
  const enCours = mine.filter(x => !archives.includes(x));
  const etats: Record<string, string> = {
    a_verifier: "À vérifier", analysee: "À recouper", retenue: "À intégrer",
    integree: "Intégrée", classee: "Classée", verifiee: "Confirmée, archivée",
  };
  const liste = (rows: Entry[]) => <ul className="mine">
    {rows.map(x => <li key={x.id}>
      <strong>{x.commune} · {x.annee}</strong><span>{etats[x.etat] || x.etat}</span>
    </li>)}
  </ul>;
  return (
    <main className="wrap sub-main proposer" id="contenu">
      <div className="proposer-nav">
        <a href="/" className="crumb">Accueil</a>
        {redacteur && <a className="btn light" href="/relecture"><FileText size={16}/> Espace de rédaction</a>}
      </div>
      <div className="sub-title">
        <span className="eyebrow rule">Contribution citoyenne</span>
        <h1>Proposer <em>une source.</em></h1>
        <p>Partagez un bulletin municipal, un article ou une délibération sur les paniers garnis de Noël ou de fin d’année destinés aux aînés et retraités.</p>
      </div>
      <p className="liens-collectif"><a href="/missions">Choisir une recherche ou proposer un lot</a>
        <a href="/relecture">Espace des relecteurs</a></p>
      <div className="proposer-colonnes">
        <section className="panel detailpanel">
          {sent ? (
            <div className="success" role="status">
              <span className="icon-tile mint"><Check /></span>
              <h2>{sent.deja_recue ? "Source déjà reçue" : "Source reçue"}</h2>
              <p>{sent.commune} · {sent.annee} · {etats[sent.etat] || sent.etat}</p>
              {autonome ? <p>Conservez la référence de votre dépôt. La rédaction examinera votre source avant toute publication.</p>
                : <p>Vous pouvez suivre cette proposition dans <a href="#mes-propositions">Mes propositions</a>.</p>}
              <p className="fineprint">Référence {sent.id}</p>
              <a className="btn green" href="/contribuer">Proposer une autre source</a>
            </div>
          ) : (
            <form className="contrib-form" onSubmit={submit}>
              <fieldset disabled={busy || !loaded}>
                {prefill.mission && <p className="formnotice">Cette proposition complète une <a href={"/missions?id=" + prefill.mission}>recherche du collectif</a>. Remplacez le lien prérempli si vous avez trouvé une autre pièce.</p>}
                {form.fiche && <p className="formnotice">
                  <a href={(marche ? "/marche/" : "/fiche/") + encodeURIComponent(form.fiche)}>Complément à la fiche de {form.commune} · {form.annee}</a>
                  <a href="/contribuer">Autre campagne</a>
                </p>}
                <label>
                  Lien public du document
                  <input ref={source} className="field" type="url" required maxLength={2048}
                    placeholder="https://…" value={form.source} onChange={e => modifier({source: e.target.value})} />
                </label>
                <div className="form-grid">
                  <div className="choix-commune">
                    <label htmlFor="commune-proposee">Commune ou code INSEE</label>
                    <input id="commune-proposee" role="combobox" aria-expanded={suggestions.length > 0}
                      aria-controls="suggestions-proposition" aria-autocomplete="list" autoComplete="off"
                      aria-activedescendant={suggestions[actif] ? "proposer-" + actif : undefined}
                      className="field" required readOnly={!!form.fiche} maxLength={180}
                      placeholder="Ex. Limoges ou 87085" value={form.commune}
                      onChange={e => { modifier({ commune: e.target.value, code_insee: "" }); pointer(-1); ouvrir(true); }}
                      onFocus={() => ouvrir(!form.fiche)} onBlur={() => { ouvrir(false); pointer(-1); }}
                      onKeyDown={e => {
                        if (e.key === "Escape") ouvrir(false);
                        if (!suggestions.length) return;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          pointer(e.key === "ArrowDown" ? (actif+1)%suggestions.length : actif <= 0 ? suggestions.length-1 : actif-1);
                        }
                        if (e.key === "Enter" && suggestions[actif]) { e.preventDefault(); choisir(suggestions[actif]); }
                      }} />
                    <ul id="suggestions-proposition" role="listbox" aria-label="Communes proposées" hidden={!suggestions.length}>
                      {suggestions.map((c,i) => <li key={c[0]} id={"proposer-"+i} role="option"
                        aria-selected={actif === i} onMouseDown={e => e.preventDefault()} onClick={() => choisir(c)}>
                        <strong>{c[1]} ({c[2]})</strong> · {c[0]}
                      </li>)}
                    </ul>
                    {form.code_insee && <small>Code INSEE {form.code_insee}</small>}
                  </div>
                  <label>
                    Année de la campagne
                    <input className="field" type="number" min={2004} max={anneeMax} required
                      readOnly={!!form.fiche} value={form.annee} onChange={e => modifier({annee: e.target.value})} />
                  </label>
                </div>
                <label>
                  Court extrait ou résumé
                  <textarea className="field" rows={4} minLength={10} maxLength={3500} required
                    placeholder={form.fiche ? "Précisez le complément et son emplacement dans la source."
                      : "Ex. Le bulletin indique en page 8 que les habitants de 70 ans et plus ont reçu un colis gourmand de Noël le 12 décembre."}
                    value={form.observations} onChange={e => modifier({observations: e.target.value})} />
                  <small>{!form.fiche && "Indiquez le lien avec Noël ou la fin d’année et précisez le public ou l’âge minimum. "}Distinguez les paniers annoncés des paniers remis. Pour une campagne mixte, précisez à qui se rapportent les chiffres.</small>
                </label>
                <label>
                  Organisme responsable <span>(facultatif)</span>
                  <input className="field" maxLength={220} placeholder="Mairie, CCAS, intercommunalité…"
                    value={form.organisme} onChange={e => modifier({organisme: e.target.value})} />
                </label>
                <p className="formnotice">{autonome
                  ? enLigne ? "Envoi sans compte. Le collectif vérifie chaque proposition en privé avant toute publication." :
                    "L’envoi en ligne est temporairement indisponible. Vous pouvez préparer votre proposition et la télécharger pour la conserver."
                  : "Une IA vérifie les sources publiques, recherche d’autres preuves et classe les propositions. Aucune publication n’est automatique."} Ne saisissez aucun nom de particulier, numéro de téléphone ou e-mail personnel.</p>
                {relire && <label className="validation-ia"><input key={form.reference} type="checkbox" required /> J’ai relu le brouillon et vérifié la source.</label>}
                {error && <p className="error" role="alert">{error}</p>}
                {enLigne ? (
                  <button type="submit" className="btn green">
                    <Send size={16} /> {busy ? "Transmission en cours…" : "Transmettre la source"}
                  </button>
                ) : autonome ? null : (
                  <a className="btn green" target="_top" href={"/signin-with-chatgpt?return_to=" + encodeURIComponent(retour)}>
                    <LockKeyhole size={16} /> Se connecter pour transmettre
                  </a>
                )}
                <button className={"btn " + (autonome && !enLigne ? "green" : "light")} type="submit" value="fichier">
                  <Download size={16} aria-hidden="true" />Télécharger la proposition
                </button>
                {exporte && <p role="status" className="formnotice">Fichier JSON préparé. Aucune transmission automatique.{" "}
                  {configuration?.contact && <a href={configuration.contact}>Contacter la rédaction</a>}</p>}
              </fieldset>
            </form>
          )}
        </section>
        <aside>
          {!autonome && !sent && <ContributionIA signed={signed} draft={form} onDraft={completer}
            onRecu={ajouterRecuIA} disabled={!loaded || busy} />}
          <div className="proposer-aide">
            <h2>Avant de transmettre</h2>
            <p>Pour compléter un prix, indiquez la page du document et précisez s’il s’agit d’un budget, d’une commande ou d’une dépense. Distinguez le montant total du prix par colis.</p>
            <p>Ouvrez le lien et vérifiez la date de la campagne. Une publication de janvier peut concerner le Noël précédent.</p>
            <a href="/#registre">Vérifier si la campagne existe</a>
            <a href="/methode#seniors">Consulter les critères</a>
            <details className="notice-depot"><summary>Confidentialité</summary>
              <p>Le collectif ne demande aucun compte ni aucune coordonnée. Le brouillon reste dans cet onglet. Un téléchargement seul ne transmet rien.</p>
              {enLigne && <p>L’envoi transmet les champs de la proposition au service du collectif sur Cloudflare. La base privée conserve les informations saisies, la date et une référence. Elle ne contient aucun champ d’adresse IP.</p>}
              <p>Les hébergeurs traitent les requêtes réseau. Les sources et les chiffres retenus peuvent être publiés. Conservez votre référence si vous avez transmis une proposition.</p>
            </details>
          </div>
        </aside>
      </div>
      {!autonome && signed && <section className="panel detailpanel suivi-personnel" id="mes-propositions">
        <h2>Mes propositions</h2>
        {enCours.some(x => x.etat === "analysee") && <p>Pour les dossiers « À recouper », l’IA peut reprendre la recherche après 48 heures. Vous n’avez rien à faire.</p>}
        <h3>En cours ({enCours.length})</h3>
        {enCours.length ? liste(enCours) : <p>Aucune proposition en cours.</p>}
        {archives.length > 0 && <details>
          <summary>Archives ({archives.length})</summary>
          {archives.some(x => x.etat === "verifiee") && <p>« Confirmée, archivée » signifie que l’IA a trouvé des éléments concordants. La confirmation ne déclenche aucune publication dans le registre.</p>}
          {liste(archives)}
        </details>}
        {entries.length === 100 && <p>Affichage limité à 100 propositions, en priorité celles en cours.</p>}
      </section>}
    </main>
  );
}
