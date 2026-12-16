"use client";
import { chemin } from "../lib/chemins.mjs";
import { useEffect, useState } from "react";
export function SiteMairie({ code, dept }: { code: string; dept: string }) {
  const [service, setService] = useState<string[] | null>(null);
  useEffect(() => {
    let actif = true;
    setService(null);
    fetch(chemin("/donnees/sites-mairies/" + encodeURIComponent(dept) + ".json"))
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => {
        if (actif) setService((d as Record<string, string[]>)[code] || null);
      })
      .catch(() => {});
    return () => {
      actif = false;
    };
  }, [code, dept]);
  if (!service) return null;
  return (
    <p className="audit-site">
      {service[0] && (
        <>
          <a href={service[0]} rel="noopener noreferrer" target="_blank">
            Site de la mairie
          </a>{" "}
          ·{" "}
        </>
      )}
      <a href={service[1]} target="_blank" rel="noopener noreferrer">
        Coordonnées sur Service-Public.fr
      </a>
    </p>
  );
}
