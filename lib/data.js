"use client";

// Couche d'accès aux données Supabase — un hook + des fonctions de mutation
// par table. C'est ici (et seulement ici) que les noms de colonnes
// snake_case de Postgres sont convertis vers/depuis le camelCase utilisé
// dans toute l'UI (repris tel quel de borne-casa-di-nathano.jsx), pour que
// la logique métier et les composants restent un portage 1:1 de la source.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { useRealtimeTable } from "./useRealtimeTable";
import { RESTAURANT_ID, isDirectionActing, useRestaurantFilter } from "./restaurant";
import { cleaningRetentionCutoff } from "./cleaning";
import { temperatureRetentionCutoff } from "./temperatures";
import { isTakeawayLike, canonicalLoyaltyPhone } from "./business";
import { legacyOptionGroupsForItem, PANUZZO_CUTOFF_HOUR } from "./menu";
import { estimateDurationMin } from "./reservation/slots";
import { servicesForDate, activeServiceGroups } from "./reservation/services";
import { isFormulaAvailable } from "./formulas";
import { buildCategoryList } from "./menuCategories";

// Filtre explicite (utilisé par l'espace Direction uniquement) si présent,
// sinon pas de filtre — la borne/équipe compte sur RLS pour ne voir que son
// propre restaurant, un manager doit préciser lequel il regarde.
export function useRestaurantEq() {
  const filter = useRestaurantFilter();
  return filter ? { column: "restaurant_id", value: filter } : undefined;
}

// ---------------------------------------------------------------- orders --

function mapOrderRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    items: row.items || [],
    serviceType: row.service_type,
    name: row.name,
    tableIds: row.table_ids || [],
    tableLabel: row.table_label || null,
    reservationId: row.reservation_id || null,
    // Compte fidélité choisi à la prise de commande (points crédités plus tard, en Caisse).
    loyaltyCustomerId: row.loyalty_customer_id || null,
    // Qui a saisi la commande : "team" | "client" | null (avant orders_entered_by.sql).
    enteredBy: row.entered_by || null,
    note: row.note,
    slotAllocations: row.slot_allocations || [],
    slotForced: row.slot_forced,
    pizzaCount: row.pizza_count,
    total: Number(row.total),
    // Bon de réduction rattaché au téléphone (voucher_by_phone.sql) : déjà déduit de `total`.
    voucherCode: row.voucher_code || null,
    voucherAmount: row.voucher_amount == null ? null : Number(row.voucher_amount),
    voucherNote: row.voucher_note || null,
    status: row.status,
    paid: row.paid,
    // Envoi en caisse SumUp via le boîtier (caisse_hid.sql) : null = jamais envoyée.
    sentToRegisterAt: row.sent_to_register_at || null,
    registerSendCount: row.register_send_count || 0,
    // Payée en ligne (Stripe) et mise de côté pour la fin de service (caisse_deja_reglees.sql).
    paidOnline: row.paid_online === true,
    registerDeferredAt: row.register_deferred_at || null,
    previousStatus: row.previous_status,
    previousPaid: row.previous_paid,
    stockDecrementedAt: row.stock_decremented_at ? new Date(row.stock_decremented_at).getTime() : null,
    aperoStatus: row.apero_status,
    scheduledFor: row.scheduled_for,
    scheduledTime: row.scheduled_time,
    prepServed: row.prep_served,
    isTest: row.is_test,
    takeawayNumber: row.takeaway_number,
    // Livraison (null/0 pour une commande classique) — voir delivery.sql.
    deliveryStatus: row.delivery_status || null,
    deliveryAddress: row.delivery_address || null,
    deliveryPostalCode: row.delivery_postal_code || null,
    deliveryCity: row.delivery_city || null,
    deliveryDistanceKm: row.delivery_distance_km == null ? null : Number(row.delivery_distance_km),
    deliveryLat: row.delivery_lat == null ? null : Number(row.delivery_lat),
    deliveryLng: row.delivery_lng == null ? null : Number(row.delivery_lng),
    deliveryFee: Number(row.delivery_fee || 0),
    deliveryInstructions: row.delivery_instructions || null,
    deliveryPhone: row.delivery_phone || null,
    deliveryDriver: row.delivery_driver || null,
    // Départ groupé choisi par le client (delivery_waves.sql) : heure + secteur.
    deliveryWave: row.delivery_wave || null,
    deliverySector: row.delivery_sector || null,
    deliveryStartedAt: row.delivery_started_at ? new Date(row.delivery_started_at).getTime() : null,
    deliveredAt: row.delivered_at ? new Date(row.delivered_at).getTime() : null,
    delivered: row.delivered,
    drinksServed: row.drinks_served,
    satAdditionAt: row.sat_addition_at ? new Date(row.sat_addition_at).getTime() : null,
    ovenDoneAt: row.oven_done_at ? new Date(row.oven_done_at).getTime() : null,
    finitionDoneAt: row.finition_done_at ? new Date(row.finition_done_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

const ORDER_FIELD_TO_COLUMN = {
  items: "items",
  serviceType: "service_type",
  name: "name",
  tableIds: "table_ids",
  tableLabel: "table_label",
  reservationId: "reservation_id",
  loyaltyCustomerId: "loyalty_customer_id",
  note: "note",
  slotAllocations: "slot_allocations",
  slotForced: "slot_forced",
  pizzaCount: "pizza_count",
  total: "total",
  status: "status",
  paid: "paid",
  previousStatus: "previous_status",
  previousPaid: "previous_paid",
  stockDecrementedAt: "stock_decremented_at",
  aperoStatus: "apero_status",
  scheduledFor: "scheduled_for",
  scheduledTime: "scheduled_time",
  prepServed: "prep_served",
  isTest: "is_test",
  ovenDoneAt: "oven_done_at",
  finitionDoneAt: "finition_done_at",
  delivered: "delivered",
  drinksServed: "drinks_served",
  satAdditionAt: "sat_addition_at",
  takeawayNumber: "takeaway_number",
  deliveryStatus: "delivery_status",
  deliveryDriver: "delivery_driver",
  deliveryStartedAt: "delivery_started_at",
  deliveredAt: "delivered_at",
};

export function useOrders() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "orders",
    mapRow: mapOrderRow,
    orderColumn: "created_at",
    orderAscending: true,
    eq: useRestaurantEq(),
  });
  return { orders: rows, loading, reload };
}

// App livreur : toutes les livraisons (tous restaurants) visibles par le
// compte livreur — la RLS (orders_driver_select) ne laisse passer que les
// commandes avec un statut de livraison.
export function useDriverDeliveries() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "orders",
    mapRow: mapOrderRow,
    orderColumn: "created_at",
    orderAscending: true,
  });
  return { orders: rows, loading, reload };
}

// Position GPS de départ des tournées, par restaurant (fonction SQL
// driver_delivery_origins, réservée aux livreurs) : { [restaurantId]: { lat, lng } }.
// Vide si delivery_driver_origin.sql n'a pas encore été joué : pas de calcul de tournée.
export async function fetchDriverOrigins() {
  const { data, error } = await supabase.rpc("driver_delivery_origins");
  if (error) throw error;
  const out = {};
  for (const r of data || []) out[r.restaurant_id] = { lat: Number(r.lat), lng: Number(r.lng) };
  return out;
}

// Durées de trajet entre le restaurant et les livraisons (service d'itinéraires,
// route /api/tournee). `points` : [{ lat, lng }, …], le restaurant en premier.
// Renvoie la matrice en secondes, ou lève une erreur si le service est indisponible
// (l'appelant retombe alors sur une estimation, voir lib/tournee.js).
export async function fetchRouteDurations(points) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Session absente");
  const res = await fetch("/api/tournee", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ points }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(json.durations)) throw new Error(json.error || `Itinéraires indisponibles (${res.status})`);
  return json.durations;
}

// Seule écriture permise à un livreur (fonction SQL driver_set_delivery_status).
export async function setDriverDeliveryStatus(orderId, status) {
  const { error } = await supabase.rpc("driver_set_delivery_status", { p_order_id: orderId, p_status: status });
  if (error) throw error;
}

export async function insertOrder(order) {
  let takeawayNumber = null;
  if (isTakeawayLike(order.serviceType)) {
    // Direction : le compte manager n'a pas de restaurant propre, on précise lequel.
    const { data, error: rpcError } = isDirectionActing()
      ? await supabase.rpc("next_takeaway_number_for", { p_restaurant_id: RESTAURANT_ID })
      : await supabase.rpc("next_takeaway_number");
    if (rpcError) throw rpcError;
    takeawayNumber = data;
  }
  const row = {
    restaurant_id: RESTAURANT_ID,
    items: order.items,
    service_type: order.serviceType,
    name: order.name,
    table_ids: order.tableIds || [],
    table_label: order.tableLabel || null,
    note: order.note || null,
    slot_allocations: order.slotAllocations || [],
    slot_forced: order.slotForced ?? false,
    pizza_count: order.pizzaCount,
    total: order.total,
    status: order.status || "attente",
    paid: order.paid ?? false,
    apero_status: order.aperoStatus ?? null,
    scheduled_for: order.scheduledFor ?? null,
    scheduled_time: order.scheduledTime ?? null,
    is_test: order.isTest ?? false,
    // Clé omise si non fournie (borne/équipe) — évite de référencer la colonne
    // sat_addition_at avant que sa migration ne soit jouée.
    ...(order.satAdditionAt ? { sat_addition_at: order.satAdditionAt } : {}),
    ...(order.reservationId ? { reservation_id: order.reservationId } : {}),
    // Compte fidélité choisi via la loupe (équipe uniquement) — clé omise sinon.
    ...(order.loyaltyCustomerId ? { loyalty_customer_id: order.loyaltyCustomerId } : {}),
    // Origine de la saisie (bouton « i ») — clé omise si non fournie.
    ...(order.enteredBy ? { entered_by: order.enteredBy } : {}),
    takeaway_number: takeawayNumber,
  };
  let sent = row;
  let { error } = await supabase.from("orders").insert(sent);
  const missingColumn = (col) => error && new RegExp(col).test(`${error.message || ""} ${error.details || ""}`);
  // Migration orders_entered_by.sql pas encore jouée : mieux vaut perdre l'origine
  // de saisie que la commande elle-même.
  if (sent.entered_by && missingColumn("entered_by")) {
    console.warn("Colonne orders.entered_by absente — commande enregistrée sans origine de saisie");
    const { entered_by: _skipBy, ...withoutBy } = sent;
    sent = withoutBy;
    ({ error } = await supabase.from("orders").insert(sent));
  }
  // Migration orders_loyalty_customer.sql pas encore jouée : mieux vaut perdre
  // le rattachement fidélité que la commande elle-même.
  if (sent.loyalty_customer_id && missingColumn("loyalty_customer_id")) {
    console.warn("Colonne orders.loyalty_customer_id absente — commande enregistrée sans rattachement fidélité");
    const { loyalty_customer_id: _skip, ...withoutLoyalty } = sent;
    sent = withoutLoyalty;
    ({ error } = await supabase.from("orders").insert(sent));
  }
  if (error) throw error;
  return takeawayNumber;
}

// Commande en ligne (click & collect) : passe par la Route Handler /api/commande
// au lieu d'insérer directement, pour capturer l'IP côté serveur et créer
// atomiquement la commande + sa ligne d'engagement (order_commitments). On
// transmet le jeton de session Supabase pour que la RLS s'applique côté serveur
// comme si l'insert venait du client. Renvoie le numéro à emporter, ou lève —
// le wrapper submitWithRetry côté TakeawayOrder rejoue jusqu'à 3 fois.
export async function submitTakeawayOrderWithCommitment({ order, commitment, preorder }) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Session Supabase absente");

  const res = await fetch("/api/commande", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      items: order.items,
      serviceType: order.serviceType,
      name: order.name,
      slotAllocations: order.slotAllocations || [],
      pizzaCount: order.pizzaCount,
      total: order.total,
      phone: commitment.phone,
      commitmentAccepted: commitment.accepted,
      cgvSnapshot: commitment.cgvSnapshot,
      cgvVersion: commitment.cgvVersion,
      email: commitment.email || undefined,
      // Précommande : { date: "YYYY-MM-DD", time: "HH:MM" } — retrait un autre jour.
      ...(preorder ? { preorder } : {}),
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Échec de la commande (${res.status})`);
  return {
    takeawayNumber: json.takeawayNumber ?? null,
    emailSent: Boolean(json.emailSent),
    voucherAmount: json.voucherAmount ?? null,
    total: json.total ?? null,
  };
}

// Paiement en ligne (Stripe) : demande l'ouverture de la page de paiement.
// Aucune commande n'est créée ici — le serveur réserve le créneau quelques
// minutes puis renvoie l'URL Stripe ; la commande naît du webhook une fois payé.
// Renvoie { url, holdId } ou lève (message métier : créneau complet, etc.).
export async function startOnlinePayment({ order, commitment, delivery, preorder }) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Session Supabase absente");

  const res = await fetch("/api/paiement", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      items: order.items,
      serviceType: order.serviceType,
      name: order.name,
      slotAllocations: order.slotAllocations || [],
      pizzaCount: order.pizzaCount,
      total: order.total,
      phone: commitment.phone,
      commitmentAccepted: commitment.accepted,
      cgvSnapshot: commitment.cgvSnapshot,
      cgvVersion: commitment.cgvVersion,
      email: commitment.email || undefined,
      ...(delivery ? { delivery } : {}),
      ...(preorder ? { preorder } : {}),
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.url) throw new Error(json.error || `Paiement indisponible (${res.status})`);
  return { url: json.url, holdId: json.holdId };
}

// Paiement en ligne autorisé pour CET établissement ? (interrupteurs Direction :
// général + établissement, fonction online_payment_enabled). Faux tant que la
// migration online_payment_settings.sql n'est pas jouée : rien n'est proposé.
export function useOnlinePaymentEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    supabase.rpc("online_payment_enabled").then(({ data, error }) => {
      if (!cancelled) setEnabled(!error && data === true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return enabled;
}

// Précommandes (commande pour un autre jour) disponibles ? Vrai seulement si la
// migration precommandes.sql a été jouée : on sonde la fonction de validation
// (elle répond même pour une date refusée ; seule son ABSENCE fait une erreur).
// Tant qu'elle n'est pas en base, le bouton « Précommander » n'est pas proposé.
export function usePreorderAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    supabase.rpc("validate_preorder_slot", { p_date: "2000-01-01", p_time: "12:00" }).then(({ error }) => {
      if (!cancelled) setAvailable(!error);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return available;
}

// Direction : lit / modifie les interrupteurs ('global' ou id d'établissement).
export async function fetchOnlinePaymentSettings() {
  const { data, error } = await supabase.from("online_payment_settings").select("scope, enabled");
  if (error) throw error;
  return Object.fromEntries((data || []).map((r) => [r.scope, Boolean(r.enabled)]));
}

export async function saveOnlinePaymentSetting(scope, enabled) {
  const { error } = await supabase
    .from("online_payment_settings")
    .upsert({ scope, enabled: Boolean(enabled), updated_at: new Date().toISOString() }, { onConflict: "scope" });
  if (error) throw error;
}

// ------------------------------------------------------------- livraison --

// Réglages de livraison de CE restaurant (borne client). Renvoie null — donc
// « pas de livraison » côté client — si la livraison est désactivée, si la
// ligne n'existe pas, ou si la migration delivery.sql n'a pas encore été
// jouée : le click & collect continue alors exactement comme avant.
export function useDeliverySettings() {
  const [deliverySettings, setDeliverySettings] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!RESTAURANT_ID) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    supabase
      .from("delivery_settings")
      .select("*")
      .eq("restaurant_id", RESTAURANT_ID)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        // Mode test : le lien ?test=livraison affiche la livraison même désactivée
        // (le serveur ne l'accepte que si le Mode test équipe est actif).
        const testLink = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("test") === "livraison";
        setDeliverySettings(
          !error && data && (data.enabled || testLink)
            ? {
                testOnly: !data.enabled,
                feeMode: data.fee_mode,
                minOrder: Number(data.min_order),
                freeDeliveryFrom: data.free_delivery_from == null ? null : Number(data.free_delivery_from),
                estimatedMinutes: data.estimated_minutes,
                maxRadiusKm: Number(data.max_radius_km),
                wavesEnabled: Boolean(data.waves_enabled),
              }
            : null
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { deliverySettings, loading };
}

// Devis de livraison calculé par la base (fonction compute_delivery_quote) :
// éligibilité de l'adresse, frais, minimum de commande. `subtotal` = total des
// articles (hors frais), pour la livraison offerte à partir d'un montant.
export async function quoteDelivery({ lat, lng, postalCode, subtotal, cityCode }) {
  const { data, error } = await supabase.rpc("compute_delivery_quote", {
    p_lat: lat ?? null,
    p_lng: lng ?? null,
    p_postal_code: postalCode ?? null,
    p_subtotal: subtotal ?? 0,
    p_citycode: cityCode ?? null,
  });
  if (error) throw error;
  const r = Array.isArray(data) ? data[0] : data;
  return {
    deliverable: Boolean(r?.deliverable),
    reason: r?.reason || null,
    distanceKm: r?.distance_km == null ? null : Number(r.distance_km),
    fee: Number(r?.fee ?? 0),
    minOrder: Number(r?.min_order ?? 0),
    estimatedMinutes: r?.estimated_minutes ?? null,
  };
}

// Départs de livraison encore disponibles pour la commune du client (fonction
// delivery_wave_availability) : { departTime, sector, capacity, used, remaining }.
// À rappeler juste avant d'afficher le choix et avant de valider : le quota se
// remplit pendant que le client compose son panier.
export async function fetchDeliveryWaves(cityCode) {
  const { data, error } = await supabase.rpc("delivery_wave_availability", { p_citycode: cityCode ?? null });
  if (error) throw error;
  return (data || []).map((w) => ({
    departTime: w.depart_time,
    sector: w.sector,
    capacity: Number(w.capacity),
    used: Number(w.used),
    remaining: Number(w.remaining),
  }));
}

// Commande en livraison : même route que le click & collect (/api/commande),
// avec un bloc `delivery`. Le serveur recalcule les frais et le minimum — ce
// que le navigateur affiche n'est jamais ce qui fait foi.
export async function submitDeliveryOrderWithCommitment({ order, commitment, delivery }) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Session Supabase absente");

  const res = await fetch("/api/commande", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      items: order.items,
      serviceType: order.serviceType,
      name: order.name,
      slotAllocations: order.slotAllocations || [],
      pizzaCount: order.pizzaCount,
      total: order.total,
      phone: commitment.phone,
      commitmentAccepted: commitment.accepted,
      cgvSnapshot: commitment.cgvSnapshot,
      cgvVersion: commitment.cgvVersion,
      email: commitment.email || undefined,
      delivery,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Échec de la commande (${res.status})`);
  return { takeawayNumber: json.takeawayNumber ?? null, deliveryFee: json.deliveryFee ?? 0, total: json.total ?? null, emailSent: Boolean(json.emailSent), voucherAmount: json.voucherAmount ?? null };
}

// Configuration complète de la livraison d'un restaurant (espace Direction) :
// réglages + zones + tranches de distance. Lecture/écriture réservées aux
// gérants par la RLS (voir delivery.sql).
export const DEFAULT_DELIVERY_SETTINGS = {
  enabled: false,
  feeMode: "flat",
  flatFee: 0,
  distancePricing: "tiers",
  perKmBase: 0,
  perKmRate: 0,
  maxRadiusKm: 5,
  minOrder: 0,
  freeDeliveryFrom: null,
  estimatedMinutes: 30,
  lat: null,
  lng: null,
  wavesEnabled: false,
};

