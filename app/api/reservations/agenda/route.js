// Fichier .ics d'une réservation. Servi par une vraie URL (et non un blob) pour
// que l'iPhone propose directement l'ajout à l'agenda. Aucun accès base.

import { NextResponse } from "next/server";
import { reservationEvent, icsFile } from "@/lib/reservation/calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const url = new URL(request.url);
  const p = url.searchParams;
  const ev = reservationEvent({
    restaurantId: process.env.NEXT_PUBLIC_RESTAURANT_ID,
    date: p.get("date"),
    startMin: p.get("debut"),
    durationMin: p.get("duree"),
    party: p.get("p"),
    origin: url.origin,
  });
  if (!ev) return NextResponse.json({ error: "Réservation invalide" }, { status: 400 });
  return new NextResponse(icsFile(ev), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="reservation.ics"',
    },
  });
}
