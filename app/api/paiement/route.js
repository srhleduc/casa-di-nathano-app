// Démarre un paiement en ligne (Stripe Checkout) pour le click & collect ou la
// livraison. Aucune commande n'est créée ici : on pose une réservation
// temporaire du créneau (payment_holds, 5 min) puis on renvoie l'URL de
// paiement Stripe. La commande est créée par le webhook une fois payé
// (voir supabase/migrations_manual/stripe_payment_holds.sql).
//
// Mêmes validations et même capture IP / user-agent que /api/commande.

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { EMAIL_RE } from "@/lib/orderTracking";
import { getStripe, getAdminClient, stripeEnabled, toCents, HOLD_MINUTES } from "@/lib/stripeServer";
import { describePreorder } from "@/lib/business";
import { checkOrderAvailability } from "@/lib/orderGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  if (!stripeEnabled()) {
    return NextResponse.json({ error: "Le paiement en ligne n'est pas disponible pour le moment." }, { status: 503 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return NextResponse.json({ error: "Supabase non configuré côté serveur" }, { status: 500 });

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : null;
  if (!token) return NextResponse.json({ error: "Session absente" }, { status: 401 });

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corps de requête invalide" }, { status: 400 });
  }
  const { items, serviceType, name, slotAllocations, pizzaCount, total, phone, commitmentAccepted, cgvSnapshot, cgvVersion, delivery, email, preorder } = body || {};

  if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: "Panier vide" }, { status: 400 });
  if (typeof phone !== "string" || phone.trim().length < 6) return NextResponse.json({ error: "Numéro de téléphone requis" }, { status: 400 });
  if (commitmentAccepted !== true) return NextResponse.json({ error: "Engagement client non accepté" }, { status: 400 });
  if (typeof cgvSnapshot !== "string" || cgvSnapshot.trim().length === 0) return NextResponse.json({ error: "Texte CGV manquant" }, { status: 400 });
  if (delivery && (typeof delivery.address !== "string" || delivery.address.trim().length < 3)) {
    return NextResponse.json({ error: "Adresse de livraison requise" }, { status: 400 });
  }
  // Précommande (retrait un autre jour) : jamais en livraison, jour + heure obligatoires.
  if (preorder) {
    if (delivery) return NextResponse.json({ error: "La précommande n'est pas disponible en livraison." }, { status: 400 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(preorder.date || "") || !/^\d{2}:\d{2}$/.test(preorder.time || "")) {
      return NextResponse.json({ error: "Jour ou heure de retrait invalide" }, { status: 400 });
    }
  }

  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0].trim() || request.headers.get("x-real-ip") || null;
  const userAgent = (request.headers.get("user-agent") || "").slice(0, 500) || null;

  // Identité : le jeton du compte restaurant, validé par Supabase.
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  const authUid = userData?.user?.id;
  if (userErr || !authUid) return NextResponse.json({ error: "Session invalide" }, { status: 401 });
  const { data: restaurantId } = await userClient.rpc("my_restaurant_id");
  if (!restaurantId) return NextResponse.json({ error: "Restaurant introuvable" }, { status: 400 });

  // Produit/option en rupture ou option obligatoire manquante : on n'encaisse pas.
  const unavailable = await checkOrderAvailability(userClient, items, { restaurantId, checkRuptures: !preorder });
  if (unavailable) return NextResponse.json({ error: unavailable }, { status: 409 });

  // Interrupteurs Direction (général + établissement) : le serveur ne se fie pas au navigateur.
  const { data: allowed } = await userClient.rpc("online_payment_enabled");
  if (allowed !== true) {
    return NextResponse.json({ error: "Le paiement en ligne n'est pas disponible pour le moment." }, { status: 403 });
  }

  // Jamais d'encaissement pour un jour/heure que la commande refuserait ensuite
  // (jour fermé, hors horaires, trop loin) : même règle que la création de la commande.
  if (preorder) {
    const { data: slotError, error: slotErr } = await userClient.rpc("validate_preorder_slot", {
      p_date: preorder.date,
      p_time: preorder.time,
    });
    if (slotErr) return NextResponse.json({ error: "Les précommandes ne sont pas disponibles pour le moment." }, { status: 503 });
    if (slotError) return NextResponse.json({ error: slotError }, { status: 400 });
  }

  const admin = getAdminClient();
  const subtotal = Number(total) || 0;
  if (!(subtotal > 0)) return NextResponse.json({ error: "Montant invalide" }, { status: 400 });

  // Montant réellement dû = ce que la commande vaudra une fois créée :
  // bon de réduction éventuel déduit des articles, frais de livraison recalculés
  // par la base (jamais fournis par le navigateur).
  let due = subtotal;
  try {
    const { data: v } = await userClient.rpc("find_phone_voucher", { p_phone: phone.trim(), p_ip: ip });
    const voucher = Array.isArray(v) ? v[0] : v;
    if (voucher?.voucher_reduction) due = Math.max(subtotal - Number(voucher.voucher_reduction), 0);
  } catch {
    /* sans bon, on facture le total */
  }

  let kind = "takeaway";
  let payload = {
    p_items: items,
    p_service_type: serviceType,
    p_name: name || "Commande en ligne",
    p_slot_allocations: preorder ? [] : slotAllocations || [],
    p_pizza_count: pizzaCount || 0,
    p_total: subtotal,
    p_customer_phone: phone.trim(),
    p_cgv_text_snapshot: cgvSnapshot,
    p_cgv_version: cgvVersion || null,
    p_ip_address: ip,
    p_user_agent: userAgent,
    // Précommande : lu par finalize_payment_hold (precommandes.sql) pour créer la
    // commande avec sa date et son heure de retrait.
    ...(preorder ? { p_scheduled_for: preorder.date, p_scheduled_time: preorder.time } : {}),
  };

  if (delivery) {
    kind = "delivery";
    const { data: settings } = await admin.from("delivery_settings").select("enabled").eq("restaurant_id", restaurantId).maybeSingle();
    if (!settings?.enabled) {
      return NextResponse.json({ error: "Le paiement en ligne n'est pas disponible en mode test de la livraison." }, { status: 400 });
    }
    const { data: q, error: qErr } = await userClient.rpc("compute_delivery_quote", {
      p_lat: Number.isFinite(delivery.lat) ? delivery.lat : null,
      p_lng: Number.isFinite(delivery.lng) ? delivery.lng : null,
      p_postal_code: delivery.postalCode || null,
      p_subtotal: subtotal,
      p_citycode: delivery.cityCode || null,
    });
    const quote = Array.isArray(q) ? q[0] : q;
    if (qErr || !quote?.deliverable) {
      return NextResponse.json({ error: quote?.reason || "Livraison impossible pour cette adresse." }, { status: 400 });
    }
    if (subtotal < Number(quote.min_order || 0)) {
      return NextResponse.json({ error: `Minimum de commande pour la livraison : ${quote.min_order} €` }, { status: 400 });
    }
    due += Number(quote.fee || 0);
    payload = {
      p_items: items,
      p_service_type: serviceType,
      p_name: name || "Commande en ligne",
      p_slot_allocations: slotAllocations || [],
      p_pizza_count: pizzaCount || 0,
      p_subtotal: subtotal,
      p_customer_phone: phone.trim(),
      p_delivery_address: delivery.address,
      p_delivery_postal_code: delivery.postalCode || null,
      p_delivery_city: delivery.city || null,
      p_delivery_lat: Number.isFinite(delivery.lat) ? delivery.lat : null,
      p_delivery_lng: Number.isFinite(delivery.lng) ? delivery.lng : null,
      p_delivery_instructions: delivery.instructions || null,
      p_cgv_text_snapshot: cgvSnapshot,
      p_cgv_version: cgvVersion || null,
      p_ip_address: ip,
      p_user_agent: userAgent,
      p_delivery_citycode: delivery.cityCode || null,
      p_delivery_wave: typeof delivery.wave === "string" && delivery.wave ? delivery.wave : null,
    };
  }

  const amountCents = toCents(due);
  if (!(amountCents >= 50)) {
    return NextResponse.json({ error: "Montant trop faible pour un paiement en ligne." }, { status: 400 });
  }

  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase().slice(0, 200) : "";
  const validEmail = EMAIL_RE.test(cleanEmail) ? cleanEmail : null;

  // Réservation du créneau (capacité vérifiée en base, créneaux + holds actifs).
  const { data: holdId, error: holdErr } = await admin.rpc("create_payment_hold", {
    p_restaurant_id: restaurantId,
    p_auth_uid: authUid,
    p_kind: kind,
    p_payload: payload,
    p_slot_allocations: preorder ? [] : slotAllocations || [],
    p_amount_cents: amountCents,
    p_customer_email: validEmail,
    p_minutes: HOLD_MINUTES,
  });
  if (holdErr || !holdId) {
    const msg = holdErr?.message || "Impossible de réserver le créneau.";
    const business = /Créneau|créneau/.test(msg);
    return NextResponse.json({ error: msg }, { status: business ? 409 : 500 });
  }

  try {
    const stripe = getStripe();
    const origin = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, "");
    const { data: r } = await admin.from("restaurants").select("name").eq("id", restaurantId).maybeSingle();
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: holdId,
      metadata: { hold_id: holdId, restaurant_id: String(restaurantId), kind },
      payment_intent_data: { metadata: { hold_id: holdId, restaurant_id: String(restaurantId) } },
      ...(validEmail ? { customer_email: validEmail } : {}),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: amountCents,
            product_data: {
              name: preorder
                ? `Précommande ${r?.name || "Casa Di Nathano"} — retrait ${describePreorder(preorder)}`
                : `Commande ${r?.name || "Casa Di Nathano"}${delivery ? " (livraison)" : " (à emporter)"}`,
            },
          },
        },
      ],
      success_url: `${origin}/commande/paiement?hold=${holdId}`,
      cancel_url: `${origin}/commande?paiement=annule&hold=${holdId}`,
      // Stripe impose 30 min minimum : la réservation du créneau, elle, dure
      // HOLD_MINUTES ; un paiement tardif est honoré si le créneau est encore
      // libre, sinon remboursé automatiquement (webhook).
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });
    await admin.from("payment_holds").update({ stripe_session_id: session.id }).eq("id", holdId);
    return NextResponse.json({ url: session.url, holdId, holdMinutes: HOLD_MINUTES });
  } catch (err) {
    console.error("[stripe] création session:", err?.message || err);
    await admin.from("payment_holds").update({ status: "expired", failure_reason: "Stripe indisponible" }).eq("id", holdId);
    return NextResponse.json({ error: "Le paiement en ligne est momentanément indisponible." }, { status: 502 });
  }
}