export async function fetchDeliveryConfig(restaurantId) {
  const [settingsRes, zonesRes, tiersRes, citiesRes, wavesRes] = await Promise.all([
    supabase.from("delivery_settings").select("*").eq("restaurant_id", restaurantId).maybeSingle(),
    supabase.from("delivery_zones").select("*").eq("restaurant_id", restaurantId).order("postal_code"),
    supabase.from("delivery_fee_tiers").select("*").eq("restaurant_id", restaurantId).order("up_to_km"),
    // Villes desservies (delivery_cities.sql) : si la table n'existe pas encore, on continue sans.
    supabase.from("delivery_cities").select("*").eq("restaurant_id", restaurantId).order("label"),
    // Départs groupés (delivery_waves.sql) : si la table n'existe pas encore, on continue sans.
    supabase.from("delivery_waves").select("*").eq("restaurant_id", restaurantId).order("depart_time"),
  ]);
  for (const r of [settingsRes, zonesRes, tiersRes]) if (r.error) throw r.error;
  const d = settingsRes.data;
  return {
    settings: d
      ? {
          enabled: d.enabled,
          feeMode: d.fee_mode,
          flatFee: Number(d.flat_fee),
          distancePricing: d.distance_pricing,
          perKmBase: Number(d.per_km_base),
          perKmRate: Number(d.per_km_rate),
          maxRadiusKm: Number(d.max_radius_km),
          minOrder: Number(d.min_order),
          freeDeliveryFrom: d.free_delivery_from == null ? null : Number(d.free_delivery_from),
          estimatedMinutes: d.estimated_minutes,
          lat: d.restaurant_lat,
          lng: d.restaurant_lng,
          wavesEnabled: Boolean(d.waves_enabled),
        }
      : { ...DEFAULT_DELIVERY_SETTINGS },
    zones: (zonesRes.data || []).map((z) => ({
      id: z.id,
      label: z.label,
      postalCode: z.postal_code,
      fee: Number(z.fee),
      minOrder: z.min_order == null ? null : Number(z.min_order),
      active: z.active,
    })),
    tiers: (tiersRes.data || []).map((t) => ({ id: t.id, upToKm: Number(t.up_to_km), fee: Number(t.fee) })),
    cities: citiesRes.error
      ? []
      : (citiesRes.data || []).map((c) => ({
          code: c.insee_code,
          label: c.label,
          postalCodes: c.postal_codes || "",
          mode: c.mode,
          radiusKm: c.radius_km == null ? null : Number(c.radius_km),
          sector: c.sector || null,
        })),
    citiesAvailable: !citiesRes.error,
    waves: wavesRes.error
      ? []
      : (wavesRes.data || []).map((w) => ({ departTime: w.depart_time, sector: w.sector, capacity: Number(w.capacity), active: w.active })),
    wavesAvailable: !wavesRes.error,
  };
}

// Enregistre tout d'un coup. Les zones/tranches sont mises à jour par id
// (upsert) PUIS celles qui ont disparu de l'écran sont supprimées : si une
// étape échoue, on ne se retrouve jamais sans aucune zone.
export async function saveDeliveryConfig(restaurantId, { settings, zones, tiers, cities = [], citiesAvailable = true, waves = [], wavesAvailable = false }) {
  const { error: sErr } = await supabase.from("delivery_settings").upsert(
    {
      restaurant_id: restaurantId,
      enabled: settings.enabled,
      fee_mode: settings.feeMode,
      flat_fee: settings.flatFee,
      distance_pricing: settings.distancePricing,
      per_km_base: settings.perKmBase,
      per_km_rate: settings.perKmRate,
      max_radius_km: settings.maxRadiusKm,
      min_order: settings.minOrder,
      free_delivery_from: settings.freeDeliveryFrom,
      estimated_minutes: settings.estimatedMinutes,
      restaurant_lat: settings.lat,
      restaurant_lng: settings.lng,
      // Écrit seulement si delivery_waves.sql a été joué (sinon la colonne n'existe pas).
      ...(wavesAvailable ? { waves_enabled: Boolean(settings.wavesEnabled) } : {}),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "restaurant_id" }
  );
  if (sErr) throw sErr;

  async function syncRows(table, rows) {
    if (rows.length > 0) {
      const { error } = await supabase.from(table).upsert(rows, { onConflict: "id" });
      if (error) throw error;
    }
    let del = supabase.from(table).delete().eq("restaurant_id", restaurantId);
    if (rows.length > 0) del = del.not("id", "in", `(${rows.map((r) => r.id).join(",")})`);
    const { error } = await del;
    if (error) throw error;
  }
  await syncRows(
    "delivery_zones",
    zones.map((z) => ({
      id: z.id,
      restaurant_id: restaurantId,
      label: z.label,
      postal_code: z.postalCode,
      fee: z.fee,
      min_order: z.minOrder,
      active: z.active,
    }))
  );
  await syncRows(
    "delivery_fee_tiers",
    tiers.map((t) => ({ id: t.id, restaurant_id: restaurantId, up_to_km: t.upToKm, fee: t.fee }))
  );

  // Villes desservies (clé = code INSEE). Même principe : on enregistre, puis on
  // retire celles qui ont disparu. Ignoré si delivery_cities.sql n'a pas été joué.
  if (citiesAvailable) {
    if (cities.length > 0) {
      const { error } = await supabase.from("delivery_cities").upsert(
        cities.map((c) => ({
          restaurant_id: restaurantId,
          insee_code: c.code,
          label: c.label,
          postal_codes: c.postalCodes || null,
          mode: c.mode,
          radius_km: c.mode === "radius" ? c.radiusKm : null,
          ...(wavesAvailable ? { sector: c.sector || null } : {}),
        })),
        { onConflict: "restaurant_id,insee_code" }
      );
      if (error) throw error;
    }
    let del = supabase.from("delivery_cities").delete().eq("restaurant_id", restaurantId);
    if (cities.length > 0) del = del.not("insee_code", "in", `(${cities.map((c) => `"${c.code}"`).join(",")})`);
    const { error } = await del;
    if (error) throw error;
  }

  // Départs groupés : même principe (enregistrer, puis retirer ceux qui ont disparu).
  if (wavesAvailable) {
    if (waves.length > 0) {
      const { error } = await supabase.from("delivery_waves").upsert(
        waves.map((w) => ({ restaurant_id: restaurantId, depart_time: w.departTime, sector: w.sector, capacity: w.capacity, active: w.active })),
        { onConflict: "restaurant_id,depart_time" }
      );
      if (error) throw error;
    }
    let del = supabase.from("delivery_waves").delete().eq("restaurant_id", restaurantId);
    if (waves.length > 0) del = del.not("depart_time", "in", `(${waves.map((w) => `"${w.departTime}"`).join(",")})`);
    const { error } = await del;
    if (error) throw error;
  }
}

// Utilisé quand une commande bascule vers "à emporter" après coup (édition
// d'une commande déjà passée en "sur place") — même compteur atomique que
// insertOrder, pour ne jamais distribuer deux fois le même numéro.
export async function assignTakeawayNumber() {
  const { data, error } = await supabase.rpc("next_takeaway_number");
  if (error) throw error;
  return data;
}

export async function deleteAllTestOrders() {
  const { error } = await supabase.from("orders").delete().eq("is_test", true);
  if (error) throw error;
}

export async function updateOrder(id, patch) {
  const row = {};
  for (const [key, value] of Object.entries(patch)) {
    row[ORDER_FIELD_TO_COLUMN[key] || key] = value;
  }
  const { error } = await supabase.from("orders").update(row).eq("id", id);
  if (error) throw error;
}

// Ajoute des articles à une commande sur place déjà ouverte, via la fonction
// Postgres sat_append_items (un seul UPDATE atomique — pas de course si la
// serveuse et un client /sat valident au même instant). `newItems` : uniquement
// les lignes ajoutées, déjà au format items[] (avec leur éventuel `source`).
// `reopenKitchen` (booléen calculé par l'appelant via kitchenPendingQty) :
// rouvre le circuit four/finition si la commande l'avait déjà dépassé.
export async function appendItemsToOrder(orderId, { newItems, addedTotal, addedPizzaCount, reopenKitchen, extraTableIds }) {
  const { error } = await supabase.rpc("sat_append_items", {
    p_order_id: orderId,
    p_items: newItems,
    p_added_total: addedTotal ?? 0,
    p_added_pizza_count: addedPizzaCount ?? 0,
    p_reopen_kitchen: !!reopenKitchen,
    p_extra_table_ids: extraTableIds || [],
  });
  if (error) throw error;
}

// Lecture fraîche (pas le cache realtime) de la commande sur place ouverte
// non encaissée qui touche l'une de `tableIds` — utilisée en repli quand une
// insertion concurrente a déclenché l'index d'unicité (deux /sat au même
// instant). Renvoie { id, reservationId } ou null.
export async function fetchOpenDineInOrderForTables(tableIds) {
  const ids = [...new Set(tableIds || [])].filter(Boolean);
  if (!ids.length) return null;
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const { data, error } = await supabase
    .from("orders")
    .select("id, table_ids, reservation_id, service_type, status, paid, scheduled_for")
    .eq("restaurant_id", RESTAURANT_ID)
    .overlaps("table_ids", ids)
    .neq("status", "servie");
  if (error) throw error;
  const hit = (data || []).find(
    (o) =>
      !isTakeawayLike(o.service_type) &&
      !o.paid &&
      (!o.scheduled_for || o.scheduled_for === todayStr)
  );
  return hit ? { id: hit.id, reservationId: hit.reservation_id || null } : null;
}

// À utiliser partout où un bouton fait passer une commande à "servie" (elle
// disparaît alors de tous les écrans équipe) — mémorise le statut/paiement
// juste avant, pour permettre un `restoreOrder` en cas de mauvais bouton.
// `extraPatch` porte les autres champs propres à ce bouton précis (ex.
// `{ paid: true }` pour "Payée et servie").
export async function markOrderServed(order, extraPatch = {}) {
  await updateOrder(order.id, { ...extraPatch, status: "servie", previousStatus: order.status, previousPaid: order.paid });
  // Ne bloque jamais le passage à "servie" (l'action demandée par le clic) :
  // la décrémentation de stock est secondaire, elle se rattrape plus tard si
  // elle échoue (voir decrementStockForOrder, jamais réessayée automatiquement).
  decrementStockForOrder(order).catch((err) => console.error("decrementStockForOrder a échoué", err));
}

// Remet une commande "servie" par erreur exactement où elle en était — seuls
// status/paid sont restaurés car aucun autre champ (items[].served,
// ovenDoneAt, finitionDoneAt, delivered, aperoStatus) n'est jamais modifié
// par le passage à "servie" qu'on annule ici. Efface ensuite l'instantané
// pour ne pas permettre de restaurer deux fois.
export async function restoreOrder(order) {
  const patch = { status: order.previousStatus, paid: order.previousPaid, previousStatus: null, previousPaid: null };
  // Commande déjà envoyée à SumUp puis encaissée : la restaurer la remet « jamais
  // envoyée », sinon le bouton « € Envoyer sur SumUp » reste caché. (Seulement
  // si elle avait été envoyée, pour ne pas toucher la colonne ailleurs.)
  if (order.sentToRegisterAt) patch.sent_to_register_at = null;
  await updateOrder(order.id, patch);
}

export async function deleteOrders(ids) {
  if (!ids.length) return;
  const { error } = await supabase.from("orders").delete().in("id", ids);
  if (error) throw error;
}

// ----------------------------------------------------------------- slots --

function mapSlotRow(row) {
  return { id: row.id, label: row.label, capacity: row.capacity };
}

export function useSlots() {
  const { rows, loading, reload } = useRealtimeTable({ table: "slots", mapRow: mapSlotRow, eq: useRestaurantEq() });
  return { slots: rows, loading, reload };
}

export async function insertSlot({ label, capacity }) {
  const { error } = await supabase.from("slots").upsert({ restaurant_id: RESTAURANT_ID, label, capacity }, { onConflict: "restaurant_id,label" });
  if (error) throw error;
}

export async function updateSlotCapacity(id, capacity) {
  const { error } = await supabase.from("slots").update({ capacity }).eq("id", id);
  if (error) throw error;
}

export async function deleteSlot(id) {
  const { error } = await supabase.from("slots").delete().eq("id", id);
  if (error) throw error;
}

export async function clearAllSlots() {
  const { error } = await supabase.from("slots").delete().neq("label", "__never__");
  if (error) throw error;
}

// Génération en masse (service midi/soir) : crée les créneaux manquants,
// met à jour la capacité de ceux qui existent déjà pour le même horaire.
export async function bulkUpsertSlots(list) {
  if (!list.length) return;
  const { error } = await supabase
    .from("slots")
    .upsert(
      list.map(({ label, capacity }) => ({ restaurant_id: RESTAURANT_ID, label, capacity })),
      { onConflict: "restaurant_id,label" }
    );
  if (error) throw error;
}

// -------------------------------------------------------------- ruptures --

export function useRuptures() {
  const { rows, loading, reload } = useRealtimeTable({ table: "ruptures", mapRow: (r) => r.item_id, eq: useRestaurantEq() });
  return { ruptures: rows, loading, reload };
}

export async function addRupture(itemId) {
  const { error } = await supabase.from("ruptures").upsert({ restaurant_id: RESTAURANT_ID, item_id: itemId });
  if (error) throw error;
}

export async function removeRupture(itemId) {
  const { error } = await supabase.from("ruptures").delete().eq("item_id", itemId);
  if (error) throw error;
}

// ---------------------------------------------------------------- tables --
// Registre des tables physiques du restaurant (Logistique → Tables). Alimente
// le sélecteur de la prise de commande serveuse et le lien client /sat?table=N.

// `number` = code stable encodé dans le QR (/sat?table=N), figé à la création.
// `label` = nom affiché partout, librement renommable par l'équipe.
function mapTableRow(row) {
  return {
    id: row.id,
    number: row.number,
    label: row.label || null,
    active: row.active,
    // Config réservation — colonnes ajoutées par reservations.sql (Phase 3)
    // puis table_config_fields.sql (panneau de config table).
    capacityMin: row.capacity_min ?? 1,
    capacityPreferred: row.capacity_preferred ?? row.capacity_base ?? 2,
    capacityMax: row.capacity_max ?? row.capacity_base ?? 2,
    // Compat : capacityBase = capacité « de référence » = préférée.
    capacityBase: row.capacity_preferred ?? row.capacity_base ?? 2,
    bookableOnline: row.bookable_online ?? true,
    blocked: row.blocked ?? false,
    priorityOrder: row.priority_order ?? null,
    layoutId: row.layout_id || null,
    gridRow: row.grid_row ?? null,
    gridCol: row.grid_col ?? null,
    usuallyCombinedWith: row.usually_combined_with || [],
    combinableWith: row.combinable_with || [],
    nonCombinableWith: row.non_combinable_with || [],
    createdAt: new Date(row.created_at).getTime(),
  };
}

const TABLE_FIELD_TO_COLUMN = {
  label: "label",
  active: "active",
  capacityMin: "capacity_min",
  capacityPreferred: "capacity_preferred",
  capacityMax: "capacity_max",
  bookableOnline: "bookable_online",
  blocked: "blocked",
  priorityOrder: "priority_order",
  layoutId: "layout_id",
  gridRow: "grid_row",
  gridCol: "grid_col",
  usuallyCombinedWith: "usually_combined_with",
  combinableWith: "combinable_with",
  nonCombinableWith: "non_combinable_with",
};

export function useTables() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "tables",
    mapRow: mapTableRow,
    orderColumn: "created_at",
    eq: useRestaurantEq(),
  });
  return { tables: rows, loading, reload };
}

// Mise à jour partielle d'une table (config réservation). N'envoie que les
// colonnes fournies, comme updateOrder.
export async function updateTable(id, patch) {
  const row = {};
  for (const [key, value] of Object.entries(patch)) {
    row[TABLE_FIELD_TO_COLUMN[key] || key] = value;
  }
  const { error } = await supabase.from("tables").update(row).eq("id", id);
  if (error) throw error;
}

// À la création, le nom saisi sert à la fois de code QR (`number`) et de nom
// affiché initial (`label`) — le nom reste ensuite modifiable sans toucher au QR.
export async function addTable(name) {
  const v = String(name).trim();
  const { error } = await supabase.from("tables").insert({ restaurant_id: RESTAURANT_ID, number: v, label: v });
  if (error) throw error;
}

export async function setTableLabel(id, label) {
  const { error } = await supabase.from("tables").update({ label: String(label).trim() || null }).eq("id", id);
  if (error) throw error;
}

export async function setTableActive(id, active) {
  const { error } = await supabase.from("tables").update({ active }).eq("id", id);
  if (error) throw error;
}

// Ordre de priorité de remplissage : réécrit priority_order = 1..N dans l'ordre
// donné (glisser-déposer, valable pour toutes les tables de l'établissement).
export async function reorderTablePriority(orderedIds) {
  await Promise.all(
    (orderedIds || []).map((id, i) =>
      supabase
        .from("tables")
        .update({ priority_order: i + 1 })
        .eq("id", id)
        .then(({ error }) => {
          if (error) throw error;
        })
    )
  );
}

// ---------------------------------------------------------- dessert_stock --

export function useDessertStock() {
  const { rows, loading, reload } = useRealtimeTable({ table: "dessert_stock", mapRow: (r) => r, eq: useRestaurantEq() });
  const dessertStock = Object.fromEntries(rows.map((r) => [r.key, r.qty]));
  return { dessertStock, loading, reload };
}

export async function setDessertStockQty(key, qty) {
  const { error } = await supabase.from("dessert_stock").upsert({ restaurant_id: RESTAURANT_ID, key, qty }, { onConflict: "restaurant_id,key" });
  if (error) throw error;
}

// -------------------------------------------------------- category_order --
// Ordre d'affichage des catégories de menu, distinct pour la vue client et la
// vue équipe. Catalogue partagé (pas de restaurant_id), édité depuis l'espace
// Direction. Renvoie { client: [...clés], staff: [...clés] } — [] si non
// configuré (OrderScreen retombe alors sur l'ordre naturel de CATEGORIES).

export function useCategoryOrder() {
  const { rows, loading, reload } = useRealtimeTable({ table: "category_order", mapRow: (r) => ({ scope: r.scope, keys: r.keys || [] }) });
  const byScope = Object.fromEntries(rows.map((r) => [r.scope, r.keys]));
  return { categoryOrder: { client: byScope.client || [], staff: byScope.staff || [] }, loading, reload };
}

export async function setCategoryOrder(scope, keys) {
  const { error } = await supabase
    .from("category_order")
    .upsert({ scope, keys, updated_at: new Date().toISOString() }, { onConflict: "scope" });
  if (error) throw error;
}

// ------------------------------------------------------- menu_categories --
// Catégories de menu gérées depuis Direction → Catégories (créer, activer /
// désactiver). Catalogue partagé. `allCategories` = toutes (actives ou non, pour
// les écrans d'administration) ; `categories` = seulement les actives (écrans de
// commande). Tant que la table est vide/absente, ce sont les 10 catégories
// d'origine de lib/menu.js — voir lib/menuCategories.js.
// Voir supabase/migrations_manual/menu_categories.sql.

function mapMenuCategoryRow(row) {
  return { key: row.key, label: row.label, emoji: row.emoji || "🏷️", active: row.active ?? true, sortOrder: row.sort_order ?? 0 };
}

export function useMenuCategories() {
  const { rows, loading, reload } = useRealtimeTable({ table: "menu_categories", mapRow: mapMenuCategoryRow, orderColumn: "sort_order" });
  const allCategories = useMemo(() => buildCategoryList(rows), [rows]);
  const categories = useMemo(() => allCategories.filter((c) => c.active), [allCategories]);
  return { allCategories, categories, loading, reload };
}

// Crée ou met à jour une catégorie (upsert : fonctionne aussi pour une
// catégorie d'origine pas encore présente en base).
export async function saveMenuCategory({ key, label, emoji, active, sortOrder }) {
  const { error } = await supabase
    .from("menu_categories")
    .upsert({ key, label, emoji: emoji || "🏷️", active: active ?? true, sort_order: sortOrder ?? 0 }, { onConflict: "key" });
  if (error) throw error;
}

export async function deleteMenuCategory(key) {
  const { error } = await supabase.from("menu_categories").delete().eq("key", key);
  if (error) throw error;
}

