"use client";

import { useEffect, useRef, useState } from "react";

// Petit bouton « i » entouré, commun aux commandes et aux réservations : au
// toucher, une bulle donne le jour et l'heure où l'élément est entré dans
// l'application, et qui l'a saisi (l'équipe ou un client en autonomie).

const DAY_FMT = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
const TIME_FMT = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

// Une réservation saisie par le client en ligne a source = "client" ; toute
// autre source (passage, saisie équipe…) vient de l'équipe.
export function reservationEnteredBy(source) {
  if (!source) return null;
  return source === "client" ? "client" : "team";
}

const BY_LABEL = {
  team: { icon: "👩‍🍳", text: "L'équipe" },
  client: { icon: "📲", text: "Le client, en autonomie" },
};

export default function EntryInfoButton({ createdAt, enteredBy = null, kind = "commande", className = "" }) {
  const [pos, setPos] = useState(null); // null = fermé
  const btnRef = useRef(null);
  const bubbleRef = useRef(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const onDown = (e) => {
      if (bubbleRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      close();
    };
    const onKey = (e) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  function toggle(e) {
    e.stopPropagation();
    if (pos) return setPos(null);
    const r = btnRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  }

  const date = createdAt != null ? new Date(createdAt) : null;
  const valid = date && !Number.isNaN(date.getTime());
  const by = BY_LABEL[enteredBy] || null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-label={`Infos sur la ${kind}`}
        aria-expanded={!!pos}
        title="Quand et par qui ?"
        className={`tap-scale w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold italic shrink-0 border-2 ${className}`}
        style={{ borderColor: "#a88f78", color: "#a88f78", background: pos ? "#2c1c14" : "transparent", fontFamily: "serif" }}
      >
        i
      </button>
      {pos && (
        <div
          ref={bubbleRef}
          role="dialog"
          className="rounded-xl border-2 p-3 text-sm shadow-lg"
          style={{ position: "fixed", top: pos.top, right: pos.right, zIndex: 1000, maxWidth: "min(18rem, calc(100vw - 16px))", background: "#211712", borderColor: "#3a2b1f", color: "#fff5ea" }}
        >
          <div className="text-[10px] font-bold uppercase tracking-wide mb-1" style={{ color: "#a88f78" }}>
            {kind === "réservation" ? "Réservation entrée" : "Commande entrée"}
          </div>
          {valid ? (
            <div className="font-bold">
              <span className="capitalize">{DAY_FMT.format(date)}</span> à {TIME_FMT.format(date).replace(":", "h")}
            </div>
          ) : (
            <div className="text-[#a88f78]">Date inconnue</div>
          )}
          <div className="mt-1.5">
            {by ? (
              <>
                <span className="text-[#a88f78]">Saisie par : </span>
                <span className="font-bold">
                  {by.icon} {by.text}
                </span>
              </>
            ) : (
              <span className="text-[#a88f78]">Auteur de la saisie non enregistré</span>
            )}
          </div>
        </div>
      )}
    </>
  );
}
