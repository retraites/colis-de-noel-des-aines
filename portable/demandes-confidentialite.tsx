import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, RefreshCw, ShieldCheck } from "lucide-react";
import type { Requete } from "./relecture";

const motifs = {
  acces: "Accès", rectification: "Rectification", effacement: "Effacement",
  opposition: "Opposition", limitation: "Limitation", autre: "Autre demande",
};

type Demande = {
  id: string;
  motif: keyof typeof motifs;
  cree: number;
  message: string;
  reponse: string | null;
  expiration: number;
};

const date = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris",
});
const normaliser = (texte: string) => texte.replace(/\r\n?/g, "\n").trim().normalize("NFC");

// Même périmètre que le service. Conserver les références de reçu, jamais
// les clés de consultation. Aucun texte provenant du serveur ne devient un lien.
function sensible(texte: string) {
  const clair = texte.normalize("NFKC");
  // Dix chiffres d'une référence ne forment pas un numéro de téléphone.
  const sansReference = clair.replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/gi, "référence");
  return /[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f@]|[a-f0-9]{64}/iu.test(clair)
    || /(?:https?:|ftp:|mailto:|javascript:|data:text\/|www\.|\]\s*\(|<\s*\/?[a-z][^>]*>)/i.test(clair)
    || /(?:^|[^\p{L}\d.-])(?:[\p{L}\d-]{1,63}\.)+[\p{L}]{2,63}(?![\p{L}\d-])/iu.test(clair)
    || /(?:^|[^\d])(?:(?:\+|00)33[\s.-]?(?:\(0\))?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\d)/u.test(sansReference);
}

function lireDemande(d: Demande): Demande {
  const dateValide = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 8.64e15;
  if (!d || typeof d.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(d.id)
      || !Object.hasOwn(motifs, d.motif) || !dateValide(d.cree)
      || (d.reponse === null ? d.expiration !== 0 : !dateValide(d.expiration)))
    throw Error();
  function afficher(v: string) {
    if (typeof v !== "string" || !v || [...v].length > 1200) throw Error();
    return sensible(v) ? "Texte masqué par précaution. Vérifiez le dossier en privé." : v;
  }
  return {
    id: d.id, motif: d.motif, cree: d.cree, expiration: d.expiration,
    message: afficher(d.message), reponse: d.reponse === null ? null : afficher(d.reponse),
  };
}

type Bilan = { enAttente: number; ancienneteJours: number | null };

// Afficher les seuls agrégats avant toute ouverture de la correspondance.
export function RappelConfidentialite({ requete, revision }: { requete: Requete; revision: number }) {
  const [bilan, afficher] = useState<Bilan | null>(null);
  const [indisponible, signaler] = useState(false);
  const [actif, activer] = useState(false);
  const [refus, expliquer] = useState(false);
  const dernier = useRef(0);
  const notification = useRef<Notification | null>(null);
  const compatible = typeof Notification !== "undefined" && typeof Notification.requestPermission === "function";

  useEffect(() => {
    let present = true, occupe = false;
    async function lire() {
      if (occupe) return;
      occupe = true;
      try {
        const b = await requete<Bilan>("/api/droits/resume");
        if (!present) return;
        if (!Number.isSafeInteger(b.enAttente) || b.enAttente < 0 ||
            (b.enAttente === 0 ? b.ancienneteJours !== null :
              b.ancienneteJours === null || !Number.isSafeInteger(b.ancienneteJours) || b.ancienneteJours < 0))
          throw Error();
        afficher(b); signaler(false);
      } catch {
        if (present) { afficher(null); signaler(true); }
      } finally { occupe = false; }
    }
    void lire();
    const timer = window.setInterval(() => { if (!document.hidden || actif) void lire(); }, 15 * 60_000);
    function auRetour() { if (!document.hidden) void lire(); }
    document.addEventListener("visibilitychange", auRetour);
    return () => {
      present = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", auRetour);
    };
  }, [requete, revision, actif]);

  useEffect(() => () => { notification.current?.close(); }, []);
  useEffect(() => {
    if (!actif || !bilan?.enAttente) notification.current?.close();
    if (!actif || !bilan) return;
    if (bilan.enAttente > dernier.current) {
      try {
        notification.current?.close();
        notification.current = new Notification("Rappel du collectif", {
          body: "Consultez votre espace d’administration.", tag: "rappel-collectif", silent: true,
        });
      } catch { activer(false); expliquer(true); }
    }
    dernier.current = bilan.enAttente;
  }, [actif, bilan]);

  async function basculer() {
    if (actif) { activer(false); dernier.current = 0; return; }
    try {
      const autorisation = await Notification.requestPermission();
      activer(autorisation === "granted"); expliquer(autorisation !== "granted");
    } catch { expliquer(true); }
  }
  const age = bilan?.ancienneteJours;
  return <section className="panel rel-bloc" aria-label="Suivi de confidentialité">
    <div className="rel-ligne">
      <span role="status" aria-atomic="true">
        {!bilan ? (indisponible ? "Suivi de confidentialité indisponible." : "Vérification des demandes…") :
          bilan.enAttente === 0 ? "Aucune demande de confidentialité en attente." :
          <><strong>{bilan.enAttente} demande{bilan.enAttente > 1 ? "s" : ""} de confidentialité en attente</strong>
            {" · "}{age === 0 ? "depuis moins de 24 h" : "la plus ancienne depuis " + age + (age === 1 ? " jour" : " jours")}</>}
      </span>
      {compatible && <button type="button" className="btn light" aria-pressed={actif} onClick={basculer}>
        {actif ? "Désactiver les rappels locaux" : "Activer les rappels locaux"}
      </button>}
    </div>
    {compatible && <small>{refus ? "Notifications indisponibles. Le compteur reste visible ici." :
      "Rappel facultatif sur cet appareil, sans détail, uniquement pendant cette session. Vérification toutes les 15 minutes."}</small>}
  </section>;
}