// -------------------------------------------- sous-catégories de produits --
// menu_option_groups (une sous-catégorie) / menu_options (ses options) /
// menu_item_option_groups (rattachement à un produit, avec nb de choix +
// obligatoire). Catalogue partagé, éditable depuis l'admin Menu (Direction).
// Tables absentes → forItem() retombe sur les groupes statiques de lib/menu.js
// (legacyOptionGroupsForItem) pour les glaces / sirops historiques.

export function useOptionGroups() {
  const g = useRealtimeTable({
    table: "menu_option_groups",
    mapRow: (r) => ({ id: r.id, name: r.name, sortOrder: r.sort_order }),
  });
  const o = useRealtimeTable({
    table: "menu_options",
    mapRow: (r) => ({ id: r.id, groupId: r.group_id, name: r.name, sortOrder: r.sort_order }),
  });
  const l = useRealtimeTable({
    table: "menu_item_option_groups",
    mapRow: (r) => ({
      id: r.id,
      menuItemId: r.menu_item_id,
      groupId: r.group_id,
      choices: r.choices,
      required: r.required,
      sortOrder: r.sort_order,
    }),
  });

  const bySort = (a, b) => a.sortOrder - b.sortOrder || (a.name || "").localeCompare(b.name || "");
  const optionsByGroup = {};
  [...o.rows].sort(bySort).forEach((x) => {
    (optionsByGroup[x.groupId] = optionsByGroup[x.groupId] || []).push(x);
  });
  const groups = [...g.rows].sort(bySort).map((x) => ({ ...x, options: optionsByGroup[x.id] || [] }));
  const groupsById = Object.fromEntries(groups.map((x) => [x.id, x]));
  const links = l.rows;

  // Sous-catégories rattachées à un produit, triées, avec le nombre de choix +
  // « obligatoire » propres au rattachement. `includeLegacy` (défaut) autorise
  // le repli statique tant que la migration n'est pas jouée.
  function forItem(item, includeLegacy = true) {
    const itemId = typeof item === "string" ? item : item?.id;
    const real = [...links]
      .filter((x) => x.menuItemId === itemId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((x) => {
        const grp = groupsById[x.groupId];
        return grp ? { ...grp, choices: x.choices, required: x.required, linkId: x.id } : null;
      })
      .filter(Boolean);
    if (real.length || !includeLegacy) return real;
    return typeof item === "object" && item ? legacyOptionGroupsForItem(item) : [];
  }

  return {
    groups,
    links,
    forItem,
    loading: g.loading || o.loading || l.loading,
    reload: () => {
      g.reload();
      o.reload();
      l.reload();
    },
  };
}

export async function addOptionGroup(name) {
  const { data, error } = await supabase.from("menu_option_groups").insert({ name: String(name).trim() }).select("id").single();
  if (error) throw error;
  return data.id;
}

export async function renameOptionGroup(id, name) {
  const { error } = await supabase.from("menu_option_groups").update({ name: String(name).trim() }).eq("id", id);
  if (error) throw error;
}

export async function deleteOptionGroup(id) {
  const { error } = await supabase.from("menu_option_groups").delete().eq("id", id);
  if (error) throw error;
}

export async function addOption(groupId, name) {
  const { error } = await supabase.from("menu_options").insert({ group_id: groupId, name: String(name).trim(), sort_order: 999 });
  if (error) throw error;
}

export async function removeOption(optionId) {
  const { error } = await supabase.from("menu_options").delete().eq("id", optionId);
  if (error) throw error;
}

export async function linkOptionGroup(menuItemId, groupId, { choices = 1, required = true } = {}) {
  const { error } = await supabase
    .from("menu_item_option_groups")
    .insert({ menu_item_id: menuItemId, group_id: groupId, choices, required, sort_order: 999 });
  if (error) throw error;
}

export async function updateOptionGroupLink(linkId, patch) {
  const row = {};
  if (patch.choices != null) row.choices = patch.choices;
  if (patch.required != null) row.required = patch.required;
  const { error } = await supabase.from("menu_item_option_groups").update(row).eq("id", linkId);
  if (error) throw error;
}

export async function unlinkOptionGroup(linkId) {
  const { error } = await supabase.from("menu_item_option_groups").delete().eq("id", linkId);
  if (error) throw error;
}

// ------------------------------------------------------------- menu_items --
// Le menu complet (produits d'origine + produits ajoutés) — tout est
// éditable depuis Logistique → Menu, plus de distinction "de base"/"ajouté".

function mapMenuItemRow(row) {
  return {
    id: row.id,
    name: row.name,
    price: Number(row.price),
    cat: row.cat,
    ingredients: row.ingredients || undefined,
    photoUrl: row.photo_url || null,
    dineInOnly: row.dine_in_only || false,
    takeawayOnly: row.takeaway_only || false,
    staffOnly: row.staff_only || false,
    featured: row.featured || false,
    // "midi" | "soir" | null (null = disponible à tous les services).
    serviceRestriction: row.service_restriction || null,
  };
}

export function useMenu() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "menu_items",
    mapRow: mapMenuItemRow,
    orderColumn: "name",
  });
  return { menuItems: rows, loading, reload };
}

export async function insertMenuItem({ id, name, price, cat, ingredients, photoUrl, dineInOnly, takeawayOnly, staffOnly, featured, serviceRestriction }) {
  const { error } = await supabase.from("menu_items").insert({
    id,
    name,
    price,
    cat,
    ingredients: ingredients ?? null,
    photo_url: photoUrl ?? null,
    dine_in_only: dineInOnly ?? false,
    takeaway_only: takeawayOnly ?? false,
    staff_only: staffOnly ?? false,
    featured: featured ?? false,
    service_restriction: serviceRestriction ?? null,
  });
  if (error) throw error;
}

export async function updateMenuItem(id, { name, price, cat, ingredients, photoUrl, dineInOnly, takeawayOnly, staffOnly, featured, serviceRestriction }) {
  const row = {};
  if (name !== undefined) row.name = name;
  if (price !== undefined) row.price = price;
  if (cat !== undefined) row.cat = cat;
  if (ingredients !== undefined) row.ingredients = ingredients;
  if (photoUrl !== undefined) row.photo_url = photoUrl;
  if (dineInOnly !== undefined) row.dine_in_only = dineInOnly;
  if (takeawayOnly !== undefined) row.takeaway_only = takeawayOnly;
  if (staffOnly !== undefined) row.staff_only = staffOnly;
  if (featured !== undefined) row.featured = featured;
  if (serviceRestriction !== undefined) row.service_restriction = serviceRestriction;
  const { error } = await supabase.from("menu_items").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteMenuItem(id) {
  const { error } = await supabase.from("menu_items").delete().eq("id", id);
  if (error) throw error;
}

// Upload d'une photo produit vers le bucket public "menu-photos", renvoie son URL publique.
export async function uploadMenuPhoto(file) {
  const ext = file.type === "image/png" ? "png" : (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage.from("menu-photos").upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || undefined,
  });
  if (error) throw error;
  const { data } = supabase.storage.from("menu-photos").getPublicUrl(path);
  return data.publicUrl;
}

// --------------------------------------------------------------- formulas --
// Formules (ex. « La Formule Casa » 20 € = pizza + dessert + soda), éditées
// depuis Direction → Formules. Catalogue partagé entre les restaurants
// (restaurantIds vide = tous) ; la logique de disponibilité est pure, dans
// lib/formulas.js. Voir supabase/migrations_manual/formulas.sql.

function mapFormulaRow(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    price: Number(row.price),
    dineIn: row.dine_in ?? true,
    takeaway: row.takeaway ?? true,
    restaurantIds: row.restaurant_ids || [],
    serviceSlots: row.service_slots || [],
    // [{ id, label, items: [{ itemId, supplement }] }]
    slots: Array.isArray(row.slots) ? row.slots : [],
    active: row.active ?? true,
    sortOrder: row.sort_order ?? 0,
  };
}

export function useFormulas() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "formulas",
    mapRow: mapFormulaRow,
    orderColumn: "sort_order",
  });
  return { formulas: rows, loading, reload };
}

function formulaToRow(f) {
  const row = {};
  if (f.name !== undefined) row.name = f.name;
  if (f.description !== undefined) row.description = f.description || null;
  if (f.price !== undefined) row.price = f.price;
  if (f.dineIn !== undefined) row.dine_in = f.dineIn;
  if (f.takeaway !== undefined) row.takeaway = f.takeaway;
  if (f.restaurantIds !== undefined) row.restaurant_ids = f.restaurantIds;
  if (f.serviceSlots !== undefined) row.service_slots = f.serviceSlots;
  if (f.slots !== undefined) row.slots = f.slots;
  if (f.active !== undefined) row.active = f.active;
  if (f.sortOrder !== undefined) row.sort_order = f.sortOrder;
  return row;
}

export async function insertFormula(formula) {
  const { error } = await supabase.from("formulas").insert(formulaToRow(formula));
  if (error) throw error;
}

export async function updateFormula(id, patch) {
  const { error } = await supabase.from("formulas").update(formulaToRow(patch)).eq("id", id);
  if (error) throw error;
}

export async function deleteFormula(id) {
  const { error } = await supabase.from("formulas").delete().eq("id", id);
  if (error) throw error;
}

// Formules proposées MAINTENANT dans ce contexte (restaurant de ce déploiement,
// ou restaurant ouvert depuis Direction ; sur place ou à emporter ; jour +
// service midi/soir courants). Recalculé chaque minute.
export function useAvailableFormulas({ isTakeaway }) {
  const { formulas } = useFormulas();
  const filter = useRestaurantFilter();
  const restaurantId = filter || RESTAURANT_ID;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  return useMemo(
    () => formulas.filter((f) => isFormulaAvailable(f, { restaurantId, isTakeaway, date: now })),
    [formulas, restaurantId, isTakeaway, now]
  );
}

// -------------------------------------------------------------- campaigns --
// Campagnes affichées au client du click & collect juste avant qu'il passe sa
// commande (ex. vente de panettone), éditées depuis Direction → Campagnes.
// Catalogue partagé entre les restaurants (restaurantIds vide = tous) ; la
// logique d'affichage est pure, dans lib/campaigns.js. Voir
// supabase/migrations_manual/campaigns.sql.

function mapCampaignRow(row) {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    description: row.description || "",
    imageUrl: row.image_url || null,
    // Produits du menu proposés par « Je réserve » ; [] = annonce seule. Les
    // campagnes créées avant la liste n'ont que l'ancienne colonne menu_item_id.
    menuItemIds: row.menu_item_ids?.length ? row.menu_item_ids : row.menu_item_id ? [row.menu_item_id] : [],
    reserveLabel: row.reserve_label || "Je réserve le mien avec ma commande",
    skipLabel: row.skip_label || "Passer à la commande",
    restaurantIds: row.restaurant_ids || [],
    // "YYYY-MM-DD" ou null (= sans limite de ce côté).
    startDate: row.start_date || null,
    endDate: row.end_date || null,
    active: row.active ?? true,
    sortOrder: row.sort_order ?? 0,
  };
}

export function useCampaigns() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "campaigns",
    mapRow: mapCampaignRow,
    orderColumn: "sort_order",
  });
  return { campaigns: rows, loading, reload };
}

function campaignToRow(c) {
  const row = {};
  if (c.name !== undefined) row.name = c.name;
  if (c.title !== undefined) row.title = c.title;
  if (c.description !== undefined) row.description = c.description || null;
  if (c.imageUrl !== undefined) row.image_url = c.imageUrl || null;
  if (c.menuItemIds !== undefined) {
    row.menu_item_ids = c.menuItemIds;
    row.menu_item_id = c.menuItemIds[0] || null; // ancienne colonne, gardée cohérente
  }
  if (c.reserveLabel !== undefined) row.reserve_label = c.reserveLabel;
  if (c.skipLabel !== undefined) row.skip_label = c.skipLabel;
  if (c.restaurantIds !== undefined) row.restaurant_ids = c.restaurantIds;
  if (c.startDate !== undefined) row.start_date = c.startDate || null;
  if (c.endDate !== undefined) row.end_date = c.endDate || null;
  if (c.active !== undefined) row.active = c.active;
  if (c.sortOrder !== undefined) row.sort_order = c.sortOrder;
  return row;
}

export async function insertCampaign(campaign) {
  const { error } = await supabase.from("campaigns").insert(campaignToRow(campaign));
  if (error) throw error;
}

export async function updateCampaign(id, patch) {
  const { error } = await supabase.from("campaigns").update(campaignToRow(patch)).eq("id", id);
  if (error) throw error;
}

export async function deleteCampaign(id) {
  const { error } = await supabase.from("campaigns").delete().eq("id", id);
  if (error) throw error;
}

// ------------------------------------------------------------ room_layouts --
// Plans de salle quadrillés du module Réservation (remplace l'ancien
// table_plan). Unité de base = une table (70 cm) : une case = une table.
// `cells` = tableau 2D de codes empty/S/P/T/D/W, ou d'objets demi-case
// { s, a, b } (voir lib/reservation/grid.js). Plusieurs plans par restaurant.

function mapRoomLayoutRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    active: row.active ?? true, // zone ouverte / fermée (interrupteur rapide)
    gridRows: row.grid_rows,
    gridCols: row.grid_cols,
    cellSizeCm: row.cell_size_cm || 70,
    cells: Array.isArray(row.cells) ? row.cells : [],
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
  };
}

export function useRoomLayouts() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "room_layouts",
    mapRow: mapRoomLayoutRow,
    orderColumn: "name",
    eq: useRestaurantEq(),
  });
  return { layouts: rows, loading, reload };
}

export async function createRoomLayout(name, { gridRows = 10, gridCols = 10, cells } = {}) {
  const grid = cells || Array.from({ length: gridRows }, () => Array.from({ length: gridCols }, () => "empty"));
  const { data, error } = await supabase
    .from("room_layouts")
    .insert({ restaurant_id: RESTAURANT_ID, name: String(name).trim(), grid_rows: gridRows, grid_cols: gridCols, cell_size_cm: 70, cells: grid })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export async function saveRoomLayout(id, { gridRows, gridCols, cells }) {
  const { error } = await supabase
    .from("room_layouts")
    .update({ grid_rows: gridRows, grid_cols: gridCols, cells, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function renameRoomLayout(id, name) {
  const { error } = await supabase.from("room_layouts").update({ name: String(name).trim() }).eq("id", id);
  if (error) throw error;
}

// Ouvrir / fermer une zone (plan de salle) — interrupteur rapide.
export async function setRoomLayoutActive(id, active) {
  const { error } = await supabase.from("room_layouts").update({ active }).eq("id", id);
  if (error) throw error;
}

export async function deleteRoomLayout(id) {
  const { error } = await supabase.from("room_layouts").delete().eq("id", id);
  if (error) throw error;
}

// -------------------------------------------------- circulation_constraints --
// Contraintes de circulation d'un plan : un chemin de largeur mini doit
// toujours relier endpoint_a à endpoint_b, quelles que soient les tables
// placées (le moteur de contraintes, lib/reservation/constraints.js, en fait
// la vérification). priority : obligatoire / fortement_recommande / preferable.

function mapCirculationConstraintRow(row) {
  return {
    id: row.id,
    layoutId: row.layout_id || null,
    name: row.name,
    endpointA: row.endpoint_a || { row: 0, col: 0 },
    endpointB: row.endpoint_b || { row: 0, col: 0 },
    minWidthCells: row.min_width_cells ?? 1,
    priority: row.priority || "obligatoire",
  };
}

export function useCirculationConstraints() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "circulation_constraints",
    mapRow: mapCirculationConstraintRow,
    eq: useRestaurantEq(),
  });
  return { constraints: rows, loading, reload };
}

export async function createCirculationConstraint({ layoutId, name, endpointA, endpointB, minWidthCells = 2, priority = "obligatoire" }) {
  const { error } = await supabase.from("circulation_constraints").insert({
    restaurant_id: RESTAURANT_ID,
    layout_id: layoutId,
    name: String(name).trim(),
    endpoint_a: endpointA,
    endpoint_b: endpointB,
    min_width_cells: minWidthCells,
    priority,
  });
  if (error) throw error;
}

export async function updateCirculationConstraint(id, patch) {
  const row = {};
  if (patch.name != null) row.name = String(patch.name).trim();
  if (patch.endpointA != null) row.endpoint_a = patch.endpointA;
  if (patch.endpointB != null) row.endpoint_b = patch.endpointB;
  if (patch.minWidthCells != null) row.min_width_cells = patch.minWidthCells;
  if (patch.priority != null) row.priority = patch.priority;
  const { error } = await supabase.from("circulation_constraints").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteCirculationConstraint(id) {
  const { error } = await supabase.from("circulation_constraints").delete().eq("id", id);
  if (error) throw error;
}

// ---------------------------------------- services de réservation (Phase 5) --
// service_templates : services habituels (1er, 2e…). service_overrides :
// ajustements pour une date. reservation_settings : bornes de la journée.
// Heures Postgres renvoyées "HH:MM:SS" — normalisées en "HH:MM".

const hhmm = (t) => (t ? String(t).slice(0, 5) : t);

function mapServiceTemplateRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    serviceNumber: row.service_number,
    label: row.label || null,
    startTime: hhmm(row.default_start_time),
    endTime: hhmm(row.default_end_time),
    maxCovers: row.max_covers ?? null,
    // Couverts max par zone (= par room_layouts) : { "<layout_id>": n }.
    // {} = pas de découpage → on retombe sur maxCovers.
    maxCoversByLayout: row.max_covers_by_layout || {},
    activeByDefault: row.active_by_default,
    // Jours de semaine actifs (0 = dimanche … 6 = samedi). null si la colonne
    // n'existe pas encore → servicesForDate retombe sur activeByDefault.
    activeWeekdays: row.active_weekdays || null,
  };
}

// Somme des couverts d'une carte par zone (ignore les valeurs vides / <= 0).
function sumCoversByLayout(byLayout) {
  return Object.values(byLayout || {}).reduce((s, v) => s + (Number(v) > 0 ? Number(v) : 0), 0);
}

export function useServiceTemplates() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "service_templates",
    mapRow: mapServiceTemplateRow,
    orderColumn: "service_number",
    eq: useRestaurantEq(),
  });
  return { serviceTemplates: rows, loading, reload };
}

export async function createServiceTemplate({ serviceNumber, label, startTime, endTime, maxCovers = null, activeByDefault = true, activeWeekdays, restaurantId }) {
  const weekdays = activeWeekdays ?? (activeByDefault ? [0, 1, 2, 3, 4, 5, 6] : []);
  const { error } = await supabase.from("service_templates").insert({
    restaurant_id: restaurantId || RESTAURANT_ID,
    service_number: serviceNumber,
    label: label || null,
    default_start_time: startTime,
    default_end_time: endTime,
    max_covers: maxCovers,
    active_by_default: weekdays.length > 0,
    active_weekdays: weekdays,
  });
  if (error) throw error;
}

export async function updateServiceTemplate(id, patch) {
  const row = {};
  if (patch.label !== undefined) row.label = patch.label || null;
  if (patch.startTime != null) row.default_start_time = patch.startTime;
  if (patch.endTime != null) row.default_end_time = patch.endTime;
  if (patch.maxCovers !== undefined) row.max_covers = patch.maxCovers;
  if (patch.maxCoversByLayout !== undefined) {
    row.max_covers_by_layout = patch.maxCoversByLayout || {};
    row.max_covers = sumCoversByLayout(row.max_covers_by_layout) || null; // total = somme des zones
  }
  if (patch.activeByDefault != null) row.active_by_default = patch.activeByDefault;
  if (patch.activeWeekdays != null) {
    row.active_weekdays = patch.activeWeekdays;
    row.active_by_default = patch.activeWeekdays.length > 0; // repli cohérent
  }
  const { error } = await supabase.from("service_templates").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteServiceTemplate(id) {
  const { error } = await supabase.from("service_templates").delete().eq("id", id);
  if (error) throw error;
}

function mapServiceOverrideRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    date: row.date,
    serviceNumber: row.service_number,
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    maxCovers: row.max_covers ?? null,
    maxCoversByLayout: row.max_covers_by_layout || {},
    isActive: row.is_active,
    autoGenerated: row.auto_generated,
  };
}

