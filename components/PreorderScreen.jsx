"use client";

// Étape « précommande » du parcours /commande : le client choisit un AUTRE jour
// que aujourd'hui (jours ouverts uniquement, d'après les horaires du click &
// collect et les fermetures globales) puis l'heure de retrait dans les fenêtres
// midi / soir de ce jour. Aucun créneau four n'est réservé : la commande est
// programmée comme une commande programmée par l'équipe, et la base revalide
// jour + heure à l'enregistrement (supabase/migrations_manual/precommandes.sql).

import { useMemo, useState } from "react";
import { preorderTimeOptions } from "@/lib/business";

function parseDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export default function PreorderScreen({ restaurantName, days, initial, onBack, onConfirm }) {
  const [date, setDate] = useState(initial?.date && days.some((d) => d.date === initial.date) ? initial.date : null);
  const [time, setTime] = useState(initial?.time || null);

  const selectedDay = days.find((d) => d.date === date) || null;
  const times = useMemo(() => (selectedDay ? preorderTimeOptions(selectedDay.hours) : { midi: [], soir: [] }), [selectedDay]);
  const timeOk = Boolean(time && (times.midi.includes(time) || times.soir.includes(time)));

  function pickDay(d) {
    setDate(d.date);
    // On garde l'heure déjà choisie seulement si elle existe aussi ce jour-là.
    const t = preorderTimeOptions(d.hours);
    if (time && !t.midi.includes(time) && !t.soir.includes(time)) setTime(null);
  }

  const chip = (active) => ({
    borderColor: active ? "#E8B23D" : "#3a2b1f",
    background: active ? "#2c1c14" : "transparent",
    color: active ? "#f5ebdd" : "#c9b8a4",
  });

  return (
    <div className="flex-1 flex flex-col px-6 py-6 overflow-y-auto">
      <button onClick={onBack} className="text-[#c9b8a4] text-sm font-semibold mb-6 self-start tap-scale">
        ← Retour
      </button>
      <h2 className="display-font text-3xl font-semibold mb-2">📅 Précommander</h2>
      <p className="text-[#a88f78] mb-6">
        Commandez dès maintenant pour un autre jour : {restaurantName} prépare votre commande pour l&apos;heure choisie. Vous pouvez payer en ligne.
      </p>

      <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Quel jour ?</div>
      {days.length === 0 ? (
        <p className="text-[#c9b8a4] mb-6">Aucun jour d&apos;ouverture à venir pour le moment. Merci de nous appeler.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 mb-6">
          {days.map((d) => {
            const dt = parseDate(d.date);
            const active = d.date === date;
            return (
              <button
                key={d.date}
                onClick={() => pickDay(d)}
                className="tap-scale rounded-2xl px-2 py-3 border-2 text-center"
                style={chip(active)}
              >
                <div className="text-xs uppercase font-bold" style={{ color: active ? "#E8B23D" : "#a88f78" }}>
                  {dt.toLocaleDateString("fr-FR", { weekday: "short" }).replace(".", "")}
                </div>
                <div className="display-font text-2xl font-bold leading-tight">{dt.getDate()}</div>
                <div className="text-xs">{dt.toLocaleDateString("fr-FR", { month: "short" }).replace(".", "")}</div>
              </button>
            );
          })}
        </div>
      )}

      {selectedDay && (
        <>
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Heure de retrait</div>
          {[
            { key: "midi", title: "☀️ Midi", list: times.midi },
            { key: "soir", title: "🌙 Soir", list: times.soir },
          ]
            .filter((g) => g.list.length > 0)
            .map((g) => (
              <div key={g.key} className="mb-4">
                <div className="text-xs text-[#8a7561] font-bold mb-2">{g.title}</div>
                <div className="flex flex-wrap gap-2">
                  {g.list.map((t) => (
                    <button
                      key={t}
                      onClick={() => setTime(t)}
                      className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
                      style={chip(time === t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </>
      )}

      <button
        onClick={() => onConfirm({ date, time })}
        disabled={!selectedDay || !timeOk}
        className="tap-scale rounded-full py-5 text-xl font-bold mt-4 disabled:opacity-40"
        style={{ background: "#C0392B", color: "#fff5ea" }}
      >
        Composer ma commande →
      </button>
    </div>
  );
}