export default function DemandesConfidentialite({ requete, actualiser }: { requete: Requete; actualiser: () => void }) {
  const [liste, definirListe] = useState<Demande[]>([]);
  const [id, choisir] = useState("");
  const [brouillon, saisir] = useState("");
  const [occupe, bloquer] = useState(false);
  const [erreur, alerter] = useState("");
  const [etat, annoncer] = useState("");
  const panneau = useRef<HTMLDivElement>(null);
  const actif = useRef(false);
  const action = useRef(false);
  const demande = liste.find(d => d.id === id);
  const reponse = normaliser(brouillon);
  const longueur = [...reponse].length;
  const interdit = sensible(reponse);
  const valide = !interdit && longueur >= 10 && longueur <= 1200;

  async function charger(cible: string, envoi?: string) {
    if (action.current) return;
    action.current = true;
    bloquer(true); alerter(""); annoncer("");
    let transmis = false;
    try {
      if (envoi) {
        const recu = await requete<{ ok: boolean }>("/api/droits", { id: cible, reponse: envoi });
        if (!actif.current) return;
        if (recu.ok !== true) throw Error();
        transmis = true;
        actualiser();
        saisir("");
        definirListe([]);
        annoncer("Réponse transmise. La personne peut la consulter pendant 90 jours avec son code privé.");
      }
      const { demandes } = await requete<{ demandes: Demande[] }>("/api/droits");
      if (!actif.current) return;
      if (!Array.isArray(demandes) || demandes.length > 50) throw Error();
      const lignes = demandes.map(lireDemande);
      if (!envoi && cible) actualiser();
      if (new Set(lignes.map(d => d.id)).size !== lignes.length) throw Error();
      const choix = lignes.find(d => d.id === cible) ?? lignes[0];
      if (!choix || choix.id !== cible || choix.reponse !== null) saisir("");
      definirListe(lignes);
      choisir(choix?.id || "");
    } catch (e) {
      if (!actif.current) return;
      const statut = e instanceof Error && "statut" in e ? e.statut : null;
      if (statut === 409 || statut === 404) {
        definirListe([]); choisir(""); saisir("");
        alerter(statut === 409 ? "Une réponse définitive a déjà été donnée. Actualisez la liste."
          : "Cette demande est indisponible ou expirée. Actualisez la liste.");
      } else if (statut === 400) {
        alerter("Vérifiez la longueur du texte et retirez les liens, clés et coordonnées.");
      } else if (statut === 429) {
        alerter("Patientez une minute avant de réessayer.");
      } else {
        alerter(envoi && !transmis ? "Envoi non confirmé. Actualisez la liste avant de réessayer."
          : "Impossible de charger les demandes. Réessayez dans un instant.");
      }
    } finally {
      action.current = false;
      if (actif.current) bloquer(false);
    }
  }

  useEffect(() => {
    actif.current = true;
    void charger("");
    return () => { actif.current = false; };
  }, [requete]);

  function envoyer(e: FormEvent) {
    e.preventDefault();
    if (!demande || demande.reponse !== null || !valide || action.current) return;
    if (window.confirm("Envoyer cette réponse définitive ? Elle ne pourra plus être modifiée et restera consultable pendant 90 jours."))
      void charger(demande.id, reponse);
  }

  return <section aria-label="Demandes de confidentialité">
    <div className="panel rel-bloc">
      <div className="rel-ligne">
        <span className="rel-etat"><ShieldCheck size={18} aria-hidden="true"/> Administration uniquement</span>
        <button type="button" className="btn light" disabled={occupe} onClick={() => charger(id)}>
          <RefreshCw size={16}/> Actualiser les demandes
        </button>
      </div>
      <p>Répondez en principe dans un délai d’un mois. Avant tout accès ou effacement,
        vérifiez que la personne est concernée ou habilitée à agir pour elle.
        Un reçu de contribution partagé ne donne aucun droit d’accès.</p>
      <p>Traitez les demandes ici, sans export ni recours à une IA. La personne consulte la réponse
        avec un code privé distinct, inconnu de l’administration. Ne lui demandez jamais ce code.</p>
    </div>
    <p role="status" className="rel-retour">{occupe ? "Traitement en cours…" : etat}</p>
    {erreur && <p role="alert" className="rel-erreur">{erreur}</p>}
    {!occupe && !erreur && !liste.length && <p className="panel rel-vide">Aucune demande à afficher.</p>}
    {!!liste.length && <div className="rel-grille" aria-busy={occupe}>
      <section className="panel rel-file" aria-label="Liste des demandes">
        <h2>Demandes ({liste.length})</h2>
        <ul>{liste.map((d, i) => <li key={d.id}>
          <button type="button" disabled={occupe} aria-current={d.id === id ? "true" : undefined}
            onClick={() => {
              if (d.id !== id) {
                if (brouillon && !window.confirm("Changer de demande et abandonner le brouillon en cours ?")) return;
                choisir(d.id); saisir(""); alerter(""); annoncer("");
              }
              panneau.current?.focus();
            }}>
            <span><strong>{i + 1}. {motifs[d.motif]}</strong>
              <small>{date.format(d.cree)}</small><small>{d.reponse === null ? "À traiter" : "Réponse transmise"}</small>
            </span>
            <ChevronRight size={17} aria-hidden="true"/>
          </button>
        </li>)}</ul>
        <small className="rel-pages">Les plus anciennes sans réponse en premier. Jusqu’à 50 demandes affichées.</small>
      </section>
      <div className="rel-detail" tabIndex={-1} ref={panneau}>
        {demande && <article className="panel rel-piece" key={demande.id}>
          <div className="rel-bloc">
            <h2>{motifs[demande.motif]}</h2>
            <small>Reçue le {date.format(demande.cree)} · heure de Paris</small>
            <p className="rel-texte">{demande.message}</p>
          </div>
          {demande.reponse !== null ? <div className="rel-bloc">
            <h3>Réponse définitive</h3>
            <p className="rel-texte">{demande.reponse}</p>
            <small>Consultable jusqu’au {date.format(demande.expiration)} · heure de Paris</small>
          </div> : <form className="rel-bloc rel-form" autoComplete="off" onSubmit={envoyer}>
            <label>Réponse du collectif
              <textarea rows={5} value={brouillon} className="field" disabled={occupe} required
                autoComplete="off" spellCheck={false} aria-describedby="confidentialite-consigne"
                onChange={e => saisir(e.currentTarget.value)}/>
            </label>
            <small id="confidentialite-consigne">{longueur} / 1 200 caractères · 10 minimum.
              Répondez au nom du collectif, sans signature personnelle, coordonnées, lien ni clé.</small>
            {interdit && <p role="alert">Retirez les liens, coordonnées et clés avant de confirmer.</p>}
            <p>Cette réponse sera définitive et disponible pendant 90 jours. L’envoi n’effectue aucune modification des données.</p>
            <button type="submit" className="btn green" disabled={occupe || !valide}>Envoyer la réponse définitive</button>
          </form>}
        </article>}
      </div>
    </div>}
  </section>;
}