export function useServiceOverrides() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "service_overrides",
    mapRow: mapServiceOverrideRow,
    orderColumn: "date",
    eq: useRestaurantEq(),
  });
  return { serviceOverrides: rows, loading, reload };
}

export async function upsertServiceOverride({ date, serviceNumber, startTime, endTime, maxCovers = null, maxCoversByLayout, isActive = true, autoGenerated = false, restaurantId }) {
  const byLayout = maxCoversByLayout || {};
  const row = {
    restaurant_id: restaurantId || RESTAURANT_ID,
    date,
    service_number: serviceNumber,
    start_time: startTime,
    end_time: endTime,
    is_active: isActive,
    auto_generated: autoGenerated,
    max_covers_by_layout: byLayout,
    // total = somme des zones si un découpage est fourni, sinon la valeur plate.
    max_covers: Object.keys(byLayout).length ? sumCoversByLayout(byLayout) || null : maxCovers,
  };
  const { error } = await supabase.from("service_overrides").upsert(row, { onConflict: "restaurant_id,date,service_number" });
  if (error) throw error;
}

export async function deleteServiceOverride(id) {
  const { error } = await supabase.from("service_overrides").delete().eq("id", id);
  if (error) throw error;
}

export async function deleteServiceOverridesForDate(date, restaurantId) {
  const { error } = await supabase.from("service_overrides").delete().eq("restaurant_id", restaurantId || RESTAURANT_ID).eq("date", date);
  if (error) throw error;
}

// service_exceptions : planning annuel des fermetures / ré-ouvertures. Plage
// [dateStart, dateEnd] inclusive. serviceNumber null = toute la pizzeria.
// mode 'off' = ferme, 'on' = ré-ouverture exceptionnelle.
function mapServiceExceptionRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    dateStart: row.date_start,
    dateEnd: row.date_end,
    serviceNumber: row.service_number ?? null,
    mode: row.mode,
    label: row.label || null,
  };
}

export function useServiceExceptions() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "service_exceptions",
    mapRow: mapServiceExceptionRow,
    orderColumn: "date_start",
    eq: useRestaurantEq(),
  });
  return { serviceExceptions: rows, loading, reload };
}

export async function createServiceException({ dateStart, dateEnd, serviceNumber = null, mode = "off", label = null, restaurantId }) {
  const { error } = await supabase.from("service_exceptions").insert({
    restaurant_id: restaurantId || RESTAURANT_ID,
    date_start: dateStart,
    date_end: dateEnd,
    service_number: serviceNumber,
    mode,
    label: label || null,
  });
  if (error) throw error;
}

export async function updateServiceException(id, patch) {
  const row = {};
  if (patch.dateStart != null) row.date_start = patch.dateStart;
  if (patch.dateEnd != null) row.date_end = patch.dateEnd;
  if (patch.serviceNumber !== undefined) row.service_number = patch.serviceNumber;
  if (patch.mode != null) row.mode = patch.mode;
  if (patch.label !== undefined) row.label = patch.label || null;
  const { error } = await supabase.from("service_exceptions").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteServiceException(id) {
  const { error } = await supabase.from("service_exceptions").delete().eq("id", id);
  if (error) throw error;
}

// online_booking_closures : services dont la RÉSERVATION EN LIGNE (/reserver)
// est bloquée pour une date. Le service reste actif côté équipe — voir
// supabase/migrations_manual/online_booking_closures.sql (trigger de contrôle
// côté base inclus). Une ligne = un service bloqué pour une date, avec une
// copie de ses horaires.
function mapOnlineBookingClosureRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    date: row.date,
    serviceNumber: row.service_number,
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    // null = service bloqué ; nombre = plafond de couverts réservés au-delà duquel
    // la réservation en ligne se ferme.
    maxCovers: row.max_covers ?? null,
  };
}

export function useOnlineBookingClosures() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "online_booking_closures",
    mapRow: mapOnlineBookingClosureRow,
    orderColumn: "date",
    eq: useRestaurantEq(),
  });
  return { onlineBookingClosures: rows, loading, reload };
}

// Bloque (closed = true) ou rouvre (closed = false) la réservation en ligne
// d'un service pour une date. `service` = service résolu (servicesForDate) :
// on en copie le numéro et les horaires.
export async function setOnlineBookingClosed({ date, service, closed, maxCovers = null, restaurantId }) {
  const rid = restaurantId || RESTAURANT_ID;
  if (closed) {
    const { error } = await supabase.from("online_booking_closures").upsert(
      {
        restaurant_id: rid,
        date,
        service_number: service.serviceNumber,
        start_time: service.startTime,
        end_time: service.endTime,
        max_covers: maxCovers,
      },
      { onConflict: "restaurant_id,date,service_number" }
    );
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from("online_booking_closures")
      .delete()
      .eq("restaurant_id", rid)
      .eq("date", date)
      .eq("service_number", service.serviceNumber);
    if (error) throw error;
  }
}

// ---------------------------------------------------------- takeaway_hours --
// Horaires d'ouverture du click & collect par jour de semaine — distinct des
// "services" de réservation (fenêtres de réservation, plus étroites), voir
// supabase/migrations_manual/takeaway_hours.sql. Une ligne par jour de
// semaine (0=dimanche…6=samedi), seedée à la création du restaurant ; les
// champs midi/soir sont indépendamment nullable (pas de service ce jour-là
// dans ce créneau).

function mapTakeawayHoursRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    weekday: row.weekday,
    midiOpen: hhmm(row.midi_open),
    midiClose: hhmm(row.midi_close),
    soirOpen: hhmm(row.soir_open),
    soirClose: hhmm(row.soir_close),
  };
}

export function useTakeawayHours() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "takeaway_hours",
    mapRow: mapTakeawayHoursRow,
    orderColumn: "weekday",
    eq: useRestaurantEq(),
  });
  return { takeawayHours: rows, loading, reload };
}

export async function updateTakeawayHours(weekday, patch, restaurantId) {
  const row = {};
  if ("midiOpen" in patch) row.midi_open = patch.midiOpen || null;
  if ("midiClose" in patch) row.midi_close = patch.midiClose || null;
  if ("soirOpen" in patch) row.soir_open = patch.soirOpen || null;
  if ("soirClose" in patch) row.soir_close = patch.soirClose || null;
  const { error } = await supabase.from("takeaway_hours").update(row).eq("restaurant_id", restaurantId || RESTAURANT_ID).eq("weekday", weekday);
  if (error) throw error;
}

// Groupes de service ("midi" / "soir") actuellement OUVERTS pour ce
// restaurant, d'après les services de réservation configurés (écran
// Réservations > Services — horaires, jours de fermeture, exceptions).
// Sert à restreindre un produit du menu à un service (menu_items.
// service_restriction) dans les écrans de prise de commande. Recalculé
// chaque minute. Même coupure « midi/soir » que la formule (PANUZZO_CUTOFF_HOUR).
export function useActiveMenuServiceGroups() {
  const { serviceTemplates } = useServiceTemplates();
  const { serviceOverrides } = useServiceOverrides();
  const { serviceExceptions } = useServiceExceptions();
  const [nowMin, setNowMin] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    }, 60000);
    return () => clearInterval(id);
  }, []);
  return useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const services = servicesForDate(today, serviceTemplates, serviceOverrides, serviceExceptions);
    return activeServiceGroups(services, nowMin, PANUZZO_CUTOFF_HOUR * 60);
  }, [serviceTemplates, serviceOverrides, serviceExceptions, nowMin]);
}

function mapReservationSettingsRow(row) {
  return {
    earliestServiceTime: hhmm(row.earliest_service_time),
    latestServiceTime: hhmm(row.latest_service_time),
    safetyMarginMinutes: row.safety_margin_minutes,
    slotGranularityMinutes: row.slot_granularity_minutes,
    // Délai minimum entre « maintenant » et le 1er créneau réservable en ligne.
    bookingLeadMinutes: row.booking_lead_minutes ?? 30,
    onlineBookingEnabled: row.online_booking_enabled,
    // Durée d'occupation estimée par taille de groupe — voir
    // estimateDurationMin() dans lib/reservation/slots.js. Calée après un
    // service réel (phase 9), anciennes constantes en valeur par défaut.
    durationMin1To2: row.duration_min_1_2 ?? 75,
    durationMin3To4: row.duration_min_3_4 ?? 90,
    durationMin5To6: row.duration_min_5_6 ?? 105,
    durationMinExtraPerPerson: row.duration_min_extra_per_person ?? 10,
  };
}

const RESERVATION_SETTINGS_DEFAULT = {
  earliestServiceTime: "12:00",
  latestServiceTime: "22:30",
  safetyMarginMinutes: 15,
  slotGranularityMinutes: 15,
  bookingLeadMinutes: 30,
  onlineBookingEnabled: false,
  durationMin1To2: 75,
  durationMin3To4: 90,
  durationMin5To6: 105,
  durationMinExtraPerPerson: 10,
};

export function useReservationSettings() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "reservation_settings",
    mapRow: mapReservationSettingsRow,
    eq: useRestaurantEq(),
  });
  return { settings: rows[0] || RESERVATION_SETTINGS_DEFAULT, loading, reload };
}

export async function updateReservationSettings(patch, restaurantId) {
  const row = {};
  if (patch.earliestServiceTime != null) row.earliest_service_time = patch.earliestServiceTime;
  if (patch.latestServiceTime != null) row.latest_service_time = patch.latestServiceTime;
  if (patch.safetyMarginMinutes != null) row.safety_margin_minutes = patch.safetyMarginMinutes;
  if (patch.slotGranularityMinutes != null) row.slot_granularity_minutes = patch.slotGranularityMinutes;
  if (patch.bookingLeadMinutes != null) row.booking_lead_minutes = patch.bookingLeadMinutes;
  if (patch.onlineBookingEnabled != null) row.online_booking_enabled = patch.onlineBookingEnabled;
  if (patch.durationMin1To2 != null) row.duration_min_1_2 = patch.durationMin1To2;
  if (patch.durationMin3To4 != null) row.duration_min_3_4 = patch.durationMin3To4;
  if (patch.durationMin5To6 != null) row.duration_min_5_6 = patch.durationMin5To6;
  if (patch.durationMinExtraPerPerson != null) row.duration_min_extra_per_person = patch.durationMinExtraPerPerson;
  const { error } = await supabase.from("reservation_settings").upsert(
    { restaurant_id: restaurantId || RESTAURANT_ID, ...row },
    { onConflict: "restaurant_id" }
  );
  if (error) throw error;
}

// ---------------------------------------------------------- reservations --
// requested_at : stocké en « heure murale » via buildRequestedAtISO
// (lib/reservation/slots.js) — on relit toujours le HH:MM littéral, jamais de
// calcul de fuseau.

function mapReservationRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    customerName: row.customer_name || null,
    customerPhone: row.customer_phone || null,
    partySize: row.party_size,
    requestedAt: row.requested_at,
    estimatedDurationMinutes: row.estimated_duration_minutes,
    status: row.status,
    arrivedAt: row.arrived_at,
    departedAt: row.departed_at,
    note: row.note || null,
    source: row.source,
    preferredLayoutId: row.preferred_layout_id || null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export function useReservations() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "reservations",
    mapRow: mapReservationRow,
    orderColumn: "requested_at",
    eq: useRestaurantEq(),
  });
  return { reservations: rows, loading, reload };
}

export async function createReservation({
  customerName,
  customerPhone,
  partySize,
  requestedAt,
  estimatedDurationMinutes,
  source = "client",
  note = null,
  preferredLayoutId = null,
  status = "confirmed",
  arrivedAt = null,
}) {
  const { data, error } = await supabase
    .from("reservations")
    .insert({
      restaurant_id: RESTAURANT_ID,
      customer_name: customerName || null,
      customer_phone: customerPhone || null,
      party_size: partySize,
      requested_at: requestedAt,
      estimated_duration_minutes: estimatedDurationMinutes,
      status,
      source,
      note,
      preferred_layout_id: preferredLayoutId || null,
      ...(arrivedAt ? { arrived_at: arrivedAt } : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

const RESERVATION_FIELD_TO_COLUMN = {
  customerName: "customer_name",
  customerPhone: "customer_phone",
  partySize: "party_size",
  requestedAt: "requested_at",
  estimatedDurationMinutes: "estimated_duration_minutes",
  status: "status",
  arrivedAt: "arrived_at",
  departedAt: "departed_at",
  note: "note",
  preferredLayoutId: "preferred_layout_id",
};

export async function updateReservation(id, patch) {
  const row = {};
  for (const [k, v] of Object.entries(patch)) row[RESERVATION_FIELD_TO_COLUMN[k] || k] = v;
  const { error } = await supabase.from("reservations").update(row).eq("id", id);
  if (error) throw error;
}

// Suppression définitive (pas un « Annuler » — statut conservé, juste hors
// vue) : client qui appelle en plein service pour décommander, croix rapide
// sur la carte, comme la suppression d'une commande. reservation_table_
// assignments suit en cascade (FK on delete cascade) ; une commande déjà
// liée (orders.reservation_id) est juste déliée (on delete set null).
export async function deleteReservation(id) {
  const { error } = await supabase.from("reservations").delete().eq("id", id);
  if (error) throw error;
}

// -------------------------------------------- reservation_table_assignments --
// Affectation table(s) <-> réservation. Écrite uniquement quand l'équipe FORCE
// une affectation depuis le board (assigned_manually = true) ; sinon
// l'affectation est calculée à la volée par le moteur.

export function useReservationTableAssignments() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "reservation_table_assignments",
    mapRow: (r) => ({ reservationId: r.reservation_id, tableId: r.table_id, manual: r.assigned_manually }),
    eq: useRestaurantEq(),
  });
  return { assignments: rows, loading, reload };
}

export async function setReservationTables(reservationId, tableIds, { manual = true } = {}) {
  const { error: delErr } = await supabase.from("reservation_table_assignments").delete().eq("reservation_id", reservationId);
  if (delErr) throw delErr;
  if (tableIds && tableIds.length) {
    const rows = tableIds.map((tid) => ({ reservation_id: reservationId, table_id: tid, restaurant_id: RESTAURANT_ID, assigned_manually: manual }));
    const { error } = await supabase.from("reservation_table_assignments").insert(rows);
    if (error) throw error;
  }
}

// Persiste le plan du solveur dans reservation_table_assignments avec
// assigned_manually = false, pour que la table d'une réservation soit connue
// hors du board (rapprochement commande ↔ réservation). Diff : n'écrit que ce
// qui change. `pairs` = [{ reservationId, tableIds }] ; les réservations
// forcées à la main (manualReservationIds) sont laissées telles quelles.
export async function syncAutoReservationTables(pairs, { manualReservationIds = [] } = {}) {
  const manual = new Set(manualReservationIds);
  const desired = {};
  for (const p of pairs || []) {
    if (!p || !p.reservationId || manual.has(p.reservationId)) continue;
    desired[p.reservationId] = [...new Set(p.tableIds || [])].sort();
  }
  const { data: cur, error } = await supabase
    .from("reservation_table_assignments")
    .select("reservation_id, table_id")
    .eq("restaurant_id", RESTAURANT_ID)
    .eq("assigned_manually", false);
  if (error) throw error;
  const current = {};
  for (const r of cur || []) (current[r.reservation_id] = current[r.reservation_id] || []).push(r.table_id);
  for (const k of Object.keys(current)) current[k] = current[k].sort();

  const toDelete = [];
  const toInsert = [];
  for (const rid of new Set([...Object.keys(desired), ...Object.keys(current)])) {
    const d = desired[rid] || [];
    const c = current[rid] || [];
    if (JSON.stringify(d) === JSON.stringify(c)) continue;
    toDelete.push(rid);
    for (const tid of d) toInsert.push({ reservation_id: rid, table_id: tid, restaurant_id: RESTAURANT_ID, assigned_manually: false });
  }
  if (toDelete.length) {
    const { error: dErr } = await supabase
      .from("reservation_table_assignments")
      .delete()
      .eq("assigned_manually", false)
      .in("reservation_id", toDelete);
    if (dErr) throw dErr;
  }
  if (toInsert.length) {
    const { error: iErr } = await supabase.from("reservation_table_assignments").insert(toInsert);
    if (iErr) throw iErr;
  }
}

export async function clearReservationTables(reservationId) {
  const { error } = await supabase.from("reservation_table_assignments").delete().eq("reservation_id", reservationId);
  if (error) throw error;
}

// "YYYY-MM-DDTHH:MM:00" heure murale — même repère que requested_at.
function wallClock(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

// Occupe une (ou plusieurs) table(s) sans commande : réservation « Passage »
// déjà installée (seated), forcée sur les tables. ≥2 tables = combinaison
// éphémère (statut « groupée » + trait). Se clôt à l'encaissement de la
// commande qui viendra s'y rattacher (boucle du board), ou à la main via
// « Libérer ». `tables` : le registre, pour estimer les couverts + la zone.
// Renvoie l'id de la réservation créée, ou null si aucune table.
export async function createWalkInReservationForTables(tableIds, { tables = [], durationSettings } = {}) {
  const ids = [...new Set(tableIds || [])].filter(Boolean);
  if (!ids.length) return null;
  const party =
    ids.reduce((s, tid) => {
      const t = tables.find((x) => x.id === tid);
      return s + (t?.capacityPreferred || t?.capacityBase || 2);
    }, 0) || 2;
  const layoutId = tables.find((x) => x.id === ids[0])?.layoutId || null;
  const now = new Date();
  const rid = await createReservation({
    customerName: "Passage",
    partySize: party,
    // Antidaté d'une minute : la table est « occupée » tout de suite, sans
    // passer par un bref « à venir ».
    requestedAt: wallClock(new Date(now.getTime() - 60000)),
    estimatedDurationMinutes: estimateDurationMin(party, durationSettings),
    source: "walk_in",
    status: "seated",
    arrivedAt: now.toISOString(),
    preferredLayoutId: layoutId,
  });
  await setReservationTables(rid, ids, { manual: true });
  return rid;
}

// ------------------------------------------------------- table_combinations --
// Combinaisons de tables valides (rapprochements) — précalculées par l'équipe
// ou proposées automatiquement à partir des relations combinable_with. Servent
// de base au moteur d'optimisation (Phase 6).

function mapTableCombinationRow(row) {
  return {
    id: row.id,
    tableIds: row.table_ids || [],
    capacity: row.capacity,
    isUsual: row.is_usual,
    penaltyScore: row.penalty_score ?? 0,
  };
}

export function useTableCombinations() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "table_combinations",
    mapRow: mapTableCombinationRow,
    orderColumn: "created_at",
    eq: useRestaurantEq(),
  });
  return { combinations: rows, loading, reload };
}

export async function createTableCombination({ tableIds, capacity, isUsual = true, penaltyScore = 0 }) {
  const { error } = await supabase
    .from("table_combinations")
    .insert({ restaurant_id: RESTAURANT_ID, table_ids: tableIds, capacity, is_usual: isUsual, penalty_score: penaltyScore });
  if (error) throw error;
}

export async function updateTableCombination(id, patch) {
  const row = {};
  if (patch.capacity != null) row.capacity = patch.capacity;
  if (patch.isUsual != null) row.is_usual = patch.isUsual;
  if (patch.penaltyScore != null) row.penalty_score = patch.penaltyScore;
  const { error } = await supabase.from("table_combinations").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteTableCombination(id) {
  const { error } = await supabase.from("table_combinations").delete().eq("id", id);
  if (error) throw error;
}

// ------------------------------------------------------------- team_config --

export function useTeamPin() {
  const { rows, loading, reload } = useRealtimeTable({ table: "team_config", mapRow: (r) => r.pin, eq: useRestaurantEq() });
  return { pin: rows[0] || "0505", loading, reload };
}

export async function setTeamPin(pin) {
  const { error } = await supabase.from("team_config").update({ pin }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

// Journal des saisies du code équipe : signale la tentative à /api/team-access,
// qui ajoute l'IP et la ville côté serveur. Jamais bloquant ni bavard — une
// panne du journal ne doit pas gêner la saisie du code. Le code lui-même n'est
// pas transmis, seulement réussi / raté.
export async function logTeamPinAttempt(success) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch("/api/team-access", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ success: success === true, deviceId: getTeamDeviceId() }),
      keepalive: true,
    });
  } catch {
    // ignoré volontairement
  }
}

