// État d'un paiement en ligne (GET) et annulation volontaire (POST).
// L'identifiant de réservation est un UUID non devinable, remis uniquement au
// navigateur qui a lancé le paiement.

import { NextResponse } from "next/server";
import { getStripe, getAdminClient } from "@/lib/stripeServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request) {
  const holdId = new URL(request.url).searchParams.get("hold") || "";
  if (!UUID_RE.test(holdId)) return NextResponse.json({ error: "Identifiant invalide" }, { status: 400 });
  const admin = getAdminClient();
  if (!admin) return NextResponse.json({ error: "Non configuré" }, { status: 503 });

  const { data: h } = await admin
    .from("payment_holds")
    .select("status, takeaway_number, order_id, failure_reason, kind, payload")
    .eq("id", holdId)
    .maybeSingle();
  if (!h) return NextResponse.json({ error: "Introuvable" }, { status: 404 });

  let trackingUrl = null;
  if (h.status === "paid" && h.order_id) {
    const { data: o } = await admin.from("orders").select("tracking_token").eq("id", h.order_id).maybeSingle();
    const origin = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, "");
    if (o?.tracking_token) trackingUrl = `${origin}/suivi/${o.tracking_token}`;
  }
  return NextResponse.json({
    status: h.status,
    takeawayNumber: h.takeaway_number ?? null,
    isDelivery: h.kind === "delivery",
    // Précommande : jour + heure de retrait (le N° n'existe pas, voir precommandes.sql).
    preorder: h.payload?.p_scheduled_for ? { date: h.payload.p_scheduled_for, time: h.payload.p_scheduled_time || "" } : null,
    reason: h.status === "refunded" || h.status === "failed" ? h.failure_reason : null,
    trackingUrl,
  });
}

// Le client abandonne : on libère tout de suite le créneau et on ferme la page Stripe.
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corps invalide" }, { status: 400 });
  }
  const holdId = body?.holdId || "";
  if (!UUID_RE.test(holdId)) return NextResponse.json({ error: "Identifiant invalide" }, { status: 400 });
  const admin = getAdminClient();
  if (!admin) return NextResponse.json({ error: "Non configuré" }, { status: 503 });

  const { data: h } = await admin
    .from("payment_holds")
    .update({ status: "expired", failure_reason: "Abandonné par le client" })
    .eq("id", holdId)
    .eq("status", "pending")
    .select("stripe_session_id")
    .maybeSingle();
  if (h?.stripe_session_id) {
    try {
      await getStripe()?.checkout.sessions.expire(h.stripe_session_id);
    } catch {
      /* déjà expirée ou payée : rien à faire */
    }
  }
  return NextResponse.json({ ok: true });
}
