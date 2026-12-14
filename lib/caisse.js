"use client";

// Envoi des commandes vers la caisse SumUp via le boîtier ESP32 (voir
// supabase/migrations_manual/caisse_hid.sql). Tout reste INACTIF tant que
// restaurants.caisse_hid_enabled vaut false pour le restaurant du déploiement :
// aucun bouton, aucun verrou, aucun abonnement temps réel.

import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { RESTAURANT_ID } from "./restaurant";
import { useRealtimeTable } from "./useRealtimeTable";
import { markOrderServed, useRestaurantEq } from "./data";

// ------------------------------------------------------ interrupteur (flag) --
// Une seule lecture par restaurant, partagée par toutes les cartes affichées.
const flagCache = new Map();

function loadFlag(restaurantId) {
  if (!restaurantId) return Promise.resolve(false);
  if (!flagCache.has(restaurantId)) {
    const p = supabase
      .from("restaurants")
      .select("caisse_hid_enabled")
      .eq("id", restaurantId)
      .maybeSingle()
      .then(({ data, error }) => !error && data?.caisse_hid_enabled === true)
      .catch(() => false);
    flagCache.set(restaurantId, p);
  }
  return flagCache.get(restaurantId);
}

// Vrai seulement si la caisse HID est activée pour CE restaurant. Colonne
// absente (migration pas encore jouée) ou erreur => faux, donc rien ne change.
export function useCaisseHidEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadFlag(RESTAURANT_ID).then((v) => {
      if (!cancelled) setEnabled(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return enabled;
}

// Écran « Réglées en ligne » : actif si la caisse automatique l'est, OU si
// restaurants.reglees_en_ligne_enabled vaut true (restaurant sans boîtier :
// l'équipe saisit alors les commandes à la main dans SumUp en fin de service).
// Lecture séparée : colonne absente (migration pas jouée) => faux, sans effet
// sur le flag du boîtier.
const regleesFlagCache = new Map();

function loadRegleesFlag(restaurantId) {
  if (!restaurantId) return Promise.resolve(false);
  if (!regleesFlagCache.has(restaurantId)) {
    const p = supabase
      .from("restaurants")
      .select("reglees_en_ligne_enabled")
      .eq("id", restaurantId)
      .maybeSingle()
      .then(({ data, error }) => !error && data?.reglees_en_ligne_enabled === true)
      .catch(() => false);
    regleesFlagCache.set(restaurantId, p);
  }
  return regleesFlagCache.get(restaurantId);
}

export function useRegleesEnLigneEnabled() {
  const box = useCaisseHidEnabled();
  const [flag, setFlag] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadRegleesFlag(RESTAURANT_ID).then((v) => {
      if (!cancelled) setFlag(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return box || flag;
}

// « Saisie dans SumUp » (sans boîtier) : l'équipe a tapé la commande à la main
// dans SumUp ; elle passe en « servie, payée » comme un encaissement classique.
export async function markManualRegisterEntered(order) {
  try {
    await markOrderServed(order, { paid: true });
    return { ok: true };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Impossible de valider la commande (connexion ?)." };
  }
}

// ----------------------------------------------------------- état en direct --
function mapStateRow(row) {
  return { restaurantId: row.restaurant_id, lockedOrderId: row.locked_order_id || null, lockedAt: row.locked_at || null };
}

// À n'appeler que depuis un composant rendu quand la caisse HID est activée.
export function useCaisseState() {
  const { rows } = useRealtimeTable({ table: "caisse_state", mapRow: mapStateRow, eq: useRestaurantEq() });
  return rows[0] || { lockedOrderId: null, lockedAt: null };
}

function mapSendRow(row) {
  return {
    id: row.id,
    orderId: row.order_id || null,
    statut: row.statut,
    createdAt: row.created_at,
    tapeeAt: row.tapee_at || null,
  };
}

// Historique des envois (petit : quelques lignes par service). Sert à savoir si
// le boîtier a bien tapé la commande (« Envoyée en caisse ✓ »).
export function useCaisseSends() {
  const { rows } = useRealtimeTable({ table: "caisse_commandes", mapRow: mapSendRow, orderColumn: "created_at", orderAscending: true, eq: useRestaurantEq() });
  return rows;
}

// Dernier envoi d'une commande : "en_attente" | "prise" | "tapee" | "expiree" | "annulee" | null.
export function lastSendStatus(sends, orderId) {
  let last = null;
  for (const s of sends) if (s.orderId === orderId) last = s;
  return last ? last.statut : null;
}

// ----------------------------------------------------------------- actions --
const ERROR_MESSAGES = {
  desactive: "La caisse automatique n'est pas activée ici.",
  commande_introuvable: "Commande introuvable.",
  verrou: "Une autre commande est déjà en caisse. Appuie d'abord sur « Encaissée ».",
  aucun_boitier: "Aucun boîtier n'est enregistré pour ce restaurant.",
  pas_payee_en_ligne: "Cette commande n'a pas été payée en ligne.",
};

async function callRpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data || {};
}

// Retourne { ok: true } ou { ok: false, message }.
export async function sendOrderToRegister(orderId) {
  try {
    const res = await callRpc("caisse_envoyer", { p_order_id: orderId, p_force: false });
    if (res.ok) return { ok: true };
    if (res.erreur === "codes_manquants") {
      const list = (res.articles || []).join(", ");
      return { ok: false, message: `Pas de code caisse pour : ${list}. Rien n'a été envoyé.` };
    }
    return { ok: false, message: ERROR_MESSAGES[res.erreur] || "Envoi impossible." };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Envoi impossible (connexion ?). Réessaie." };
  }
}

// « Encaissée » : libère le verrou, puis passe la commande en « servie et
// payée » avec la fonction existante (stats et stock comme un encaissement
// classique).
export async function markRegisterCashed(order) {
  try {
    const res = await callRpc("caisse_encaissee", {});
    if (!res.ok) return { ok: false, message: ERROR_MESSAGES[res.erreur] || "Impossible de libérer la caisse." };
    await markOrderServed(order, { paid: true });
    return { ok: true };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Impossible de libérer la caisse (connexion ?)." };
  }
}

// « Remettre sur les écrans » : annule l'envoi, la commande réapparaît.
export async function cancelRegisterSend(orderId) {
  try {
    const res = await callRpc("caisse_annuler", { p_order_id: orderId });
    return res.ok ? { ok: true } : { ok: false, message: "Annulation impossible." };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Annulation impossible (connexion ?)." };
  }
}

// « Renvoyer en caisse » : même chemin que l'envoi (verrou inclus — la
// commande est déjà celle qui verrouille la caisse, donc elle passe).
export async function resendOrderToRegister(orderId) {
  return sendOrderToRegister(orderId);
}

// ------------------------------------------- commandes déjà réglées en ligne --
// Une commande payée en ligne (Stripe) n'est jamais envoyée en pleine
// affluence : « Réglée en ligne » la met de côté (elle quitte les écrans équipe) et
// elle attend sur l'écran « Réglées en ligne » jusqu'à la fin du service.
export function isDeferredOrder(order) {
  return Boolean(order.registerDeferredAt) && !order.sentToRegisterAt && order.status !== "servie";
}

export async function deferPaidOrder(orderId) {
  try {
    const res = await callRpc("caisse_mettre_de_cote", { p_order_id: orderId });
    return res.ok ? { ok: true } : { ok: false, message: ERROR_MESSAGES[res.erreur] || "Impossible de mettre la commande de côté." };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Impossible de mettre la commande de côté (connexion ?)." };
  }
}

export async function undeferPaidOrder(orderId) {
  try {
    const res = await callRpc("caisse_remettre_ecrans", { p_order_id: orderId });
    return res.ok ? { ok: true } : { ok: false, message: "Impossible de la remettre sur les écrans." };
  } catch (err) {
    console.error(err);
    return { ok: false, message: "Impossible de la remettre sur les écrans (connexion ?)." };
  }
}
