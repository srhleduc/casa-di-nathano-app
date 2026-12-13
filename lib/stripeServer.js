// Client Stripe côté serveur uniquement. Les clés viennent des variables
// d'environnement (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) : jamais dans le code.
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";

let cached = null;

export function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!cached) cached = new Stripe(key);
  return cached;
}

// Le paiement en ligne n'est proposé que si Stripe est configuré.
export function stripeEnabled() {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

// Client Supabase service_role : réservé aux routes serveur (hold, webhook).
export function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) return null;
  return createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const HOLD_MINUTES = 5;

// Euros -> centimes, sans erreur d'arrondi flottant.
export function toCents(euros) {
  return Math.round(Number(euros) * 100);
}
