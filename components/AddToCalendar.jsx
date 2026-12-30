"use client";

import { reservationEvent, googleCalendarUrl } from "@/lib/reservation/calendar";

export default function AddToCalendar({ restaurantId, date, startMin, durationMin, party }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const ev = reservationEvent({ restaurantId, date, startMin, durationMin, party, origin });
  if (!ev) return null;
  const ics = `/api/reservations/agenda?date=${date}&debut=${startMin}&duree=${durationMin || 90}&p=${party}`;
  const btn = "tap-scale rounded-full px-5 py-3 text-sm font-bold border-2";
  const style = { borderColor: "#e8622c", color: "#f5ebdd" };

  return (
    <div className="mt-6">
      <p className="text-xs text-[#a88f78] uppercase font-bold mb-2">📅 Ajouter à mon agenda</p>
      <div className="flex flex-wrap justify-center gap-2">
        <a href={ics} className={btn} style={style}>Apple / Outlook</a>
        <a href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer" className={btn} style={style}>Google Agenda</a>
      </div>
    </div>
  );
}
