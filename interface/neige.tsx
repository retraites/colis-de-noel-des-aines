"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Snowflake } from "lucide-react";
import "./neige.css";

const cle = "colis-noel:neige";

// La suite R2 répartit les flocons même si on en affiche moins sur mobile.
// Les délais négatifs démarrent la chute à des hauteurs différentes.
const flocons = Array.from({ length: 36 }, (_, i) => {
  const cristal = i % 5 === 0;
  const taille = cristal ? 11 + i % 7 : 2 + i % 4;
  const duree = 18 + (i * 7) % 13;
  const style = {
    left: `${(i * 75.4878 + 7) % 100}%`,
    width: taille,
    height: taille,
    opacity: cristal ? .68 : .43 + (i % 6) * .075,
    animationDuration: `${duree}s, ${4 + i % 5}s`,
    animationDelay: `-${duree * ((i * .56984 + .21) % 1)}s`,
    "--brise": `${(i % 2 ? 1 : -1) * (12 + (i * 11) % 24)}px`,
  } as CSSProperties;
  return (
    <span key={i} style={style}>
      {cristal && <Snowflake size={taille} strokeWidth={1.7} />}
    </span>
  );
});

export function Neige() {
  const [active, activer] = useState<boolean | null>(null);
  const [large, definirLarge] = useState(false);
  useEffect(()=>{
    const largeur = matchMedia("(min-width: 701px)");
    const appliquer = () => definirLarge(largeur.matches);
    appliquer();
    largeur.addEventListener("change", appliquer);
    return () => largeur.removeEventListener("change", appliquer);
  },[]);

  useEffect(() => {
    try { activer(localStorage.getItem(cle) !== "off"); }
    catch { activer(true); }
  }, []);

  function basculer() {
    activer(!active);
    try { localStorage.setItem(cle, active ? "off" : "on"); }
    catch { /* Le bouton reste utilisable sans stockage local. */ }
  }

  return (
    <>
      <button
        type="button"
        className="bouton-neige"
        aria-label="Animation de neige"
        aria-pressed={active !== false}
        title={active === false ? "Activer la neige" : "Désactiver la neige"}
        disabled={active === null}
        onClick={basculer}
      >
        <Snowflake size={20} aria-hidden="true" />
      </button>
      {active && createPortal(
        <div className="chute-neige" aria-hidden="true">{large&&flocons}</div>,
        document.body,
      )}
    </>
  );
}
