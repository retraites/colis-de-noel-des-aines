"use client";
import { useId, useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import { amountNames, fieldLabel, euros, num } from "../lib/catalogue-format";
import type { RecordBase } from "../lib/catalogue";
import { chemin, autonome } from "../lib/chemins.mjs";
function lines(
  ctx: CanvasRenderingContext2D,
  value: string,
  max: number,
): string[] {
  const out: string[] = [];
  let current = "";
  for (const word of value.split(/\s+/)) {
    const trial = current ? current + " " + word : word;
    if (current && ctx.measureText(trial).width > max) {
      out.push(current);
      current = word;
    } else current = trial;
  }
  if (current) out.push(current);
  return out;
}
export function Partage({
  record,
  statut,
  market = false,
}: {
  record: RecordBase;
  statut: string;
  market?: boolean;
}) {
  const titreDialogue = useId();
  const ref = useRef<HTMLDialogElement>(null),
    [copied, mark] = useState(false),
    [address, setAddress] = useState(""),
    [message, setMessage] = useState(""),
    [nativeAvailable, setNativeAvailable] = useState(false);
  const title = record.city + " · " + record.year + " | Panier public";
  const summary =
    record.title +
    " · " +
    statut +
    (record.q != null ? " · " + num(record.q) + " unités" : "");
  useEffect(() => {
    setAddress(location.origin + location.pathname + (autonome ? location.search : ""));
    setNativeAvailable(typeof navigator.share === "function");
  }, []);
  const open = () => {
    setMessage("");
    mark(false);
    ref.current?.showModal();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      mark(true);
    } catch {
      setMessage("Sélectionnez le lien ci-dessous pour le copier.");
    }
  };
  const native = async () => {
    try {
      await navigator.share({ title, text: summary, url: address });
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setMessage("Vous pouvez utiliser le lien de la fiche.");
    }
  };
  const download = async () => {
    try {
      await document.fonts.ready;
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 630;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error();
      ctx.fillStyle = "#f8f5eb";
      ctx.fillRect(0, 0, 1200, 630);
      ctx.fillStyle = "#1c4639";
      ctx.fillRect(0, 0, 1200, 11);
      const img = new Image();
      img.src = chemin("/visuels/panier.webp");
      await img.decode();
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(img, 790, 105, 365, 244);
      ctx.restore();
      ctx.fillStyle = "#24513e";
      ctx.font = 'bold 26px "DM Sans", sans-serif';
      ctx.fillText("PANIER PUBLIC", 65, 72);
      ctx.font = '58px "DM Serif Text", Georgia';
      const nameLines = lines(
        ctx,
        record.city + " · " + record.year,
        720,
      ).slice(0, 2);
      nameLines.forEach((v, i) => ctx.fillText(v, 65, 161 + i * 64, 735));
      const y = nameLines.length > 1 ? 280 : 222;
      ctx.font = '30px "DM Sans", sans-serif';
      lines(ctx, record.title, 675)
        .slice(0, 2)
        .forEach((v, i) => ctx.fillText(v, 65, y + i * 38, 680));
      ctx.fillStyle = "#ad4e29";
      ctx.font = 'bold 36px "DM Sans", sans-serif';
      ctx.fillText(
        record.q != null
          ? num(record.q) +
              ((record as { approx?: boolean }).approx ? "*" : "") +
              " paniers"
          : record.amount != null
            ? euros(record.amount)
            : "Campagne documentée",
        65,
        390,
      );
      ctx.fillStyle = "#294a3d";
      ctx.font = '25px "DM Sans", sans-serif';
      const precision =
        record.q != null
          ? statut +
            ((record as { approx?: boolean }).approx
              ? " · volume arrondi ou borne"
              : "")
          : record.amount != null
            ? fieldLabel(record.amountKind, amountNames) +
              " · " +
              (record.tax || "fiscalité non précisée")
            : statut;
      ctx.fillText(precision, 65, 438, 1065);
      ctx.font = '20px "DM Sans", sans-serif';
      ctx.fillText(
        "Source : " + (record.sources[0]?.publisher || record.org),
        65,
        500,
        1080,
      );
      ctx.font = '18px "DM Sans", sans-serif';
      ctx.fillText(
        "Pièce justificative et périmètre : " + address,
        65,
        565,
        1070,
      );
      canvas.toBlob((b) => {
        if (!b) return;
        const u = URL.createObjectURL(b),
          a = document.createElement("a");
        a.href = u;
        a.download = "panier-public-" + record.id + ".png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(u), 2000);
      }, "image/png");
    } catch {
      setMessage(
        "L’image est indisponible. Le lien de la fiche reste partageable.",
      );
    }
  };
  return (
    <>
      <button type="button" className="btn light" onClick={open}>
        <Share2 size={16} /> Partager
      </button>
      <dialog
        className="share-dialog"
        aria-labelledby={titreDialogue}
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current.close();
        }}
      >
        <button
          className="close-dialog"
          aria-label="Fermer"
          onClick={() => ref.current?.close()}
        >
          <X size={20} />
        </button>
        <span className="eyebrow">
          <Share2 size={15} /> PARTAGE
        </span>
        <h2 id={titreDialogue}>Partager la fiche</h2>
        <p>
          {record.city} · {record.year} ·{" "}
          {market ? "Marché public" : "Campagne"}
        </p>
        <label>
          Lien permanent
          <input
            className="link-input"
            readOnly
            value={address}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <div className="action-row">
          <button className="btn green" onClick={copy}>
            {copied ? <Check size={16} /> : <Copy size={16} />}{" "}
            {copied ? "Lien copié" : "Copier le lien"}
          </button>
          {!market && (
            <button className="btn light" onClick={download}>
              <Download size={16} /> Carte PNG
            </button>
          )}
        </div>
        <p className="fineprint">
          L’ouverture du lien dépend des droits d’accès au site. La carte PNG
          peut être partagée directement.
        </p>
        <div className="sharelinks">
          <a
            target="_blank"
            rel="noopener noreferrer"
            href={
              "https://wa.me/?text=" + encodeURIComponent(title + " " + address)
            }
          >
            WhatsApp
          </a>
          <a
            target="_blank"
            rel="noopener noreferrer"
            href={
              "https://www.linkedin.com/sharing/share-offsite/?url=" +
              encodeURIComponent(address)
            }
          >
            LinkedIn
          </a>
          {nativeAvailable && (
            <button type="button" onClick={native}>
              Autres options
            </button>
          )}
        </div>
        <p role="status">{message}</p>
      </dialog>
    </>
  );
}