// Identifiant aléatoire propre à ce navigateur, généré une fois et gardé dans le
// localStorage : permet à la Direction de reconnaître et nommer un appareil
// même si son IP change (téléphone en 4G). Il disparaît si les données du
// navigateur sont effacées ; en navigation privée ou si le stockage est
// bloqué, l'identifiant ne vit qu'en mémoire (voir memoryDeviceId).
function newDeviceId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

// Si le stockage est bloqué, on garde au moins un identifiant en mémoire pour la
// durée de la page : l'appareil doit alors être approuvé à chaque ouverture, au
// lieu de passer sans identifiant.
let memoryDeviceId = null;

function getTeamDeviceId() {
  try {
    let id = window.localStorage.getItem("casa_device_id");
    if (!id) {
      id = newDeviceId();
      window.localStorage.setItem("casa_device_id", id);
    }
    return id;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = newDeviceId();
    return memoryDeviceId;
  }
}

// Noms donnés aux appareils par la Direction (RLS : is_manager()). Renvoie un
// objet { deviceId: nom }.
export async function fetchTeamDeviceNames() {
  const { data, error } = await supabase.from("team_device_names").select("device_id, name");
  if (error) throw error;
  return Object.fromEntries((data || []).map((r) => [r.device_id, r.name]));
}

