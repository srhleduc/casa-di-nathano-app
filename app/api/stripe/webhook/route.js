// Webhook Stripe : transforme un paiement confirmé en vraie commande.
//  - checkout.session.completed  -> finalize_payment_hold (crée la commande via
//    create_takeaway_order / create_delivery_order) ; si la commande ne peut plus
//    être créée (créneau repris, départ complet), remboursement automatique.
//  - checkout.session.expired    -> libère la réservation de créneau.
// Idempotent : Stripe peut rejouer un événement sans créer de doublon.

import { NextResponse } from "next/server";
import { getStripe, getAdminClient } from "@/lib/stripeServer";
import { sendOrderConfirmationEmail } from "@/lib/orderEmail";
import { describePreorder } from "@/lib/business";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function sendConfirmation(admin, holdId, orderId) {
  try {
    const { data: hold } = await admin.from("payment_holds").select("customer_email, kind, payload").eq("id", holdId).maybeSingle();
    const { data: o } = await admin
      .from("orders")
      .select("tracking_token, restaurant_id, items, total, takeaway_number, customer_email")
      .eq("id", orderId)
      .maybeSingle();
    if (!o || o.customer_email) return; // déjà traité (événement rejoué)
    if (hold?.customer_email) {
      await admin.from("orders").update({ customer_email: hold.customer_email }).eq("id", orderId);
      const { data: r } = await admin.from("restaurants").select("name").eq("id", o.restaurant_id).maybeSingle();
      const origin = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
      if (o.tracking_token && origin) {
        await sendOrderConfirmationEmail({
          to: hold.customer_email,
          restaurantName: r?.name || "Casa Di Nathano",
          number: o.takeaway_number,
          isDelivery: hold.kind === "delivery",
          items: o.items,
          total: o.total,
          trackingUrl: `${origin}/suivi/${o.tracking_token}`,
          paidOnline: true,
          // Précommande : jour + heure de retrait à la place du N° (qui n'existe pas).
          pickupLabel: hold.payload?.p_scheduled_for
            ? describePreorder({ date: hold.payload.p_scheduled_for, time: hold.payload.p_scheduled_time })
            : null,
        });
      }
    }
  } catch (err) {
    console.error("[stripe] email de confirmation:", err?.message || err);
  }
}

async function handlePaid(stripe, admin, session) {
  const holdId = session.metadata?.hold_id;
  if (!holdId) return;
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;

  const { data, error } = await admin.rpc("finalize_payment_hold", { p_hold_id: holdId, p_payment_intent: paymentIntent || null });
  if (error) throw error; // 500 -> Stripe rejoue plus tard
  const row = Array.isArray(data) ? data[0] : data;

  if (row?.ok) {
    await sendConfirmation(admin, holdId, row.out_order_id);
    return;
  }

  // Commande impossible : on rembourse tout de suite (clé d'idempotence = hold).
  if (paymentIntent) {
    await stripe.refunds.create(
      { payment_intent: paymentIntent, reason: "requested_by_customer", metadata: { hold_id: holdId } },
      { idempotencyKey: `refund-${holdId}` }
    );
  }
  await admin
    .from("payment_holds")
    .update({ status: "refunded", failure_reason: row?.reason || "Commande impossible après paiement" })
    .eq("id", holdId);
  console.warn("[stripe] paiement remboursé automatiquement:", holdId, row?.reason);
}

export async function POST(request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const admin = getAdminClient();
  if (!stripe || !secret || !admin) return NextResponse.json({ error: "Stripe non configuré" }, { status: 503 });

  const signature = request.headers.get("stripe-signature");
  const raw = await request.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch (err) {
    return NextResponse.json({ error: "Signature invalide" }, { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object;
      if (session.payment_status === "paid") await handlePaid(stripe, admin, session);
    } else if (event.type === "checkout.session.expired") {
      const holdId = event.data.object.metadata?.hold_id;
      if (holdId) await admin.from("payment_holds").update({ status: "expired" }).eq("id", holdId).eq("status", "pending");
    }
  } catch (err) {
    console.error("[stripe] webhook:", err?.message || err);
    return NextResponse.json({ error: "Erreur de traitement" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
