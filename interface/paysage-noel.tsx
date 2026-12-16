import { chemin } from "../lib/chemins.mjs";

export function PaysageNoel({ compact = false }: { compact?: boolean }) {
  return (
    <div className="hero-art" aria-hidden="true">
      <img
        alt=""
        src="/visuels/noel.webp"
        srcSet={`${chemin("/visuels/noel-small.webp")} 840w, ${chemin("/visuels/noel.webp")} 1536w`}
        sizes={compact ? "max(420px, 42vw)" : "(max-width: 640px) 100vw, max(620px, 58vw)"}
        width={1536}
        height={1024}
        fetchPriority="high"
      />
    </div>
  );
}