// Nomme un appareil ; un nom vide retire le nom.
export async function saveTeamDeviceName(deviceId, name) {
  const clean = (name || "").trim().slice(0, 60);
  if (!clean) {
    const { error } = await supabase.from("team_device_names").delete().eq("device_id", deviceId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from("team_device_names")
    .upsert({ device_id: deviceId, name: clean, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// Blocage d'appareil (voir supabase/migrations_manual/team_device_blocking.sql) :
// appelé par PinScreen quand le code est bon. Renvoie false uniquement si la
// Direction a bloqué cet appareil ; un appareil jamais vu est accepté. Toute
// panne (réseau, base, délai de 3 s dépassé) laisse passer : ce contrôle ne doit
// jamais bloquer l'équipe en plein service.
export async function checkTeamDeviceAllowed() {
  try {
    const check = supabase.rpc("is_team_device_allowed", { p_device_id: getTeamDeviceId() });
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ data: true, error: null }), 3000));
    const { data, error } = await Promise.race([check, timeout]);
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

// Approbation des nouveaux appareils (voir supabase/migrations_manual/
// team_device_approval.sql). Renvoie 'approved' | 'pending' | 'blocked'. Un appareil
// jamais vu crée une demande (« pending ») que la Direction voit en haut de son
// espace. Comme checkTeamDeviceAllowed, toute panne (réseau, base, délai de 3 s)
// laisse passer : ce contrôle ne doit jamais bloquer l'équipe en plein service.
export async function requestTeamDeviceApproval() {
  try {
    const deviceId = getTeamDeviceId();
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : null;
    const call = (async () => {
      const status = await supabase.rpc("team_device_status", { p_device_id: deviceId });
      if (status.error) return "approved";
      if (status.data !== "unknown") return status.data || "approved";
      const created = await supabase.rpc("request_team_device_approval", { p_device_id: deviceId, p_user_agent: ua });
      return created.error ? "approved" : created.data || "approved";
    })();
    const timeout = new Promise((resolve) => setTimeout(() => resolve("approved"), 3000));
    return await Promise.race([call, timeout]);
  } catch {
    return "approved";
  }
}

// Interroge seulement l'état (écran « en attente »). Une panne renvoie 'pending'
// pour ne pas laisser entrer sur une simple erreur réseau pendant l'attente.
export async function fetchTeamDeviceStatus() {
  try {
    const { data, error } = await supabase.rpc("team_device_status", { p_device_id: getTeamDeviceId() });
    if (error) return "pending";
    return data === "unknown" ? "pending" : data || "pending";
  } catch {
    return "pending";
  }
}

// Interrupteur « accepter automatiquement les nouveaux appareils » (voir
// supabase/migrations_manual/team_device_auto_approve.sql). Réservé à la Direction.
export async function fetchAutoApproveDevices() {
  const { data, error } = await supabase.from("team_device_settings").select("auto_approve").eq("id", 1).maybeSingle();
  if (error) throw error;
  return data?.auto_approve === true;
}

export async function setAutoApproveDevices(value) {
  const { error } = await supabase
    .from("team_device_settings")
    .upsert({ id: 1, auto_approve: value === true, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// Demandes en attente, pour le bandeau de la Direction (RLS : is_manager()).
// Chaque demande reçoit son numéro d'appareil inconnu et la dernière saisie du
// code de cet appareil (IP, ville) quand elle est déjà dans le journal.
export async function fetchPendingTeamDevices() {
  const { data: reqs, error } = await supabase
    .from("team_device_requests")
    .select("device_id, restaurant_id, user_agent, requested_at")
    .eq("status", "pending")
    .order("requested_at", { ascending: true });
  if (error) throw error;
  if (!reqs || reqs.length === 0) return [];
  const ids = reqs.map((r) => r.device_id);
  const [{ data: numbers }, { data: logs }] = await Promise.all([
    supabase.from("team_device_numbers").select("device_id, number").in("device_id", ids),
    supabase
      .from("team_pin_log")
      .select("device_id, created_at, ip_address, city, region")
      .in("device_id", ids)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  const numberOf = Object.fromEntries((numbers || []).map((n) => [n.device_id, n.number]));
  const lastLog = {};
  for (const l of logs || []) if (!lastLog[l.device_id]) lastLog[l.device_id] = l;
  return reqs.map((r) => ({
    deviceId: r.device_id,
    restaurantId: r.restaurant_id,
    userAgent: r.user_agent,
    requestedAt: r.requested_at,
    number: numberOf[r.device_id] ?? null,
    ip: lastLog[r.device_id]?.ip_address ?? null,
    city: lastLog[r.device_id]?.city ?? null,
    region: lastLog[r.device_id]?.region ?? null,
  }));
}

// Approuve un appareil ; avec un prénom, il est aussi nommé (donc plus « inconnu »
// dans le journal). Sans prénom, il reste un appareil inconnu numéroté mais approuvé.
export async function approveTeamDevice(deviceId, name) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("team_device_requests")
    .update({ status: "approved", decided_at: now })
    .eq("device_id", deviceId);
  if (error) throw error;
  const clean = (name || "").trim().slice(0, 60);
  if (clean) await saveTeamDeviceName(deviceId, clean);
}

// Refuse un appareil : il est bloqué (même liste que « Appareils bloqués »).
export async function refuseTeamDevice(deviceId) {
  const { error } = await supabase
    .from("team_device_requests")
    .update({ status: "refused", decided_at: new Date().toISOString() })
    .eq("device_id", deviceId);
  if (error) throw error;
  await setTeamDeviceBlocked(deviceId, true);
}

// Numéros fixes des appareils inconnus (voir supabase/migrations_manual/
// team_device_numbers.sql) : { deviceId: numéro }. Une panne ne doit pas casser le
// journal : sans numéros, il affiche simplement « Appareil inconnu ».
export async function fetchTeamDeviceNumbers() {
  const { data, error } = await supabase.from("team_device_numbers").select("device_id, number");
  if (error) return {};
  return Object.fromEntries((data || []).map((r) => [r.device_id, r.number]));
}

// Journal d'activité par appareil (voir supabase/migrations_manual/
// team_activity_log.sql) : ajouts / modifications / suppressions faits depuis
// l'espace équipe ou la Direction. Lecture réservée à la Direction (RLS).
export async function fetchTeamActivityLog(limit = 500) {
  const { data, error } = await supabase
    .from("team_activity_log")
    .select("id, created_at, restaurant_id, device_id, ip_address, user_agent, is_manager, table_name, operation, row_id, changes")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

// Appareils bloqués par la Direction : { deviceId: true }.
export async function fetchTeamBlockedDevices() {
  const { data, error } = await supabase.from("team_device_names").select("device_id").eq("blocked", true);
  if (error) throw error;
  return Object.fromEntries((data || []).map((r) => [r.device_id, true]));
}

// Bloque ou débloque un appareil. Bloquer garde le nom s'il en a un ; un appareil
// jamais nommé reçoit le nom « Appareil bloqué » (la ligne doit exister).
export async function setTeamDeviceBlocked(deviceId, blocked, currentName) {
  const { error } = await supabase.from("team_device_names").upsert({
    device_id: deviceId,
    name: (currentName || "").trim() || "Appareil bloqué",
    blocked: blocked === true,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// Lecture du journal — réservée à la Direction (RLS : is_manager()). Un compte
// équipe obtient simplement une liste vide.
export async function fetchTeamPinLog(limit = 200) {
  const { data, error } = await supabase
    .from("team_pin_log")
    .select("id, created_at, restaurant_id, success, ip_address, city, region, country, user_agent, device_id, refused")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

const EMPTY_SERVICE_TYPE_SETTINGS = { dineInEnabled: true, takeawayEnabled: true, dineInCountsTowardSlots: true };

export function useServiceTypeSettings() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "team_config",
    mapRow: (r) => ({
      dineInEnabled: r.service_dine_in_enabled,
      takeawayEnabled: r.service_takeaway_enabled,
      dineInCountsTowardSlots: r.dine_in_counts_toward_slots,
    }),
    eq: useRestaurantEq(),
  });
  return { serviceTypeSettings: rows[0] || EMPTY_SERVICE_TYPE_SETTINGS, loading, reload };
}

export async function setServiceTypeEnabled(key, enabled) {
  const COLUMN_BY_KEY = { dineIn: "service_dine_in_enabled", takeaway: "service_takeaway_enabled" };
  const column = COLUMN_BY_KEY[key];
  if (!column) throw new Error(`Type de service inconnu: ${key}`);
  const { error } = await supabase.from("team_config").update({ [column]: enabled }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

// Le pâton est toujours décompté pour une commande "sur place" (voir
// remainingPizzaStock) — ce réglage ne concerne que le décompte des créneaux
// four, que le pizzaiolo peut activer/désactiver selon comment il veut piloter
// sa cadence de four (voir SlotsAdmin).
export async function setDineInCountsTowardSlots(enabled) {
  const { error } = await supabase.from("team_config").update({ dine_in_counts_toward_slots: enabled }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

export function useTakeawayLinkStatus() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "team_config",
    mapRow: (r) => r.takeaway_link_suspended || false,
    eq: useRestaurantEq(),
  });
  return { suspended: rows[0] || false, loading, reload };
}

export async function setTakeawayLinkSuspended(suspended) {
  const { error } = await supabase.from("team_config").update({ takeaway_link_suspended: suspended }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

const EMPTY_SLOT_DEFAULTS = { midiCapacity: 6, soirCapacity: 6 };

export function useSlotDefaults() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "team_config",
    mapRow: (r) => ({ midiCapacity: r.midi_capacity, soirCapacity: r.soir_capacity }),
    eq: useRestaurantEq(),
  });
  return { slotDefaults: rows[0] || EMPTY_SLOT_DEFAULTS, loading, reload };
}

export async function setSlotDefaults({ midiCapacity, soirCapacity }) {
  const row = {};
  if (midiCapacity !== undefined) row.midi_capacity = midiCapacity;
  if (soirCapacity !== undefined) row.soir_capacity = soirCapacity;
  const { error } = await supabase.from("team_config").update(row).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

// ------------------------------------------------------------- pizza_stock --

const EMPTY_PIZZA_STOCK = { total: 0, safetyMargin: 0 };

function mapPizzaStockRow(row) {
  return { total: row.total, safetyMargin: row.safety_margin };
}

export function usePizzaStock() {
  const { rows, loading, reload } = useRealtimeTable({ table: "pizza_stock", mapRow: mapPizzaStockRow, eq: useRestaurantEq() });
  return { pizzaStock: rows[0] || EMPTY_PIZZA_STOCK, loading, reload };
}

export async function setPizzaStock({ total, safetyMargin }) {
  const { error } = await supabase.from("pizza_stock").update({ total, safety_margin: safetyMargin }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

// -------------------------------------------------------------- test_mode --

export function useTestMode() {
  const { rows, loading, reload } = useRealtimeTable({ table: "test_mode", mapRow: (r) => r.enabled, eq: useRestaurantEq() });
  return { testMode: { enabled: rows[0] || false }, loading, reload };
}

export async function setTestModeEnabled(enabled) {
  const { error } = await supabase.from("test_mode").update({ enabled }).eq("restaurant_id", RESTAURANT_ID);
  if (error) throw error;
}

// ------------------------------------------------------------ ingredients --
// Catalogue partagé (comme menu_items), édition réservée aux managers côté RLS.

function mapIngredientRow(row) {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    costPerUnit: Number(row.cost_per_unit),
    purchaseQty: row.purchase_qty !== null ? Number(row.purchase_qty) : null,
    purchaseUnit: row.purchase_unit,
    purchasePrice: row.purchase_price !== null ? Number(row.purchase_price) : null,
    supplierId: row.supplier_id,
  };
}

export function useIngredients() {
  const { rows, loading, reload } = useRealtimeTable({ table: "ingredients", mapRow: mapIngredientRow, orderColumn: "name" });
  return { ingredients: rows, loading, reload };
}

export async function insertIngredient({ name, unit, costPerUnit, purchaseQty, purchaseUnit, purchasePrice, supplierId }) {
  const { error } = await supabase.from("ingredients").insert({
    name,
    unit,
    cost_per_unit: costPerUnit,
    purchase_qty: purchaseQty ?? null,
    purchase_unit: purchaseUnit ?? null,
    purchase_price: purchasePrice ?? null,
    supplier_id: supplierId ?? null,
  });
  if (error) throw error;
}

export async function updateIngredient(id, { name, unit, costPerUnit, purchaseQty, purchaseUnit, purchasePrice, supplierId }) {
  const row = {};
  if (name !== undefined) row.name = name;
  if (unit !== undefined) row.unit = unit;
  if (costPerUnit !== undefined) row.cost_per_unit = costPerUnit;
  if (purchaseQty !== undefined) row.purchase_qty = purchaseQty;
  if (purchaseUnit !== undefined) row.purchase_unit = purchaseUnit;
  if (purchasePrice !== undefined) row.purchase_price = purchasePrice;
  if (supplierId !== undefined) row.supplier_id = supplierId;
  const { error } = await supabase.from("ingredients").update(row).eq("id", id);
  if (error) throw error;
}

// -------------------------------------------------------------- suppliers --

function mapSupplierRow(row) {
  return { id: row.id, name: row.name };
}

export function useSuppliers() {
  const { rows, loading, reload } = useRealtimeTable({ table: "suppliers", mapRow: mapSupplierRow, orderColumn: "name" });
  return { suppliers: rows, loading, reload };
}

export async function insertSupplier(name) {
  const { error } = await supabase.from("suppliers").insert({ name });
  if (error) throw error;
}

export async function updateSupplier(id, name) {
  const { error } = await supabase.from("suppliers").update({ name }).eq("id", id);
  if (error) throw error;
}

export async function deleteSupplier(id) {
  const { error } = await supabase.from("suppliers").delete().eq("id", id);
  if (error) throw error;
}

export async function setIngredientSupplier(ingredientId, supplierId) {
  const { error } = await supabase.from("ingredients").update({ supplier_id: supplierId }).eq("id", ingredientId);
  if (error) throw error;
}

export async function deleteIngredient(id) {
  const { error } = await supabase.from("ingredients").delete().eq("id", id);
  if (error) throw error;
}

// -------------------------------------------------------- pizza_ingredients --
// Recette : quantité d'un ingrédient pour une pizza donnée (menu_items.id).

function mapPizzaIngredientRow(row) {
  return { id: row.id, menuItemId: row.menu_item_id, ingredientId: row.ingredient_id, quantity: Number(row.quantity) };
}

export function usePizzaIngredients() {
  const { rows, loading, reload } = useRealtimeTable({ table: "pizza_ingredients", mapRow: mapPizzaIngredientRow });
  return { pizzaIngredients: rows, loading, reload };
}

export async function setPizzaIngredient(menuItemId, ingredientId, quantity) {
  const { error } = await supabase
    .from("pizza_ingredients")
    .upsert({ menu_item_id: menuItemId, ingredient_id: ingredientId, quantity }, { onConflict: "menu_item_id,ingredient_id" });
  if (error) throw error;
}

export async function removePizzaIngredient(menuItemId, ingredientId) {
  const { error } = await supabase.from("pizza_ingredients").delete().eq("menu_item_id", menuItemId).eq("ingredient_id", ingredientId);
  if (error) throw error;
}

// ----------------------------------------------------------- liste Quimperlé --
// Liste quotidienne de ce qui manque à Quimperlé pour le lendemain, préparée par
// Riec (voir lib/quimperleList.js et supabase/migrations_manual/quimperle_list.sql).
// Partagée entre les deux restaurants : pas de restaurant_id, comme les tables appro_*.

export function useListLines() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "order_list_lines",
    mapRow: (r) => ({ key: r.key, label: r.label, category: r.category, qty: r.qty, done: r.done, manual: r.manual, createdAt: r.created_at }),
    orderColumn: "created_at",
  });
  return { lines: rows, loading, reload };
}

// Fixe la quantité d'une ligne (valeur absolue, pas un incrément : deux
// tablettes qui appuient en même temps ne se marchent pas dessus). 0 = retire la ligne.
export async function setListLineQty({ key, label, category, manual = false }, qty) {
  if (qty <= 0) {
    const { error } = await supabase.from("order_list_lines").delete().eq("key", key);
    if (error) throw error;
    return;
  }
  // Pas de `done` dans l'upsert : changer une quantité ne décoche pas une ligne
  // déjà préparée, et une nouvelle ligne démarre décochée (défaut de la colonne).
  const { error } = await supabase
    .from("order_list_lines")
    .upsert({ key, label, category, qty, manual, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw error;
}

export async function setListLineDone(key, done) {
  const { error } = await supabase.from("order_list_lines").update({ done, updated_at: new Date().toISOString() }).eq("key", key);
  if (error) throw error;
}

// Repart de zéro (une fois la liste préparée par Riec).
export async function clearListLines() {
  const { error } = await supabase.from("order_list_lines").delete().not("key", "is", null);
  if (error) throw error;
}

export function useListProducts() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "order_list_products",
    mapRow: (r) => ({ id: r.id, label: r.label, category: r.category, position: r.position }),
    orderColumn: "position",
  });
  return { products: rows, loading, reload };
}

export async function addListProduct({ label, category, position = 0 }) {
  const { error } = await supabase.from("order_list_products").insert({ label, category, position });
  if (error) throw error;
}

export async function deleteListProduct(id) {
  const { error } = await supabase.from("order_list_products").delete().eq("id", id);
  if (error) throw error;
}

export function useListHidden() {
  const { rows, loading, reload } = useRealtimeTable({ table: "order_list_hidden", mapRow: (r) => r.key });
  return { hiddenKeys: rows, loading, reload };
}

export async function setListKeyHidden(key, hidden) {
  const { error } = hidden
    ? await supabase.from("order_list_hidden").upsert({ key }, { onConflict: "key" })
    : await supabase.from("order_list_hidden").delete().eq("key", key);
  if (error) throw error;
}

// Rayon de chaque ingrédient dans la liste (clé = `ing:<nom normalisé>`, voir
// lib/quimperleList.js). Pas de ligne = « Autres ingrédients ».
export function useListRayons() {
  const { rows, loading, reload } = useRealtimeTable({ table: "order_list_rayons", mapRow: (r) => ({ key: r.key, category: r.category }) });
  return { rayons: rows, loading, reload };
}

export async function setListRayon(key, category) {
  const cat = String(category || "").trim();
  const { error } = cat
    ? await supabase.from("order_list_rayons").upsert({ key, category: cat }, { onConflict: "key" })
    : await supabase.from("order_list_rayons").delete().eq("key", key);
  if (error) throw error;
}

// -------------------------------------------------------------- daily_sales --
// Archive historique (alimentée chaque nuit, voir schema.sql) — pas de temps
// réel ici, interrogée ponctuellement pour une période choisie.

// Archive nocturne de la répartition des sources (reporting SAT §7). Pas de
// filtre restaurant : la RLS renvoie son propre restaurant, ou les deux pour un
// manager (Espace Direction). Trié par date croissante.
export async function fetchSourceStats(startDate, endDate) {
  const { data, error } = await supabase
    .from("source_stats_daily")
    .select("restaurant_id, date, lines_total, lines_serveuse, lines_sat, lines_click_and_collect, orders_total, orders_with_autonomy")
    .gte("date", startDate)
    .lte("date", endDate)
    .order("date", { ascending: true });
  if (error) throw error;
  return data || [];
}

// Montants archivés chaque nuit par jour de service, origine et mode de
// service. La RLS les réserve à la Direction.
export async function fetchSalesBySource(startDate, endDate) {
  const { data, error } = await supabase
    .from("sales_by_source_daily")
    .select("restaurant_id, date, source, service, orders_count, total_amount")
    .gte("date", startDate)
    .lte("date", endDate)
    .order("date", { ascending: true })
    .limit(10000);
  if (error) throw error;
  return data || [];
}

export async function fetchDailySales(restaurantId, startDate, endDate) {
  const { data, error } = await supabase
    .from("daily_sales")
    .select("date, menu_item_id, qty")
    .eq("restaurant_id", restaurantId)
    .gte("date", startDate)
    .lte("date", endDate);
  if (error) throw error;
  return data || [];
}

// -------------------------------------------------------- consumption_actuals --

export async function fetchConsumptionActuals(restaurantId, startDate, endDate) {
  const { data, error } = await supabase
    .from("consumption_actuals")
    .select("id, ingredient_id, qty_actual")
    .eq("restaurant_id", restaurantId)
    .eq("period_start", startDate)
    .eq("period_end", endDate);
  if (error) throw error;
  return data || [];
}

export async function setConsumptionActual(restaurantId, ingredientId, startDate, endDate, qtyActual) {
  const { error } = await supabase
    .from("consumption_actuals")
    .upsert(
      { restaurant_id: restaurantId, ingredient_id: ingredientId, period_start: startDate, period_end: endDate, qty_actual: qtyActual },
      { onConflict: "restaurant_id,ingredient_id,period_start,period_end" }
    );
  if (error) throw error;
}

// ------------------------------------------------------------------- appro --
// Module approvisionnement (fournisseurs/produits/stock), distinct du module
// cout de revient ci-dessus (suppliers/ingredients). Stock PARTAGE entre les
// deux restaurants (voir schema.sql) : pas de filtre restaurant_id ici.

function mapApproSupplierRow(row) {
  return {
    id: row.id,
    name: row.name,
    contactName: row.contact_name,
    phone: row.phone,
    email: row.email,
    deliveryDay: row.delivery_day,
    notes: row.notes,
    isActive: row.is_active,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export function useApproSuppliers() {
  const { rows, loading, reload } = useRealtimeTable({ table: "appro_suppliers", mapRow: mapApproSupplierRow, orderColumn: "name" });
  return { approSuppliers: rows, loading, reload };
}

export async function insertApproSupplier({ name, contactName, phone, email, deliveryDay, notes }) {
  const { error } = await supabase.from("appro_suppliers").insert({
    name,
    contact_name: contactName || null,
    phone: phone || null,
    email: email || null,
    delivery_day: deliveryDay || null,
    notes: notes || null,
  });
  if (error) throw error;
}

export async function updateApproSupplier(id, { name, contactName, phone, email, deliveryDay, notes, isActive }) {
  const row = {};
  if (name !== undefined) row.name = name;
  if (contactName !== undefined) row.contact_name = contactName || null;
  if (phone !== undefined) row.phone = phone || null;
  if (email !== undefined) row.email = email || null;
  if (deliveryDay !== undefined) row.delivery_day = deliveryDay || null;
  if (notes !== undefined) row.notes = notes || null;
  if (isActive !== undefined) row.is_active = isActive;
  const { error } = await supabase.from("appro_suppliers").update(row).eq("id", id);
  if (error) throw error;
}

function mapApproProductRow(row) {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    primarySupplierId: row.primary_supplier_id,
    currentStock: Number(row.current_stock),
    alertThreshold: row.alert_threshold === null ? null : Number(row.alert_threshold),
    isActive: row.is_active,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export function useApproProducts() {
  const { rows, loading, reload } = useRealtimeTable({ table: "appro_products", mapRow: mapApproProductRow, orderColumn: "name" });
  return { approProducts: rows, loading, reload };
}

export async function insertApproProduct({ name, unit, primarySupplierId, alertThreshold }) {
  const { error } = await supabase.from("appro_products").insert({
    name,
    unit,
    primary_supplier_id: primarySupplierId || null,
    alert_threshold: alertThreshold === "" || alertThreshold == null ? null : alertThreshold,
  });
  if (error) throw error;
}

export async function updateApproProduct(id, { name, unit, primarySupplierId, alertThreshold, isActive }) {
  const row = {};
  if (name !== undefined) row.name = name;
  if (unit !== undefined) row.unit = unit;
  if (primarySupplierId !== undefined) row.primary_supplier_id = primarySupplierId || null;
  if (alertThreshold !== undefined) row.alert_threshold = alertThreshold === "" || alertThreshold == null ? null : alertThreshold;
  if (isActive !== undefined) row.is_active = isActive;
  const { error } = await supabase.from("appro_products").update(row).eq("id", id);
  if (error) throw error;
}

// Jamais de mise a jour directe de current_stock -- uniquement via une ligne
// ici (voir trigger appro_recalc_stock, schema.sql). movementType parmi
// achat/vente/perte/correction/retour ; quantity positif = entree, negatif =
// sortie (a l'appelant de poser le bon signe selon le type).
export async function insertApproStockMovement({ productId, movementType, quantity, reason, createdBy }) {
  const { error } = await supabase.from("appro_stock_movements").insert({
    product_id: productId,
    movement_type: movementType,
    quantity,
    reason: reason || null,
    created_by: createdBy || null,
  });
  if (error) throw error;
}

// ---------------------------------------------------------------- recettes --
// Une recette par article vendable (menu_items.id), utilisée pour
// décrémenter automatiquement le stock à la vente (voir
// decrementStockForOrder ci-dessous).

function mapApproRecipeRow(row) {
  return { id: row.id, menuItemId: row.menu_item_id, notes: row.notes, createdAt: new Date(row.created_at).getTime() };
}

export function useApproRecipes() {
  const { rows, loading, reload } = useRealtimeTable({ table: "appro_recipes", mapRow: mapApproRecipeRow });
  return { approRecipes: rows, loading, reload };
}

export async function insertApproRecipe({ menuItemId, notes }) {
  const { data, error } = await supabase.from("appro_recipes").insert({ menu_item_id: menuItemId, notes: notes || null }).select().single();
  if (error) throw error;
  return mapApproRecipeRow(data);
}

export async function updateApproRecipe(id, { notes }) {
  const { error } = await supabase.from("appro_recipes").update({ notes: notes || null }).eq("id", id);
  if (error) throw error;
}

export async function deleteApproRecipe(id) {
  const { error } = await supabase.from("appro_recipes").delete().eq("id", id);
  if (error) throw error;
}

function mapApproRecipeIngredientRow(row) {
  return { id: row.id, recipeId: row.recipe_id, productId: row.product_id, quantityPerUnit: Number(row.quantity_per_unit), unit: row.unit };
}

export function useApproRecipeIngredients() {
  const { rows, loading, reload } = useRealtimeTable({ table: "appro_recipe_ingredients", mapRow: mapApproRecipeIngredientRow });
  return { approRecipeIngredients: rows, loading, reload };
}

export async function insertApproRecipeIngredient({ recipeId, productId, quantityPerUnit, unit }) {
  const { error } = await supabase
    .from("appro_recipe_ingredients")
    .insert({ recipe_id: recipeId, product_id: productId, quantity_per_unit: quantityPerUnit, unit });
  if (error) throw error;
}

export async function updateApproRecipeIngredient(id, { quantityPerUnit, unit }) {
  const row = {};
  if (quantityPerUnit !== undefined) row.quantity_per_unit = quantityPerUnit;
  if (unit !== undefined) row.unit = unit;
  const { error } = await supabase.from("appro_recipe_ingredients").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteApproRecipeIngredient(id) {
  const { error } = await supabase.from("appro_recipe_ingredients").delete().eq("id", id);
  if (error) throw error;
}

// Décrémente le stock des ingrédients de chaque article vendu ayant une
// recette définie — appelée automatiquement par markOrderServed, jamais
// directement. Idempotente (stockDecrementedAt) : une commande ne décrémente
// jamais deux fois, y compris après un passage par "Restaurer" (voir
// schema.sql, colonne orders.stock_decremented_at).
export async function decrementStockForOrder(order) {
  if (order.stockDecrementedAt) return;

  const menuItemIds = [...new Set((order.items || []).map((it) => it.id).filter(Boolean))];
  if (menuItemIds.length === 0) {
    await updateOrder(order.id, { stockDecrementedAt: new Date().toISOString() });
    return;
  }

  const { data: recipes, error: recipesErr } = await supabase.from("appro_recipes").select("id, menu_item_id").in("menu_item_id", menuItemIds);
  if (recipesErr) {
    console.error("decrementStockForOrder : lecture des recettes échouée", recipesErr);
    return;
  }
  const recipeIdByMenuItem = new Map(recipes.map((r) => [r.menu_item_id, r.id]));
  const recipeIds = recipes.map((r) => r.id);

  const ingredientsByRecipe = new Map();
  if (recipeIds.length > 0) {
    const { data: ingredients, error: ingErr } = await supabase
      .from("appro_recipe_ingredients")
      .select("recipe_id, product_id, quantity_per_unit")
      .in("recipe_id", recipeIds);
    if (ingErr) {
      console.error("decrementStockForOrder : lecture des ingrédients échouée", ingErr);
      return;
    }
    for (const ing of ingredients) {
      if (!ingredientsByRecipe.has(ing.recipe_id)) ingredientsByRecipe.set(ing.recipe_id, []);
      ingredientsByRecipe.get(ing.recipe_id).push(ing);
    }
  }

  const movements = [];
  for (const item of order.items || []) {
    if (!item.id) continue;
    const recipeId = recipeIdByMenuItem.get(item.id);
    if (!recipeId) {
      // Article vendu sans recette définie -- volontairement silencieux côté
      // UI (voir cahier des charges), juste loggué pour repérage.
      console.error(`decrementStockForOrder : aucune recette pour "${item.name}" (${item.id}), commande ${order.id}`);
      continue;
    }
    for (const ing of ingredientsByRecipe.get(recipeId) || []) {
      movements.push({
        product_id: ing.product_id,
        movement_type: "vente",
        quantity: -(ing.quantity_per_unit * item.qty),
        reason: `Vente : ${item.name} x${item.qty}`,
        order_id: order.id,
      });
    }
  }

  if (movements.length > 0) {
    const { error: insertErr } = await supabase.from("appro_stock_movements").insert(movements);
    if (insertErr) {
      console.error("decrementStockForOrder : insertion des mouvements échouée", insertErr);
      return; // pas de stockDecrementedAt si l'insertion a vraiment échoué -- à corriger manuellement si ça arrive
    }
  }
  await updateOrder(order.id, { stockDecrementedAt: new Date().toISOString() });
}

// ---------------------------------------------------------------- fidélité --
// Base clients fidélité PARTAGÉE entre les deux restaurants (pas de
// restaurant_id) — cf. supabase/schema.sql. Toute la logique sensible
// (attribution de points, paliers 150) vit dans des fonctions Postgres ;
// côté app on ne fait que de la consultation + la réactivation manuelle
// d'un bon expiré.

function mapLoyaltyCustomerRow(row) {
  return {
    id: row.id,
    phone: row.phone,
    nom: row.nom,
    dateAnniversaire: row.date_anniversaire, // 'YYYY-MM-DD' ou null
    soldePoints: row.solde_points,
    walletAddedAt: row.wallet_added_at ? new Date(row.wallet_added_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function mapLoyaltyMovementRow(row) {
  return {
    id: row.id,
    customerId: row.customer_id,
    type: row.type, // gain | depense | ajustement
    points: row.points,
    orderId: row.order_id,
    source: row.source, // click_and_collect | caisse | null
    note: row.note || null, // motif libre (ajout de points manuel uniquement)
    createdAt: new Date(row.created_at).getTime(),
  };
}

function mapPromoCodeRow(row) {
  return {
    id: row.id,
    code: row.code,
    customerId: row.customer_id,
    reduction: Number(row.reduction),
    reason: row.reason, // palier_150 | anniversaire
    status: row.status, // actif | expire | utilise
    note: row.note || null, // motif interne d'un bon manuel (jamais montré au client)
    createdAt: new Date(row.created_at).getTime(),
    expiresAt: new Date(row.expires_at).getTime(),
  };
}

// Lecture d'un compte fidélité par son id (commande déjà rattachée). null si
// le compte n'existe plus.
export async function fetchLoyaltyCustomerById(id) {
  if (!id) return null;
  const { data, error } = await supabase.from("loyalty_customers").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? mapLoyaltyCustomerRow(data) : null;
}

// Recherche ponctuelle par téléphone — l'appelant doit déjà avoir normalisé
// via canonicalLoyaltyPhone. Renvoie le client ou null.
export async function fetchLoyaltyCustomerByPhone(phone) {
  const { data, error } = await supabase.from("loyalty_customers").select("*").eq("phone", phone).maybeSingle();
  if (error) throw error;
  return data ? mapLoyaltyCustomerRow(data) : null;
}

// Comptes fidélité pour une liste de téléphones DÉJÀ canoniques
// (canonicalLoyaltyPhone). Une requête .in(...) + re-fetch quand la liste change
// ou qu'un mouvement de points est enregistré. Renvoie
// { [phone]: { nom, soldePoints } } — clé absente = pas de compte.
export function useLoyaltyByPhones(phones) {
  const [map, setMap] = useState({});
  const instanceId = useId();
  const key = [...new Set((phones || []).filter(Boolean))].sort().join(",");

  useEffect(() => {
    const list = key ? key.split(",") : [];
    if (list.length === 0) {
      setMap({});
      return;
    }
    let cancelled = false;
    async function load() {
      const { data, error } = await supabase.from("loyalty_customers").select("phone,nom,solde_points").in("phone", list);
      if (cancelled || error) return;
      const m = {};
      for (const r of data || []) m[r.phone] = { nom: r.nom || null, soldePoints: r.solde_points };
      setMap(m);
    }
    load();
    let t = null;
    const ch = supabase
      .channel(`loyalty_by_phones:${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "loyalty_movements" }, () => {
        clearTimeout(t);
        t = setTimeout(load, 500);
      })
      .subscribe();
    return () => {
      cancelled = true;
      clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [key, instanceId]);

  return map;
}

// Recherche souple pour l'écran Fidélité : par nom/prénom (insensible à la
// casse ET aux accents) ou par fragment de numéro si le terme est surtout
// numérique. La logique vit dans la fonction Postgres search_loyalty_customers
// (unaccent inaccessible depuis .ilike()). Liste triée par nom, max 50.
export async function searchLoyaltyCustomers(term) {
  const cleaned = String(term || "").trim();
  if (cleaned.length < 2) return [];
  const { data, error } = await supabase.rpc("search_loyalty_customers", { p_term: cleaned });
  if (error) throw error;
  return (data || []).map(mapLoyaltyCustomerRow);
}

// Listing complet des clients fidèles (écran Fidélité : annuaire A–Z). Lu par
// pages de 1000 (limite PostgREST) ; l'id sert de départage pour que la
// pagination reste stable. Le tri « français » final est fait côté écran.
export async function fetchAllLoyaltyCustomers() {
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("loyalty_customers")
      .select("*")
      .order("nom", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows.map(mapLoyaltyCustomerRow));
    if (rows.length < PAGE) break;
  }
  return all;
}

export async function createLoyaltyCustomer({ phone, nom, dateAnniversaire }) {
  const { data, error } = await supabase
    .from("loyalty_customers")
    .insert({ phone, nom: nom || null, date_anniversaire: dateAnniversaire || null })
    .select()
    .single();
  if (error) throw error;
  return mapLoyaltyCustomerRow(data);
}

// Suppression DÉFINITIVE d'un compte fidélité. Les mouvements de points, les
// bons et les messages liés partent avec (FK on delete cascade).
export async function deleteLoyaltyCustomer(id) {
  const { error } = await supabase.from("loyalty_customers").delete().eq("id", id);
  if (error) throw error;
}

export async function updateLoyaltyCustomer(id, { nom, dateAnniversaire, phone }) {
  const row = {};
  if (phone !== undefined) row.phone = phone; // déjà canonique (voir canonicalLoyaltyPhone)
  if (nom !== undefined) row.nom = nom || null;
  if (dateAnniversaire !== undefined) row.date_anniversaire = dateAnniversaire || null;
  const { error } = await supabase.from("loyalty_customers").update(row).eq("id", id);
  if (error) throw error;
}

// Fiche client en direct (le solde bouge dès qu'un gain est attribué). À ne
// monter qu'avec un customerId réel (le composant parent ne rend la fiche
// qu'une fois un client sélectionné).
export function useLoyaltyCustomer(customerId) {
  const { rows, loading, reload } = useRealtimeTable({
    table: "loyalty_customers",
    mapRow: mapLoyaltyCustomerRow,
    eq: { column: "id", value: customerId },
  });
  return { customer: rows[0] || null, loading, reload };
}

export function useLoyaltyMovements(customerId) {
  const { rows, loading, reload } = useRealtimeTable({
    table: "loyalty_movements",
    mapRow: mapLoyaltyMovementRow,
    orderColumn: "created_at",
    orderAscending: false,
    eq: { column: "customer_id", value: customerId },
  });
  return { movements: rows, loading, reload };
}

export function useLoyaltyPromoCodes(customerId) {
  const { rows, loading, reload } = useRealtimeTable({
    table: "promo_codes",
    mapRow: mapPromoCodeRow,
    orderColumn: "created_at",
    orderAscending: false,
    eq: { column: "customer_id", value: customerId },
  });
  return { promoCodes: rows, loading, reload };
}

// Bon ajouté à la main depuis la fiche client (geste commercial) : 5 € par
// défaut, validité 21 j comme les bons automatiques. reason = 'manuel'.
// Comme tout bon 'manuel', il se déduit automatiquement à la prochaine commande
// en ligne du client (voir createPhoneVoucher plus bas).
// Le code est généré côté client ; en cas de collision (contrainte unique),
// on retente avec un nouveau code.
export async function addManualPromoCode(customerId, reduction = 5) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans I/O/0/1 ambigus
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = "CASA-" + Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    const { error } = await supabase.from("promo_codes").insert({
      code,
      customer_id: customerId,
      reduction,
      reason: "manuel",
      status: "actif",
      expires_at: new Date(Date.now() + 21 * 864e5).toISOString(),
    });
    if (!error) return;
    if (error.code !== "23505") throw error; // 23505 = violation d'unicité sur `code`
  }
  throw new Error("Impossible de générer un code unique (collisions répétées)");
}

// Bon de réduction offert à un client à partir de son numéro (erreur de
// commande, insatisfaction…) : montant libre, motif interne, validité en jours.
// Le compte fidélité est créé si besoin. Le bon se déduit AUTOMATIQUEMENT à sa
// prochaine commande en ligne (fonctions create_*_order, voucher_by_phone.sql).
export async function createPhoneVoucher({ phone, amount, note, days = 30 }) {
  const { data, error } = await supabase.rpc("create_phone_voucher", {
    p_phone: phone,
    p_reduction: amount,
    p_note: note || null,
    p_days: days,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { code: row.voucher_code, expiresAt: new Date(row.voucher_expires_at).getTime() };
}

// Écran de commande : le numéro saisi a-t-il un bon actif ? Renvoie
// { amount, expiresAt } ou null. Passe par /api/bon (IP pour le rate limit) ;
// n'échoue jamais bruyamment : sans bon ou en cas d'erreur, on affiche juste
// le prix normal (le serveur reste seul juge à la validation).
export async function fetchPhoneVoucherPreview(phone) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return null;
    const res = await fetch("/api/bon", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ phone }),
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({}));
    return json?.voucher ? { amount: Number(json.voucher.amount), expiresAt: json.voucher.expiresAt } : null;
  } catch {
    return null;
  }
}

// Réactive un bon expiré OU prolonge un bon actif (fiche client) : repasse
// 'actif' avec l'échéance choisie par l'équipe (ISO, fin de journée du jour
// retenu). Remplace l'ancien reactivatePromoCode à J+21 fixe.
export async function setPromoCodeExpiry(id, expiresAtIso) {
  const { error } = await supabase
    .from("promo_codes")
    .update({ status: "actif", expires_at: expiresAtIso })
    .eq("id", id);
  if (error) throw error;
}

// Suppression définitive d'un bon (erreur de saisie, geste commercial annulé…).
// Les points éventuellement consommés pour l'obtenir (palier 150) ne sont PAS
// re-crédités : à rajouter à la main depuis la fiche si besoin.
export async function deletePromoCode(id) {
  const { error } = await supabase.from("promo_codes").delete().eq("id", id);
  if (error) throw error;
}

// Attribution de points depuis la caisse manuelle (Phase E) — même fonction
// Postgres que le click & collect. Renvoie le nouveau solde, ou null si le
// numéro est invalide (rien n'est alors écrit).
export async function awardLoyaltyPointsFromCaisse(phone, amount, orderId) {
  const { data, error } = await supabase.rpc("award_loyalty_points", {
    p_phone: phone,
    p_amount: amount,
    p_order_id: orderId ?? null,
    p_source: "caisse",
    // Établissement de CE passage — sert à savoir, si le compteur de
    // passages atteint 3 avec ce mouvement, où proposer l'avis Google.
    p_restaurant_id: RESTAURANT_ID,
  });
  if (error) throw error;
  return data;
}

// Ajout de points manuel depuis la fiche client équipe : cas où un client a
// oublié de donner son numéro à la commande et qu'on le crédite a posteriori,
// sans repasser par une fausse commande. Réutilise TELLE QUELLE la fonction
// Postgres award_loyalty_points (1 point crédité par unité passée en p_amount,
// mouvement 'gain', solde à jour avant l'insert, trigger palier 150). p_source
// = null : ni caisse ni click & collect. Le motif optionnel est ensuite posé
// sur le mouvement qu'on vient d'insérer (colonne loyalty_movements.note ;
// award_loyalty_points ne l'écrit pas). Renvoie le nouveau solde, ou null si
// le numéro du client est invalide (rien n'est alors écrit).
export async function awardLoyaltyPointsManual(customerId, phone, points, note) {
  const { data: newSolde, error } = await supabase.rpc("award_loyalty_points", {
    p_phone: phone,
    p_amount: points,
    p_order_id: null,
    p_source: null,
  });
  if (error) throw error;

  const trimmed = String(note || "").trim();
  if (newSolde != null && trimmed) {
    const { data: rows } = await supabase
      .from("loyalty_movements")
      .select("id")
      .eq("customer_id", customerId)
      .is("order_id", null)
      .is("source", null)
      .order("created_at", { ascending: false })
      .limit(1);
    const movementId = rows?.[0]?.id;
    if (movementId) {
      await supabase.from("loyalty_movements").update({ note: trimmed }).eq("id", movementId);
    }
  }
  return newSolde;
}

// Écran Caisse : bons ACTIFS (non expirés) du client de chaque commande, pour
// les afficher en évidence sur la vignette (« à déduire en caisse »). Le client
// d'une commande est retrouvé par : le compte rattaché (loupe / points déjà
// crédités), sinon le téléphone saisi à la commande en ligne. Couvre tous les
// motifs : bon 5 € fidélité (palier 150), anniversaire, geste commercial saisi
// par l'équipe. (Les bons 'manuel' d'une commande EN LIGNE sont déjà déduits du
// total à la validation : ils passent 'utilise' et ne ressortent donc pas ici.)
// Renvoie { [orderId]: [bon, ...] }.
export function useOrderActiveVouchers(orders, links) {
  const key = (orders || [])
    .map((o) => `${o.id}:${o.loyaltyCustomerId || ""}:${links?.[o.id]?.customerId || ""}`)
    .sort()
    .join(",");
  const [byOrder, setByOrder] = useState({});

  useEffect(() => {
    const list = orders || [];
    if (list.length === 0) {
      setByOrder({});
      return;
    }
    let cancelled = false;
    async function load() {
      // 1) client direct (rattaché) ; sinon téléphone d'engagement (commande en ligne)
      const customerOf = {};
      const needPhone = [];
      for (const o of list) {
        const cid = links?.[o.id]?.customerId || o.loyaltyCustomerId || null;
        if (cid) customerOf[o.id] = cid;
        else needPhone.push(o.id);
      }
      if (needPhone.length > 0) {
        // Compte déjà crédité de points pour cette commande (association en caisse).
        const { data: movs } = await supabase
          .from("loyalty_movements")
          .select("order_id, customer_id")
          .in("order_id", needPhone);
        for (const m of movs || []) if (m.order_id && m.customer_id) customerOf[m.order_id] = m.customer_id;
      }
      const stillNeed = needPhone.filter((id) => !customerOf[id]);
      if (stillNeed.length > 0) {
        const { data: commits } = await supabase
          .from("order_commitments")
          .select("order_id, customer_phone")
          .in("order_id", stillNeed);
        const phoneOf = {};
        for (const c of commits || []) {
          const ph = canonicalLoyaltyPhone(c.customer_phone);
          if (ph) phoneOf[c.order_id] = ph;
        }
        const phones = [...new Set(Object.values(phoneOf))];
        if (phones.length > 0) {
          const { data: custs } = await supabase.from("loyalty_customers").select("id, phone").in("phone", phones);
          const idByPhone = {};
          for (const c of custs || []) idByPhone[c.phone] = c.id;
          for (const [oid, ph] of Object.entries(phoneOf)) if (idByPhone[ph]) customerOf[oid] = idByPhone[ph];
        }
      }
      const customerIds = [...new Set(Object.values(customerOf))];
      if (customerIds.length === 0) {
        if (!cancelled) setByOrder({});
        return;
      }
      const { data: promos, error } = await supabase
        .from("promo_codes")
        .select("*")
        .in("customer_id", customerIds)
        .eq("status", "actif")
        .gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: true });
      if (cancelled || error) return;
      const byCustomer = {};
      for (const row of promos || []) (byCustomer[row.customer_id] ||= []).push(mapPromoCodeRow(row));
      const map = {};
      for (const [oid, cid] of Object.entries(customerOf)) if (byCustomer[cid]) map[oid] = byCustomer[cid];
      setByOrder(map);
    }
    load();
    const channel = supabase
      .channel(`caisse_order_vouchers:${key}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "promo_codes" }, () => {
        if (!cancelled) load();
      })
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return byOrder;
}

// Marque un bon comme utilisé (déduit en caisse) : il disparaît de la vignette.
export async function markPromoCodeUsed(id) {
  const { error } = await supabase.from("promo_codes").update({ status: "utilise" }).eq("id", id).eq("status", "actif");
  if (error) throw error;
}

// Écran Caisse : pour la liste de commandes affichée, quelles sont celles déjà
// rattachées à un compte fidélité (= au moins un mouvement de points portant
// leur order_id), avec le nom/téléphone du client. Rechargé en direct dès que
// loyalty_movements change (association faite depuis une autre carte/écran).
export function useOrderLoyaltyLinks(orderIds) {
  const key = [...new Set(orderIds || [])].sort().join(",");
  const [links, setLinks] = useState({});

  useEffect(() => {
    const ids = key ? key.split(",") : [];
    if (ids.length === 0) {
      setLinks({});
      return;
    }
    let cancelled = false;
    async function load() {
      const { data, error } = await supabase
        .from("loyalty_movements")
        .select("order_id, customer_id, loyalty_customers(nom, phone)")
        .in("order_id", ids);
      if (cancelled || error) return;
      const map = {};
      for (const row of data || []) {
        if (!row.order_id) continue;
        map[row.order_id] = {
          customerId: row.customer_id,
          nom: row.loyalty_customers?.nom || null,
          phone: row.loyalty_customers?.phone || null,
        };
      }
      setLinks(map);
    }
    load();
    const channel = supabase
      .channel(`caisse_loyalty_links:${key}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "loyalty_movements" }, () => {
        if (!cancelled) load();
      })
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [key]);

  return links;
}

// ------------------------------------------ gabarits de messages fidélité --
// Textes des SMS fidélité, édités depuis l'espace Direction (managers via RLS).
// L'envoi effectif (OVH) sera branché en phase G.

function mapLoyaltyTemplateRow(row) {
  return {
    key: row.key,
    label: row.label,
    body: row.body,
    enabled: row.enabled,
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
  };
}

export function useLoyaltyMessageTemplates() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "loyalty_message_templates",
    mapRow: mapLoyaltyTemplateRow,
    orderColumn: "key",
  });
  return { templates: rows, loading, reload };
}

// Upsert (et non update) pour rester fonctionnel même si une clé n'a pas été
// semée : le composant Direction connaît les libellés par défaut.
export async function upsertLoyaltyMessageTemplate({ key, label, body, enabled }) {
  const { error } = await supabase.from("loyalty_message_templates").upsert(
    { key, label, body, enabled, updated_at: new Date().toISOString() },
    { onConflict: "key" }
  );
  if (error) throw error;
}

// Lien d'avis Google par établissement — utilisé par le SMS "avis_google"
// (3e passage) pour proposer le bon lien selon le restaurant détecté.
export async function updateRestaurantGoogleReviewUrl(restaurantId, url) {
  const { error } = await supabase
    .from("restaurants")
    .update({ google_review_url: url || null })
    .eq("id", restaurantId);
  if (error) throw error;
}

// Son de notification "commande autonome" personnalisé par établissement
// (voir components/direction/NotificationSoundAdmin.jsx et lib/sound.js).
// null = revient au carillon par défaut généré en direct.
// Bucket "chime-sounds" (pas "notification-sounds") : certaines listes de
// filtrage des bloqueurs de pub/vie privée bloquent silencieusement toute
// URL contenant "notification" (ciblant à l'origine les popups
// d'autorisation web push), ce qui faisait échouer l'upload avec un simple
// "Failed to fetch" chez l'utilisatrice/utilisateur concerné.
export async function uploadNotificationSound(file) {
  const ext = file.name.split(".").pop() || "mp3";
  const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage.from("chime-sounds").upload(path, file, {
    cacheControl: "3600",
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from("chime-sounds").getPublicUrl(path);
  return data.publicUrl;
}

export async function updateRestaurantNotificationSoundUrl(restaurantId, url) {
  const { error } = await supabase
    .from("restaurants")
    .update({ notification_sound_url: url || null })
    .eq("id", restaurantId);
  if (error) throw error;
}

// Téléphone saisi par le client lors d'une commande en ligne (click & collect),
// stocké dans order_commitments. null si la commande n'en a pas (prise en salle
// ou à emporter par l'équipe).
export async function fetchOrderCommitmentPhone(orderId) {
  const { data, error } = await supabase
    .from("order_commitments")
    .select("customer_phone")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) throw error;
  return data?.customer_phone || null;
}

// Téléphone de la réservation honorée par cette commande sur place (via
// orders.reservation_id → reservations.customer_phone). null si la commande
// n'est liée à aucune réservation ou si celle-ci n'a pas de téléphone.
export async function fetchReservationPhoneForOrder(orderId) {
  const { data: ord, error: oErr } = await supabase
    .from("orders")
    .select("reservation_id")
    .eq("id", orderId)
    .maybeSingle();
  if (oErr) throw oErr;
  const resId = ord?.reservation_id;
  if (!resId) return null;
  const { data: res, error: rErr } = await supabase
    .from("reservations")
    .select("customer_phone")
    .eq("id", resId)
    .maybeSingle();
  if (rErr) throw rErr;
  return res?.customer_phone || null;
}

// ---------------------------------------------------------------- staff --

function mapStaffRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    fullName: row.full_name,
    pinCode: row.pin_code,
    contractType: row.contract_type,
    active: row.active,
  };
}

function generateStaffPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function useStaff() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "staff",
    mapRow: mapStaffRow,
    orderColumn: "full_name",
    eq: useRestaurantEq(),
  });
  return { staff: rows, loading, reload };
}

// Retente avec un nouveau PIN en cas de collision (index unique par
// établissement staff_pin_per_restaurant). Renvoie le PIN attribué.
export async function addStaffWithPin(fullName, contractType) {
  const name = String(fullName).trim();
  for (let attempt = 0; attempt < 5; attempt++) {
    const pin = generateStaffPin();
    const { error } = await supabase.from("staff").insert({
      restaurant_id: RESTAURANT_ID,
      full_name: name,
      pin_code: pin,
      contract_type: contractType,
      active: true,
    });
    if (!error) return pin;
    if (!error.message.includes("staff_pin_per_restaurant")) throw error;
  }
  throw new Error("Impossible d'attribuer un code PIN unique après plusieurs essais.");
}

// Renvoie le nouveau PIN attribué.
export async function resetStaffPin(id) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const pin = generateStaffPin();
    const { error } = await supabase.from("staff").update({ pin_code: pin }).eq("id", id);
    if (!error) return pin;
    if (!error.message.includes("staff_pin_per_restaurant")) throw error;
  }
  throw new Error("Impossible d'attribuer un code PIN unique après plusieurs essais.");
}

export async function renameStaff(id, fullName) {
  const { error } = await supabase.from("staff").update({ full_name: String(fullName).trim() }).eq("id", id);
  if (error) throw error;
}

export async function setStaffContract(id, contractType) {
  const { error } = await supabase.from("staff").update({ contract_type: contractType }).eq("id", id);
  if (error) throw error;
}

export async function setStaffActive(id, active) {
  const { error } = await supabase.from("staff").update({ active }).eq("id", id);
  if (error) throw error;
}

// Aller-retour ponctuel (pas un hook temps réel) : la badgeuse ne s'en sert
// qu'à l'instant où le PIN vient d'être saisi.
export async function findStaffByPin(restaurantId, pin) {
  const { data, error } = await supabase
    .from("staff")
    .select("id, full_name, restaurant_id")
    .eq("restaurant_id", restaurantId)
    .eq("pin_code", pin)
    .eq("active", true)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { id: data.id, fullName: data.full_name, restaurantId: data.restaurant_id };
}

// ------------------------------------------------------- pointage_entries --

// Dernier type de pointage enregistré pour ce salarié, tous jours confondus
// (la séquence arrivée → pause → fin de pause → départ reprend simplement
// où elle en était, même si le dernier pointage remonte à un jour ouvré
// précédent). null si le salarié n'a encore jamais pointé.
export async function getLastPointageType(staffId) {
  const { data, error } = await supabase
    .from("pointage_entries")
    .select("type")
    .eq("staff_id", staffId)
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.type || null;
}

export async function addPointageEntry(staffId, restaurantId, type) {
  const { error } = await supabase.from("pointage_entries").insert({
    staff_id: staffId,
    restaurant_id: restaurantId,
    type,
    method: "tablette_pin",
  });
  if (error) throw error;
}

function mapPointageEntryRow(row) {
  return {
    id: row.id,
    staffId: row.staff_id,
    restaurantId: row.restaurant_id,
    type: row.type,
    occurredAt: row.occurred_at,
  };
}

// Lignes d'une table restaurant-scopée depuis une borne locale donnée
// (recalculée à chaque reload), avec mise à jour realtime. Écrit à part de
// useRealtimeTable, qui ne supporte qu'un filtre eq simple et pas de borne
// de date en plus du restaurant. `getSince` renvoie un Date (minuit local
// du premier jour voulu) ; ex. aujourd'hui minuit, ou le lundi de la
// semaine en cours. Utilisé par pointage_entries (dateColumn
// "occurred_at") et pointage_corrections (dateColumn
// "corrected_occurred_at").
function useRowsSince({ table, dateColumn, mapRow, getSince }) {
  const eq = useRestaurantEq();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const instanceId = useId();
  const latestRequestId = useRef(0);

  const reload = useCallback(async () => {
    const requestId = ++latestRequestId.current;
    const since = getSince();
    let query = supabase.from(table).select("*").gte(dateColumn, since.toISOString());
    if (eq?.column) query = query.eq(eq.column, eq.value);
    const { data, error } = await query;
    if (requestId !== latestRequestId.current) return;
    if (!error && data) setRows(data.map(mapRow));
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, dateColumn, eq?.column, eq?.value]);

  useEffect(() => {
    let cancelled = false;
    reload();

    let debounceTimer = null;
    const channel = supabase
      .channel(`realtime:${table}_since:${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, () => {
        if (cancelled) return;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (!cancelled) reload();
        }, 400);
      })
      .subscribe();

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [reload, instanceId, table]);

  return { rows, loading };
}

function startOfTodayLocal() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function startOfThisWeekLocal() {
  const d = new Date();
  const wd = d.getDay(); // 0 = dimanche … 6 = samedi
  d.setDate(d.getDate() + (wd === 0 ? -6 : 1 - wd));
  d.setHours(0, 0, 0, 0);
  return d;
}

export function useTodayPointageEntries() {
  const { rows, loading } = useRowsSince({
    table: "pointage_entries",
    dateColumn: "occurred_at",
    mapRow: mapPointageEntryRow,
    getSince: startOfTodayLocal,
  });
  return { entries: rows, loading };
}

// Depuis le lundi de la semaine calendaire en cours (heure locale) —
// utilisé pour le cumul hebdomadaire du dashboard de présence.
export function useThisWeekPointageEntries() {
  const { rows, loading } = useRowsSince({
    table: "pointage_entries",
    dateColumn: "occurred_at",
    mapRow: mapPointageEntryRow,
    getSince: startOfThisWeekLocal,
  });
  return { entries: rows, loading };
}

function mapPointageCorrectionRow(row) {
  return {
    id: row.id,
    originalEntryId: row.original_entry_id,
    staffId: row.staff_id,
    restaurantId: row.restaurant_id,
    type: row.type,
    correctedBy: row.corrected_by,
    reason: row.reason,
    correctedOccurredAt: row.corrected_occurred_at,
  };
}

export function useTodayCorrections() {
  const { rows, loading } = useRowsSince({
    table: "pointage_corrections",
    dateColumn: "corrected_occurred_at",
    mapRow: mapPointageCorrectionRow,
    getSince: startOfTodayLocal,
  });
  return { corrections: rows, loading };
}

export function useThisWeekCorrections() {
  const { rows, loading } = useRowsSince({
    table: "pointage_corrections",
    dateColumn: "corrected_occurred_at",
    mapRow: mapPointageCorrectionRow,
    getSince: startOfThisWeekLocal,
  });
  return { corrections: rows, loading };
}

// -------------------------------------------------------- staff_shifts --

function mapStaffShiftRow(row) {
  return {
    id: row.id,
    staffId: row.staff_id,
    restaurantId: row.restaurant_id,
    weekday: row.weekday,
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
  };
}

export function useStaffShifts() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "staff_shifts",
    mapRow: mapStaffShiftRow,
    eq: useRestaurantEq(),
  });
  return { staffShifts: rows, loading, reload };
}

export async function addStaffShift(staffId, weekday, startTime, endTime) {
  const { error } = await supabase.from("staff_shifts").insert({
    restaurant_id: RESTAURANT_ID,
    staff_id: staffId,
    weekday,
    start_time: startTime,
    end_time: endTime,
  });
  if (error) throw error;
}

export async function deleteStaffShift(id) {
  const { error } = await supabase.from("staff_shifts").delete().eq("id", id);
  if (error) throw error;
}

// --------------------------------------------------------- export paie --
// Aller-retours ponctuels avec restaurant_id explicite (pas de hook temps
// réel, pas de useRestaurantEq) : même schéma que fetchDailySales /
// fetchConsumptionActuals, utilisés par les écrans Direction qui
// choisissent l'établissement via un sélecteur plutôt que via le
// RestaurantFilterContext.

export async function fetchStaffForRestaurant(restaurantId) {
  const { data, error } = await supabase
    .from("staff")
    .select("id, full_name, pin_code, contract_type, active")
    .eq("restaurant_id", restaurantId)
    .order("full_name");
  if (error) throw error;
  return (data || []).map(mapStaffRow);
}

// startDate/endDate : "YYYY-MM-DD", bornes locales (minuit inclus, minuit du
// jour après endDate exclu) — pas une comparaison de chaînes sur une colonne
// timestamptz, qui décalerait la frontière du jour selon le fuseau.
export async function fetchPointageEntriesForRange(restaurantId, startDate, endDate) {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  const from = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
  const to = new Date(ey, em - 1, ed + 1, 0, 0, 0, 0);
  const { data, error } = await supabase
    .from("pointage_entries")
    .select("id, staff_id, type, occurred_at")
    .eq("restaurant_id", restaurantId)
    .gte("occurred_at", from.toISOString())
    .lt("occurred_at", to.toISOString())
    .order("occurred_at");
  if (error) throw error;
  return (data || []).map(mapPointageEntryRow);
}

export async function fetchStaffShiftsForRestaurant(restaurantId) {
  const { data, error } = await supabase
    .from("staff_shifts")
    .select("id, staff_id, restaurant_id, weekday, start_time, end_time")
    .eq("restaurant_id", restaurantId);
  if (error) throw error;
  return (data || []).map(mapStaffShiftRow);
}

// ------------------------------------------------------ régularisations --

// Pointages d'un salarié pour une date locale donnée ("YYYY-MM-DD") — pour
// l'écran de régularisation (équipe). Pas de restaurant_id explicite : la
// RLS de l'espace équipe suffit à ne voir que son propre établissement.
export async function fetchPointageEntriesForStaffDay(staffId, date) {
  const [y, m, d] = date.split("-").map(Number);
  const from = new Date(y, m - 1, d, 0, 0, 0, 0);
  const to = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
  const { data, error } = await supabase
    .from("pointage_entries")
    .select("id, staff_id, restaurant_id, type, occurred_at")
    .eq("staff_id", staffId)
    .gte("occurred_at", from.toISOString())
    .lt("occurred_at", to.toISOString())
    .order("occurred_at");
  if (error) throw error;
  return (data || []).map(mapPointageEntryRow);
}

export async function fetchCorrectionsForStaffDay(staffId, date) {
  const [y, m, d] = date.split("-").map(Number);
  const from = new Date(y, m - 1, d, 0, 0, 0, 0);
  const to = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
  const { data, error } = await supabase
    .from("pointage_corrections")
    .select("id, original_entry_id, staff_id, restaurant_id, type, corrected_by, reason, corrected_occurred_at")
    .eq("staff_id", staffId)
    .gte("corrected_occurred_at", from.toISOString())
    .lt("corrected_occurred_at", to.toISOString())
    .order("corrected_occurred_at");
  if (error) throw error;
  return (data || []).map(mapPointageCorrectionRow);
}

// originalEntryId : null si la régularisation ajoute un pointage manquant
// plutôt que de corriger l'heure d'un pointage existant.
export async function addPointageCorrection({
  staffId,
  restaurantId,
  type,
  originalEntryId,
  correctedOccurredAt,
  correctedBy,
  reason,
}) {
  const { error } = await supabase.from("pointage_corrections").insert({
    staff_id: staffId,
    restaurant_id: restaurantId,
    type,
    original_entry_id: originalEntryId || null,
    corrected_occurred_at: correctedOccurredAt,
    corrected_by: correctedBy,
    reason,
  });
  if (error) throw error;
}

// Pour l'export paie (Direction, restaurant_id explicite — pas de RLS
// implicite puisque le compte manager n'a pas d'établissement propre).
export async function fetchPointageCorrectionsForRange(restaurantId, startDate, endDate) {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  const from = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
  const to = new Date(ey, em - 1, ed + 1, 0, 0, 0, 0);
  const { data, error } = await supabase
    .from("pointage_corrections")
    .select("id, original_entry_id, staff_id, restaurant_id, type, corrected_by, reason, corrected_occurred_at")
    .eq("restaurant_id", restaurantId)
    .gte("corrected_occurred_at", from.toISOString())
    .lt("corrected_occurred_at", to.toISOString())
    .order("corrected_occurred_at");
  if (error) throw error;
  return (data || []).map(mapPointageCorrectionRow);
}

// ---------------------------------------------------------------- ménage --
// Checklist quotidienne du ménage validée par photo (voir
// supabase/migrations_manual/cleaning.sql et lib/cleaning.js).

function mapCleaningTaskRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    label: row.label,
    position: row.position,
    active: row.active,
    groupId: row.group_id || null,
  };
}

function mapCleaningGroupRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    label: row.label,
    position: row.position,
    active: row.active,
  };
}

function mapCleaningPhotoRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    taskId: row.task_id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    photoPath: row.photo_path,
    takenAt: row.taken_at,
    url: supabase.storage.from("cleaning-photos").getPublicUrl(row.photo_path).data.publicUrl,
  };
}

export function useCleaningTasks() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "cleaning_tasks",
    mapRow: mapCleaningTaskRow,
    orderColumn: "position",
    eq: useRestaurantEq(),
  });
  return { tasks: rows, loading, reload };
}

export function useCleaningGroups() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "cleaning_groups",
    mapRow: mapCleaningGroupRow,
    orderColumn: "position",
    eq: useRestaurantEq(),
  });
  return { groups: rows, loading, reload };
}

