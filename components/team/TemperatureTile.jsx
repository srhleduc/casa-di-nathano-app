"use client";

import { useTemperaturePoints, useTemperatureReadings } from "@/lib/data";
import { readingsForPointToday, isOverLimit } from "@/lib/temperatures";

// Vignette d'accueil « Température transport » : relevés du jour et alerte
// si l'un d'eux dépasse son seuil.
export default function TemperatureTile({ onOpen }) {
  const { points } = useTemperaturePoints();
  const { readings } = useTemperatureReadings();
  const now = new Date();
  const active = points.filter((p) => p.active);
  const todays = active.map((p) => readingsForPointToday(readings, p.id, now));
  const done = todays.filter((list) => list.length > 0).length;
  const alert = todays.some((list) => list.some((r) => isOverLimit(r.value, r.maxTemp)));

  return (
    <button onClick={onOpen} className="tap-scale w-full max-w-md rounded-3xl border-2 px-8 py-10 flex flex-col items-center gap-2" style={{ borderColor: alert ? "#a03030" : "#3a2b1f", background: alert ? "#3a1a1a" : "#211712" }}>
      <span className="text-5xl mb-2">🌡️</span>
      <span className="display-font text-3xl font-bold text-center">Température transport</span>
      <span className="text-[#a88f78]">{active.length === 0 ? "Aucun point à relever" : `${done}/${active.length} relevés aujourd'hui`}</span>
      {alert && <span className="text-sm font-bold" style={{ color: "#e88a8a" }}>⚠️ Température trop élevée</span>}
    </button>
  );
}
