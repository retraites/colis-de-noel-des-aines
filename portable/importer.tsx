import { useRef, useState, type ChangeEvent } from "react";
import { Check, Download, FileUp, Send } from "lucide-react";
import { telechargerJSON } from "../lib/chemins.mts";
import { sansCoordonnees, urlPublique } from "../lib/source-publique.mts";
import { lieuDuLotValide } from "../lib/liens-contribution.mts";
import { adressePourDoublon, anneeAdmise, panierDeNoelDocumente, publicDocumente } from "../lib/contribution-ia.mts";
import "./importer.css";

type Donnees = {
  commune: string; code_insee: string; annee: number | string; organisme: string;
  source: string; observations: string; fiche?: string; mission?: string;
};
type Ligne = {
  fiche: Donnees; cle: string; etat: "erreur" | "pret" | "envoi" | "recu" | "refus" | "doublon";
  message: string;
};
const autorises = ["commune", "code_insee", "annee", "organisme", "source", "observations", "fiche", "mission"];
const maximum = 512 * 1024;
const exemple = JSON.stringify([{
  commune: "Nom de la commune", code_insee: "12345", annee: 2025, organisme: "CCAS",
  source: "https://exemple.fr/bilan.pdf#page=5",
  observations: "Le bilan indique que les aînés ont reçu un colis de Noël en décembre 2025. Voir page 5.",
}], null, 2);
const secret = /[a-f0-9]{64}|bearer\s+\S+|(?:gh[pousr]_|github_pat_)\w+/i;
const taille = (s: string) => new TextEncoder().encode(s).length;
function lireLigne(raw: unknown, deja: Set<string>, lot: Set<string>): Ligne {
  const valide = raw && typeof raw === "object" && !Array.isArray(raw);
  const x = (valide ? raw : {}) as Record<string, unknown>;
  const champ = (k: string) => typeof x[k] === "string" ? x[k].trim() : "";
  const fiche: Donnees = {
    commune: champ("commune"), code_insee: champ("code_insee").toUpperCase(),
    annee: Number.isInteger(x.annee) ? Number(x.annee) : champ("annee"),
    organisme: champ("organisme"), observations: champ("observations"), source: "",
  };
  if (champ("fiche")) fiche.fiche = champ("fiche");
  if (champ("mission")) fiche.mission = champ("mission");
  const erreur = (message: string): Ligne => ({ fiche, cle: "", message, etat: "erreur" });
  const lien = urlPublique(champ("source"));
  if (lien) {
    try {
      const clair = decodeURIComponent(lien);
      const hachage = /^https:\/\/(?:data\.megalis\.bretagne\.bzh|publication-actes\.fr)\/OpenData\/\d+\/Deliberation\/\d+\/\d+\/[a-f0-9]{64}\.pdf(?:#page=\d+)?$/i.test(clair);
      if (!/[\w.+-]+@[\w-]+\./i.test(clair) && (!secret.test(clair) || hachage)) fiche.source = lien;
    } catch { /* Une adresse illisible n’est ni affichée ni transmise. */ }
  }
  if (fiche.mission && !/^m[0-9a-f]{16}$/i.test(fiche.mission)) {
    delete fiche.mission;
    return { ...erreur("Référence de mission invalide."), fiche: { commune: "", code_insee: "", annee: "", organisme: "", observations: "", source: "" } };
  }
  for (const valeur of [fiche.commune, fiche.code_insee, String(fiche.annee), fiche.organisme, fiche.observations, fiche.fiche || ""]) {
    if (secret.test(valeur) || sansCoordonnees(valeur) !== valeur || valeur.length > 3500) {
      return { ...erreur("Ligne masquée. Retirez les coordonnées, les identifiants privés ou les champs trop longs."),
        fiche: { commune: "", code_insee: "", annee: "", organisme: "", observations: "", source: "" } };
    }
  }
  if (!valide || Object.entries(x).some(([k, v]) => !autorises.includes(k) ||
    (typeof v !== "string" && !(k === "annee" && Number.isInteger(v))))) return erreur("Champ inconnu ou format non accepté. Vérifiez le modèle.");
  if (!fiche.commune || fiche.commune.length > 180 || !lieuDuLotValide(fiche))
    return erreur("Vérifiez le code INSEE de la commune ou, pour un département, la fiche et son année sans code communal.");
  if (!/^\d{4}$/.test(String(fiche.annee)) || !anneeAdmise(Number(fiche.annee))) return erreur("Année attendue entre 2004 et l’année en cours.");
  if (!fiche.source) return erreur("Lien HTTPS public absent ou invalide. Les liens privés sont exclus.");
  if (fiche.organisme.length > 220 || fiche.observations.length < 10 || (fiche.fiche?.length || 0) > 300)
    return erreur("Vérifiez l’organisme, la référence et les observations de 10 à 3 500 caractères.");
  if (!fiche.fiche && (!publicDocumente(fiche.observations) || !panierDeNoelDocumente(fiche.observations)))
    return erreur("Précisez le lien avec les colis de Noël et les aînés dans les observations.");
  if (taille(JSON.stringify(fiche)) + 55 > 12000) return erreur("Cette proposition dépasse la taille maximale. Raccourcissez-la.");
  const norm = (v: string) => v.normalize("NFC").toLowerCase().replace(/\s+/g," ");
  const cle = JSON.stringify([fiche.code_insee, Number(fiche.annee), fiche.fiche || "", adressePourDoublon(fiche.source),
    norm(fiche.organisme), norm(fiche.observations)]);
  if (deja.has(cle) || lot.has(cle)) return { fiche, cle, etat: "doublon", message: deja.has(cle) ?
    "Déjà reçue au cours de cette session." : "Doublon dans ce lot." };
  lot.add(cle);
  return { fiche, cle, etat: "pret", message: "À relire avant envoi" };
}

export function Importer({ depot }: { depot: string }) {
  const [texte, saisir] = useState("");
  const [lignes, montrer] = useState<Ligne[]>([]);
  const [erreur, signaler] = useState("");
  const [confirme, confirmer] = useState(false);
  const [occupe, bloquer] = useState(false);
  const [lecture, lire] = useState(false);
  const succes = useRef(new Set<string>());
  const enCours = useRef(false);
  const pause = useRef(false);
  const [pauseDemandee, demanderPause] = useState(false);
  const disponibles = lignes.filter(l => l.etat === "pret" || l.etat === "refus");
  const rejets = lignes.filter(l => l.etat === "erreur" || l.etat === "refus");
  const recus = lignes.filter(l => l.etat === "recu").length;
  function modifier(v: string) {
    saisir(v); signaler(""); montrer([]); confirmer(false);
  }
  function analyser(v: string) {
    montrer([]); confirmer(false); signaler("");
    if (taille(v) > maximum) return signaler("Le lot dépasse 512 Kio. Scindez-le avant la lecture.");
    try {
      const data: unknown = JSON.parse(v.replace(/^\uFEFF/, ""));
      if (!Array.isArray(data) || data.length === 0 || data.length > 30)
        return signaler("Le fichier doit contenir un tableau de 1 à 30 propositions.");
      const lot = new Set<string>();
      montrer(data.map(d => lireLigne(d, succes.current, lot)));
    } catch { signaler("JSON illisible. Copiez le tableau seul, sans balises ni commentaire."); }
  }
  async function ouvrir(e: ChangeEvent<HTMLInputElement>) {
    const fichier = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!fichier || enCours.current) return;
    modifier("");
    if (fichier.size > maximum || !/\.json$/i.test(fichier.name)) return signaler("Choisissez un fichier .json de 512 Kio maximum.");
    lire(true);
    try {
      const contenu = new TextDecoder("utf-8", { fatal: true }).decode(await fichier.arrayBuffer());
      analyser(contenu);
    } catch { signaler("Lecture impossible. Utilisez un fichier JSON en UTF-8."); }
    finally { lire(false); }
  }
  async function envoyer() {
    if (!confirme || enCours.current || !depot || !disponibles.length) return;
    if (!crypto.randomUUID) return signaler("Ouvrez le site en HTTPS pour pouvoir envoyer les propositions.");
    enCours.current = true; pause.current = false; demanderPause(false); bloquer(true); signaler("");
    function resultat(cle: string, etat: Ligne["etat"], message: string) {
      montrer(avant => avant.map(l => l.cle === cle && l.etat !== "doublon" ? { ...l, etat, message } : l));
    }
    try {
      for (const l of disponibles) {
        if (pause.current) break;
        if (succes.current.has(l.cle)) continue;
        resultat(l.cle, "envoi", "Envoi en cours…");
        try {
          const rep = await fetch(depot, {
            method: "POST", mode: "cors", cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
            headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(25000),
            body: JSON.stringify({ ...l.fiche, reference: crypto.randomUUID() }),
          });
          const retour = await rep.json().catch(() => null);
          if (rep.ok && typeof retour?.id === "string" && retour.id) {
            succes.current.add(l.cle);
            resultat(l.cle, "recu", retour.deja_recue ? "Déjà reçue par le collectif." : "Reçue pour vérification.");
          } else {
            const motif = rep.status === 400 && typeof retour?.message === "string" && !secret.test(retour.message)
              ? sansCoordonnees(retour.message.slice(0, 240)) : rep.status === 429 ? "Limite atteinte. Réessayez dans une minute." : "Réception non confirmée.";
            resultat(l.cle, "refus", motif);
            if (rep.status !== 400 && rep.status !== 413) break;
          }
        } catch { resultat(l.cle, "refus", "Réception non confirmée. Vérifiez la connexion."); break; }
      }
    } finally { enCours.current = false; bloquer(false); confirmer(false); }
  }
  return <details className="lot-import">
    <summary><FileUp size={19}/> Proposer plusieurs sources à la fois</summary>
    <div className="lot-contenu">
      <p>Votre assistant peut préparer un lot de 1 à 30 propositions. Le contrôle initial reste sur cet appareil.
        N’incluez ni clé d’accès, ni coordonnées, ni information concernant les bénéficiaires individuels.</p>
      <details>
        <summary>Voir le modèle JSON</summary>
        <pre>{exemple}</pre>
        <p>Les champs facultatifs <code>fiche</code> et <code>mission</code> acceptent l’identifiant fourni par le collectif.
          Gardez les codes INSEE entre guillemets, y compris les zéros initiaux.
          Pour un département, indiquez le nom du département dans <code>commune</code>, renseignez
          la <code>fiche</code> et laissez <code>code_insee</code> vide.</p>
      </details>
      <label>Ouvrir un fichier JSON (UTF-8, 512 Kio maximum)
        <input type="file" className="field" accept=".json,application/json" onChange={ouvrir} disabled={lecture || occupe}/>
      </label>
      <label>Ou coller le tableau JSON
        <textarea className="field" rows={4} maxLength={maximum} autoComplete="off" spellCheck={false}
          disabled={lecture || occupe} value={texte} onChange={e => modifier(e.target.value)}/>
      </label>
      <div className="lot-commandes">
        <button type="button" className="btn light" disabled={!texte.trim() || occupe || lecture} onClick={() => analyser(texte)}>Vérifier le lot</button>
        {(texte || lignes.length > 0) && <button className="btn light" type="button" disabled={lecture || occupe} onClick={() => modifier("")}>Effacer le lot</button>}
      </div>
      {erreur && <p className="lot-erreur" role="alert">{erreur}</p>}
      <p role="status">{lecture ? "Ouverture du fichier…" : lignes.length > 0 ?
        lignes.length + " au total · " + recus + " reçues · " + disponibles.length + " à envoyer · " + rejets.length + " à corriger ou à réessayer" : ""}</p>
      {lignes.length > 0 && <>
        <ol className="lot-lignes">{lignes.map(({ fiche: d, etat, message }, i) => <li key={i}>
          <div className="lot-entete">
            <strong>{d.commune || "Proposition"} {d.code_insee} · {d.annee}</strong>
            <span data-etat={etat}>{etat === "recu" && <Check size={16}/>}{message}</span>
          </div>
          {d.organisme && <p>{d.organisme}</p>}
          {d.source && <a href={d.source} target="_blank" rel="noopener noreferrer">{d.source}</a>}
          <p>{d.observations}</p>
          {d.fiche && <small>Fiche associée · {d.fiche}</small>}
          {d.mission && <small>Mission · {d.mission}</small>}
        </li>)}</ol>
        {rejets.length > 0 && !occupe && <div>
          <button type="button" className="btn light" onClick={() => telechargerJSON("propositions-a-corriger.json", rejets.map(l => l.fiche))}>
            <Download size={16}/> Télécharger les rejets ({rejets.length})
          </button>
          <small>Seuls les champs autorisés sont conservés. Les valeurs masquées restent à compléter.</small>
        </div>}
        {!depot ? <p>Le service d’envoi n’est pas encore disponible. Conservez votre fichier pour le transmettre plus tard.</p> :
          occupe ? <button className="btn light" type="button" disabled={pauseDemandee} onClick={() => { pause.current = true; demanderPause(true); }}>
            {pauseDemandee ? "Pause demandée…" : "Arrêter après cet envoi"}
          </button> : disponibles.length > 0 && <>
            <p>Les propositions sont conservées en privé sur Cloudflare. Le collectif peut faire vérifier vos sources via GitHub et Dot. <a href="/confidentialite#contributions">Conservation et droits</a></p>
            <label className="lot-confirmation">
              <input type="checkbox" checked={confirme} onChange={e => confirmer(e.target.checked)}/>
              J’ai relu chaque proposition à envoyer, vérifié les documents publics et retiré les informations privées.
            </label>
            <div className="lot-commandes">
              <button type="button" className="btn green" disabled={!confirme} onClick={envoyer}>
                <Send size={16}/> Envoyer {disponibles.length} proposition{disponibles.length > 1 ? "s" : ""}
              </button>
              <small>Le collectif vérifiera chaque pièce avant publication.</small>
            </div>
          </>}
      </>}
    </div>
  </details>;
}