export async function addCleaningGroup(label, position) {
  const { error } = await supabase.from("cleaning_groups").insert({
    restaurant_id: RESTAURANT_ID,
    label: String(label).trim(),
    position,
    active: true,
  });
  if (error) throw error;
}

export async function renameCleaningGroup(id, label) {
  const { error } = await supabase.from("cleaning_groups").update({ label: String(label).trim() }).eq("id", id);
  if (error) throw error;
}

// Les tâches du groupe ne sont pas supprimées : elles passent dans « Autres »
// (group_id remis à null par la base).
export async function deleteCleaningGroup(id) {
  const { error } = await supabase.from("cleaning_groups").delete().eq("id", id);
  if (error) throw error;
}

export async function setCleaningGroupActive(id, active) {
  const { error } = await supabase.from("cleaning_groups").update({ active }).eq("id", id);
  if (error) throw error;
}

export async function setCleaningGroupPositions(positions) {
  const results = await Promise.all(positions.map(({ id, position }) => supabase.from("cleaning_groups").update({ position }).eq("id", id)));
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
}

export async function setCleaningTaskGroup(id, groupId) {
  const { error } = await supabase.from("cleaning_tasks").update({ group_id: groupId || null }).eq("id", id);
  if (error) throw error;
}

export function useCleaningPhotos() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "cleaning_photos",
    mapRow: mapCleaningPhotoRow,
    orderColumn: "taken_at",
    eq: useRestaurantEq(),
  });
  return { photos: rows, loading, reload };
}

