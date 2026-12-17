"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileText, LockKeyhole, Send } from "lucide-react";
import { chemin, telechargerJSON, autonome } from "../lib/chemins.mjs";
import { brouillonCompatible, cleBrouillon, remarqueDepot, signalCorrection } from "../lib/brouillon-contribution.mjs";
import { anneeDuDepot, suggestionsDepot } from "../lib/liens-contribution.mjs";
import { ContributionIA } from "./contribution-ia";
import { trouverCommunes } from "../lib/seniors.mjs";
import { anneeCourante } from "../lib/contribution-ia.mjs";
import { sansCoordonnees, urlPublique } from "../lib/source-publique.mjs";
import type { Brouillon } from "../lib/brouillon-ia.mjs";
import type { Commune } from "../lib/catalogue";
function referenceDepot() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, "0")).join("");
}
type Form = Brouillon & { reference: string };
type Entry = { id: string; commune: string; annee: number | null; etat: string };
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
  prefill?: { source?:string; mission?:string; correction?:boolean };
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
  const correction = autonome && prefill.correction === true;
  const cle = ancienneCle + ":" + cleBrouillon(initial, correction) + (initial.code_insee ? ":" + initial.code_insee : "") +
    (prefill.mission ? ":" + prefill.mission : "");
  useEffect(() => {
    let saved: Partial<Form> = {};
    let fromLegacy = false;
    try {
      const byContext = sessionStorage.getItem(cle);
      fromLegacy = byContext === null && !correction;
      const parsed = JSON.parse((fromLegacy ? sessionStorage.getItem(ancienneCle) : byContext) || "{}");
      if (parsed && typeof parsed === "object" && (!fromLegacy || (brouillonCompatible(initial, parsed) &&
          (!initial.code_insee || !parsed.code_insee || initial.code_insee === parsed.code_insee)))) {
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
      annee: saved.annee ?? initial.annee,
      fiche: saved.fiche ?? initial.fiche,
      organisme: saved.organisme ?? initial.organisme,
      source: saved.source ?? prefill.source ?? "",
      observations: saved.observations ?? "",
      reference: saved.reference ?? referenceDepot(),
    });
    setLoaded(true);
  }, [cle, correction, initial.commune, initial.annee, initial.fiche, initial.code_insee, initial.organisme, prefill.source]);
  useEffect(() => {
    if (loaded && !sent)
      try {
        sessionStorage.setItem(cle, JSON.stringify({ ...form, relire }));
      } catch {}
  }, [cle, form, loaded, sent, relire]);

  const [communes, setCommunes] = useState<Commune[]>([]);
  const [ouvert, ouvrir] = useState(false);
  const [actif, pointer] = useState(-1);
  const choix = useRef<HTMLUListElement>(null);
  const source = useRef<HTMLInputElement>(null);
  const precisions = useRef<HTMLDetailsElement>(null);
  const anneeMax = anneeCourante();
  useEffect(() => {
    if (form.fiche || form.code_insee || communes.length || (!ouvert && !form.commune)) return;
    const controller = new AbortController();
    fetch(chemin("/donnees/communes.json"), { signal: controller.signal })
      .then(r => r.ok ? r.json() : [])
      .then(data => { if (Array.isArray(data)) setCommunes(data); })
      .catch(() => {}); // Le serveur peut aussi reconnaître le nom saisi.
    return () => controller.abort();
  }, [ouvert, Boolean(form.commune),form.fiche,form.code_insee,communes.length]);
  const candidats = useMemo(() =>
    !form.fiche && !form.code_insee && form.commune.trim().length >= 2
      ? suggestionsDepot(communes, form.commune) : [],
    [communes, form.commune, form.code_insee, form.fiche]);
  const suggestions = ouvert ? candidats : [];
  useEffect(() => {
    if (actif >= 0) choix.current?.children[actif]?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [actif]);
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
  function naviguerCommunes(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      ouvrir(false);
      pointer(-1);
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && candidats.length) {
      e.preventDefault();
      ouvrir(true);
      pointer(e.key === "ArrowDown" ? (actif + 1) % candidats.length
        : actif <= 0 ? candidats.length - 1 : actif - 1);
    }
    if (e.key === "Enter" && suggestions[actif]) {
      e.preventDefault();
      choisir(suggestions[actif]);
    }
  }
  function completer(d: Brouillon) {
    modifier(d);
    demanderRelecture(true);
    if (precisions.current) precisions.current.open = true;
    source.current?.focus();
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || !loaded) return;
    const fichier = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "fichier";
    if (!fichier && !enLigne) return;
    const lien = urlPublique(form.source);
    if (!lien)
      return setError("Indiquez un lien HTTPS public sans identifiants ni jeton d’accès.");
    if ([form.organisme, form.observations].some(v => sansCoordonnees(v) !== v)) {
      if (precisions.current) precisions.current.open = true;
      return setError("Retirez les coordonnées personnelles avant l’envoi.");
    }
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
    const proposition = {
      ...form, source: lien, annee: anneeDuDepot(form, initial),
      observations: remarqueDepot(form.observations, correction),
      commune: lieux[0]?.[1] ?? form.commune, code_insee: lieux[0]?.[0] ?? form.code_insee,
    };
    if (fichier) {
      setError("");
      telechargerJSON("proposition-panier-" + (proposition.code_insee || "collectivite") +
        (proposition.annee ? "-" + proposition.annee : "") + ".json", {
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
        referrerPolicy: "no-referrer",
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
    if (initial.code_insee) contexte.set("code_insee", initial.code_insee);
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
      <strong>{x.commune}{x.annee && " · " + x.annee}</strong><span>{etats[x.etat] || x.etat}</span>
    </li>)}
  </ul>;
  const telecharger = <button className={"btn " + (autonome && !enLigne ? "green" : "light")} type="submit" value="fichier">
    <Download size={16} aria-hidden="true" />Télécharger la proposition
  </button>;
  return (
    <main className="wrap sub-main proposer" id="contenu">
      <div className="proposer-nav">
        <a href="/" className="crumb">Accueil</a>
        {redacteur && <a className="btn light" href="/relecture"><FileText size={16}/> Espace de rédaction</a>}
      </div>
      <div className="sub-title">
        <span className="eyebrow rule">Contribution citoyenne</span>
        {correction ? <>
          <h1>Signaler <em>une erreur.</em></h1>
          <p>Indiquez le document public qui permet de corriger la fiche. La relecture reçoit le signal de correction. Votre remarque reste privée.</p>
        </> : <>
          <h1>Proposer <em>une source.</em></h1>
          <p>Un lien public et la commune suffisent, même si vous ne connaissez ni l’année ni le montant des colis de Noël.</p>
        </>}
      </div>
      <div className="proposer-colonnes">
        <section className="panel detailpanel">
          {sent ? (
            <div className="success" role="status">
              <span className="icon-tile mint"><Check /></span>
              <h2>{sent.deja_recue ? "Source déjà reçue" : "Source reçue"}</h2>
              <p>{sent.commune}{sent.annee && " · " + sent.annee} · {etats[sent.etat] || sent.etat}</p>
              {autonome ? <p>Merci pour votre aide. Le collectif vérifiera le document en privé. Conservez votre référence.</p>
                : <p>Vous pouvez suivre cette proposition dans <a href="#mes-propositions">Mes propositions</a>.</p>}
              <p className="fineprint">Référence {sent.id}</p>
              <a className="btn green" href="/contribuer">Proposer une autre source</a>
            </div>
          ) : (
            <form className="contrib-form" onSubmit={submit}>
              <fieldset disabled={busy || !loaded}>
                {prefill.mission && <p className="formnotice">Cette proposition complète une <a href={"/missions?id=" + prefill.mission}>recherche du collectif</a>.{" "}
                  {form.fiche && !prefill.source
                    ? "La remise est déjà attestée. Ajoutez le justificatif public de la dépense réellement payée pour les colis, avec la page si possible."
                    : "Remplacez le lien prérempli si vous avez trouvé une autre pièce."}</p>}
                {form.fiche && <p className="formnotice">
                  <a href={(marche ? "/marche/" : "/fiche/") + encodeURIComponent(form.fiche)}>Complément à la fiche de {form.commune} · {form.annee}</a>
                  <a href={correction ? "/contribuer?correction=1" : "/contribuer"}>Autre campagne</a>
                </p>}
                <label>
                  Lien public du document
                  <input ref={source} className="field" type="url" required maxLength={2048}
                    placeholder="https://…" value={form.source} onChange={e => modifier({source: e.target.value})} />
                </label>
                {!form.fiche && (
                  <div className="choix-commune">
                    <label htmlFor="commune-proposee">Commune ou code INSEE</label>
                    <input id="commune-proposee" role="combobox" aria-expanded={suggestions.length > 0}
                      aria-controls="suggestions-proposition" aria-autocomplete="list" autoComplete="off"
                      aria-activedescendant={suggestions[actif] ? "proposer-" + actif : undefined}
                      className="field" required maxLength={180}
                      placeholder="Ex. Limoges ou 87085" value={form.commune}
                      onChange={e => { modifier({ commune: e.target.value, code_insee: "" }); pointer(-1); ouvrir(true); }}
                      onFocus={() => ouvrir(!form.fiche)} onBlur={() => { ouvrir(false); pointer(-1); }}
                      onKeyDown={naviguerCommunes} />
                    <ul ref={choix} id="suggestions-proposition" role="listbox" aria-label="Communes proposées" hidden={!suggestions.length}>
                      {suggestions.map((c,i) => <li key={c[0]} id={"proposer-"+i} role="option"
                        aria-selected={actif === i} onMouseDown={e => e.preventDefault()} onClick={() => choisir(c)}>
                        <strong>{c[1]} ({c[2]})</strong> · {c[0]}
                      </li>)}
                    </ul>
                    {form.code_insee && <small>Code INSEE {form.code_insee}</small>}
                  </div>
                )}
                <details ref={precisions} open={correction || undefined}>
                  <summary>{!form.fiche && form.annee ? "Noël " + form.annee + " · Modifier ou préciser" : "Ajouter une précision"} (facultatif)</summary>
                  <fieldset>
                    {!form.fiche && <label>
                      Année de la campagne
                      <input className="field" type="number" min={2004} max={anneeMax} inputMode="numeric"
                        placeholder="Si vous la connaissez" value={form.annee}
                        onInvalid={() => { if (precisions.current) precisions.current.open = true; }}
                        onChange={e => modifier({annee: e.target.value})} />
                    </label>}
                    <label>
                      Page ou remarque
                      <textarea className="field" rows={correction ? 3 : 2} maxLength={3500 - (correction ? signalCorrection.length : 0)}
                        placeholder={correction ? "Indiquez la page, la donnée contestée et la correction proposée." : "Ex. page 8, rubrique « Colis des aînés »"}
                        value={form.observations} onChange={e => modifier({observations: e.target.value})} />
                    </label>
                    <label>
                      Organisme responsable
                      <input className="field" maxLength={220} placeholder="Mairie, CCAS, intercommunalité…"
                        value={form.organisme} onChange={e => modifier({organisme: e.target.value})} />
                    </label>
                  </fieldset>
                </details>
                <p className="formnotice">{autonome
                  ? enLigne ? "Envoi sans compte. Ne joignez aucune information personnelle." :
                    "L’envoi en ligne est temporairement indisponible. Vous pouvez préparer votre proposition et la télécharger pour la conserver."
                  : "Le collectif vérifie les sources avec l’aide de l’IA. Ne saisissez aucune information personnelle."}</p>
                {autonome && enLigne && <p className="formnotice">Le collectif conserve votre proposition en privé sur Cloudflare. La vérification du document peut faire intervenir GitHub et Dot. Seuls les faits vérifiés et leurs sources sont publiés. <a href="/confidentialite#contributions">Conservation et droits</a></p>}
                {relire && <label className="validation-ia"><input key={form.reference} type="checkbox" required /> J’ai relu le brouillon et vérifié la source.</label>}
                {error && <p className="error" role="alert">{error}</p>}
                {enLigne ? (
                  <button type="submit" className="btn green">
                    <Send size={16} /> {busy ? "Transmission en cours…" : correction ? "Transmettre la correction" : "Transmettre la source"}
                  </button>
                ) : autonome ? null : (
                  <a className="btn green" target="_top" href={"/signin-with-chatgpt?return_to=" + encodeURIComponent(retour)}>
                    <LockKeyhole size={16} /> Se connecter pour transmettre
                  </a>
                )}
                {enLigne ? <details>
                  <summary>Garder une copie sur mon appareil</summary>
                  <p>Le téléchargement enregistre votre proposition au format JSON sans la transmettre.</p>
                  {telecharger}
                </details> : telecharger}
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
            {autonome && <>
              {correction ? <a href={retour}>Proposer une source sans correction</a>
                : <a href={retour + (contexte.size ? "&" : "?") + "correction=1"}>Signaler une erreur</a>}
              <a href="/charte#contester">Charte et traitement des corrections</a>
              {correction && <p>Pour vos données personnelles, utilisez le <a href="/confidentialite#demande">formulaire confidentiel</a>.</p>}
            </>}
            <h2>Quel lien partager ?</h2>
            <p>Un bulletin municipal, un article, une délibération ou un bilan du CCAS qui parle des colis de Noël des aînés.</p>
            <h2>Après l’envoi</h2>
            <p>Le collectif utilise Dot pour relire les sources en privé. Après vérification du document, le montant et sa source peuvent être publiés automatiquement.</p>
            <a href="/missions">Choisir une recherche ou proposer un lot</a>
            <a href="/methode#seniors">Consulter les critères</a>
            <details className="notice-depot"><summary>Confidentialité</summary>
              <p>Le collectif ne demande aucun compte ni aucune coordonnée. Le brouillon reste dans cet onglet. Un téléchargement seul ne transmet rien.</p>
              {enLigne && <p>L’envoi transmet les champs de la proposition au service du collectif sur Cloudflare. La base privée conserve les informations saisies, la date et une référence. Les remarques restent dans cette base. Le lien du document et les références de la commune et de la campagne peuvent être transmis à un dépôt GitHub privé pour la relecture par Dot.</p>}
              <p>Les hébergeurs traitent les requêtes réseau. Les sources et les chiffres retenus peuvent être publiés. Conservez votre référence si vous avez transmis une proposition.</p>
            </details>
            <a href="/#registre">Consulter le registre</a>
            <a href="/relecture">Espace des relecteurs</a>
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