export async function addCleaningTask(label, position, groupId = null) {
  const { error } = await supabase.from("cleaning_tasks").insert({
    restaurant_id: RESTAURANT_ID,
    label: String(label).trim(),
    position,
    active: true,
    group_id: groupId,
  });
  if (error) throw error;
}

export async function renameCleaningTask(id, label) {
  const { error } = await supabase.from("cleaning_tasks").update({ label: String(label).trim() }).eq("id", id);
  if (error) throw error;
}

// Supprime la tâche ET ses photos : les fichiers sont d'abord retirés du
// stockage (sinon ils resteraient orphelins quand les lignes partent en
// cascade avec la tâche).
export async function deleteCleaningTask(id) {
  const { data, error: selErr } = await supabase.from("cleaning_photos").select("photo_path").eq("task_id", id);
  if (selErr) throw selErr;
  if (data && data.length > 0) {
    const { error: rmErr } = await supabase.storage.from("cleaning-photos").remove(data.map((p) => p.photo_path));
    if (rmErr) throw rmErr;
  }
  const { error } = await supabase.from("cleaning_tasks").delete().eq("id", id);
  if (error) throw error;
}

export async function setCleaningTaskActive(id, active) {
  const { error } = await supabase.from("cleaning_tasks").update({ active }).eq("id", id);
  if (error) throw error;
}

// positions : [{ id, position }] (voir moveTask dans lib/cleaning.js)
export async function setCleaningTaskPositions(positions) {
  const results = await Promise.all(positions.map(({ id, position }) => supabase.from("cleaning_tasks").update({ position }).eq("id", id)));
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
}

// Envoie la photo dans le bucket puis enregistre qui l'a prise. Si
// l'enregistrement échoue, le fichier est retiré pour ne pas rester orphelin.
export async function addCleaningPhoto({ taskId, staffId, staffName, file }) {
  const path = `${RESTAURANT_ID}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
  const { error: upErr } = await supabase.storage.from("cleaning-photos").upload(path, file, {
    cacheControl: "3600",
    contentType: file.type || "image/jpeg",
    upsert: false,
  });
  if (upErr) throw upErr;
  const { error } = await supabase.from("cleaning_photos").insert({
    restaurant_id: RESTAURANT_ID,
    task_id: taskId,
    staff_id: staffId,
    staff_name: staffName,
    photo_path: path,
  });
  if (error) {
    await supabase.storage.from("cleaning-photos").remove([path]);
    throw error;
  }
}

// Supprime une photo (fichier puis ligne). Les droits (sa propre photo, journée
// en cours) sont vérifiés par l'écran avec canDeleteCleaningPhoto.
export async function deleteCleaningPhoto(photo) {
  const { error: rmErr } = await supabase.storage.from("cleaning-photos").remove([photo.photoPath]);
  if (rmErr) throw rmErr;
  const { error } = await supabase.from("cleaning_photos").delete().eq("id", photo.id);
  if (error) throw error;
}

// Supprime les photos de plus de 7 jours (fichier + ligne). Appelée à
// l'ouverture de l'écran Ménage : le fichier est retiré via l'API de stockage
// (un delete SQL direct sur storage.objects le laisserait orphelin). Les
// lignes ne sont supprimées qu'une fois les fichiers effectivement retirés.
export async function purgeOldCleaningPhotos() {
  if (!RESTAURANT_ID) return 0;
  const cutoff = cleaningRetentionCutoff().toISOString();
  const { data, error } = await supabase
    .from("cleaning_photos")
    .select("id, photo_path")
    .eq("restaurant_id", RESTAURANT_ID)
    .lt("taken_at", cutoff)
    .limit(200);
  if (error) throw error;
  if (!data || data.length === 0) return 0;
  const { error: rmErr } = await supabase.storage.from("cleaning-photos").remove(data.map((p) => p.photo_path));
  if (rmErr) throw rmErr;
  const { error: delErr } = await supabase.from("cleaning_photos").delete().in("id", data.map((p) => p.id));
  if (delErr) throw delErr;
  return data.length;
}

// ------------------------------------------- températures (hygiène) --
// Relevés de températures froides avec photo du thermomètre (voir
// supabase/migrations_manual/temperatures.sql et lib/temperatures.js).

function mapTemperaturePointRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    label: row.label,
    maxTemp: Number(row.max_temp),
    position: row.position,
    active: row.active,
  };
}

function mapTemperatureReadingRow(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    pointId: row.point_id,
    staffId: row.staff_id,
    staffName: row.staff_name,
    value: Number(row.value),
    maxTemp: Number(row.max_temp),
    note: row.note || "",
    photoPath: row.photo_path,
    takenAt: row.taken_at,
    url: supabase.storage.from("temperature-photos").getPublicUrl(row.photo_path).data.publicUrl,
  };
}

export function useTemperaturePoints() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "temperature_points",
    mapRow: mapTemperaturePointRow,
    orderColumn: "position",
    eq: useRestaurantEq(),
  });
  return { points: rows, loading, reload };
}

export function useTemperatureReadings() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "temperature_readings",
    mapRow: mapTemperatureReadingRow,
    orderColumn: "taken_at",
    eq: useRestaurantEq(),
  });
  return { readings: rows, loading, reload };
}

export async function addTemperaturePoint(label, position, maxTemp) {
  const { error } = await supabase.from("temperature_points").insert({
    restaurant_id: RESTAURANT_ID,
    label: String(label).trim(),
    max_temp: maxTemp,
    position,
    active: true,
  });
  if (error) throw error;
}

export async function renameTemperaturePoint(id, label) {
  const { error } = await supabase.from("temperature_points").update({ label: String(label).trim() }).eq("id", id);
  if (error) throw error;
}

export async function setTemperaturePointMax(id, maxTemp) {
  const { error } = await supabase.from("temperature_points").update({ max_temp: maxTemp }).eq("id", id);
  if (error) throw error;
}

export async function setTemperaturePointActive(id, active) {
  const { error } = await supabase.from("temperature_points").update({ active }).eq("id", id);
  if (error) throw error;
}

// positions : [{ id, position }] (voir moveTask dans lib/cleaning.js)
export async function setTemperaturePointPositions(positions) {
  const results = await Promise.all(positions.map(({ id, position }) => supabase.from("temperature_points").update({ position }).eq("id", id)));
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
}

// Supprime un point, ses relevés (cascade SQL) et leurs photos (stockage).
export async function deleteTemperaturePoint(id) {
  const { data, error: selErr } = await supabase.from("temperature_readings").select("photo_path").eq("point_id", id);
  if (selErr) throw selErr;
  if (data && data.length > 0) {
    const { error: rmErr } = await supabase.storage.from("temperature-photos").remove(data.map((r) => r.photo_path));
    if (rmErr) throw rmErr;
  }
  const { error } = await supabase.from("temperature_points").delete().eq("id", id);
  if (error) throw error;
}

// Envoie la photo du thermomètre dans le bucket puis enregistre le relevé. Si
// l'enregistrement échoue, le fichier est retiré pour ne pas rester orphelin.
// Le seuil du point est copié sur le relevé : un relevé ancien garde son seuil
// d'origine même si la Direction le modifie ensuite.
export async function addTemperatureReading({ pointId, maxTemp, value, note, staffId, staffName, file }) {
  const path = `${RESTAURANT_ID}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
  const { error: upErr } = await supabase.storage.from("temperature-photos").upload(path, file, {
    cacheControl: "3600",
    contentType: file.type || "image/jpeg",
    upsert: false,
  });
  if (upErr) throw upErr;
  const { error } = await supabase.from("temperature_readings").insert({
    restaurant_id: RESTAURANT_ID,
    point_id: pointId,
    staff_id: staffId,
    staff_name: staffName,
    value,
    max_temp: maxTemp,
    note: note ? String(note).trim() : null,
    photo_path: path,
  });
  if (error) {
    await supabase.storage.from("temperature-photos").remove([path]);
    throw error;
  }
}

// Supprime un relevé (fichier puis ligne). Les droits (son propre relevé,
// journée en cours) sont vérifiés par l'écran avec canDeleteCleaningPhoto.
export async function deleteTemperatureReading(reading) {
  const { error: rmErr } = await supabase.storage.from("temperature-photos").remove([reading.photoPath]);
  if (rmErr) throw rmErr;
  const { error } = await supabase.from("temperature_readings").delete().eq("id", reading.id);
  if (error) throw error;
}

// Supprime les relevés de plus de 90 jours (fichier + ligne), à l'ouverture de
// la vignette. Les lignes ne sont supprimées qu'une fois les fichiers retirés.
export async function purgeOldTemperatureReadings() {
  if (!RESTAURANT_ID) return 0;
  const cutoff = temperatureRetentionCutoff().toISOString();
  const { data, error } = await supabase
    .from("temperature_readings")
    .select("id, photo_path")
    .eq("restaurant_id", RESTAURANT_ID)
    .lt("taken_at", cutoff)
    .limit(200);
  if (error) throw error;
  if (!data || data.length === 0) return 0;
  const { error: rmErr } = await supabase.storage.from("temperature-photos").remove(data.map((r) => r.photo_path));
  if (rmErr) throw rmErr;
  const { error: delErr } = await supabase.from("temperature_readings").delete().in("id", data.map((r) => r.id));
  if (delErr) throw delErr;
  return data.length;
}

// ------------------------------------------------- liste des ingrédients --
// Renommer / supprimer un ingrédient du menu (voir lib/ingredientsAdmin.js
// pour le plan). Les rayons / masquages de la Liste Quimperlé suivent.
export async function applyIngredientRename(plan, oldKey) {
  for (const u of plan.sansUpdates) await updateMenuItem(u.id, { name: u.name });
  for (const u of plan.itemUpdates) await updateMenuItem(u.id, { ingredients: u.ingredients });
  if (oldKey !== plan.newKey) {
    const { data: rayon } = await supabase.from("order_list_rayons").select("category").eq("key", oldKey).maybeSingle();
    if (rayon?.category) await setListRayon(plan.newKey, rayon.category);
    await setListRayon(oldKey, "");
    const { data: hid } = await supabase.from("order_list_hidden").select("key").eq("key", oldKey).maybeSingle();
    if (hid) {
      await setListKeyHidden(plan.newKey, true);
      await setListKeyHidden(oldKey, false);
    }
  }
}

export async function applyIngredientDelete(plan) {
  for (const u of plan.itemUpdates) await updateMenuItem(u.id, { ingredients: u.ingredients });
  for (const id of plan.sansDeletes) await deleteMenuItem(id);
  await setListRayon(plan.key, "");
  await setListKeyHidden(plan.key, false);
}

// ---------------------------------------------------------------------
// Les essentiels obligatoires : affiches et PDF par établissement.
// ---------------------------------------------------------------------
function mapEssentialDocumentRow(row) {
  return {
    id: row.id,
    title: row.title,
    filePath: row.file_path,
    mimeType: row.mime_type,
    // Un lien web garde son adresse dans file_path (mime_type « link »).
    url: row.mime_type === "link" ? row.file_path : supabase.storage.from("essential-documents").getPublicUrl(row.file_path).data.publicUrl,
  };
}

export function useEssentialDocuments() {
  const { rows, loading, reload } = useRealtimeTable({
    table: "essential_documents",
    mapRow: mapEssentialDocumentRow,
    orderColumn: "created_at",
    eq: useRestaurantEq(),
  });
  return { documents: rows, loading, reload };
}

export async function addEssentialDocument(file) {
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }[file.type];
  if (!ext) throw new Error("Format non accepté (JPG, PNG, WebP ou PDF).");
  if (file.size > 20 * 1024 * 1024) throw new Error("Fichier trop lourd (20 Mo maximum).");
  const path = `${RESTAURANT_ID}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error: upErr } = await supabase.storage.from("essential-documents").upload(path, file, {
    cacheControl: "3600",
    contentType: file.type,
    upsert: false,
  });
  if (upErr) throw upErr;
  const { error } = await supabase.from("essential_documents").insert({
    restaurant_id: RESTAURANT_ID,
    title: file.name.replace(/\.[^.]+$/, "") || "Document",
    file_path: path,
    mime_type: file.type,
  });
  if (error) {
    await supabase.storage.from("essential-documents").remove([path]);
    throw error;
  }
}

export async function addEssentialLink(title, url) {
  const address = String(url).trim();
  if (!/^https?:\/\/\S+$/i.test(address)) throw new Error("Adresse non valide : elle doit commencer par https://");
  const { error } = await supabase.from("essential_documents").insert({
    restaurant_id: RESTAURANT_ID,
    title: String(title).trim() || "Lien",
    file_path: address,
    mime_type: "link",
  });
  if (error) throw error;
}

export async function renameEssentialDocument(id, title) {
  const { error } = await supabase.from("essential_documents").update({ title: String(title).trim() }).eq("id", id);
  if (error) throw error;
}

export async function deleteEssentialDocument(doc) {
  if (doc.mimeType !== "link") {
    const { error: rmErr } = await supabase.storage.from("essential-documents").remove([doc.filePath]);
    if (rmErr) throw rmErr;
  }
  const { error } = await supabase.from("essential_documents").delete().eq("id", doc.id);
  if (error) throw error;
}
