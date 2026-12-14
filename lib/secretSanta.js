import { supabase } from "./supabaseClient";

export { wheelTargetRotation } from "./secretSantaWheel.js";

// Secret Santa — voir supabase/migrations_manual/secret_santa.sql.
// Le tirage est fait côté serveur (aucun doublon, jamais soi-même, même
// résultat si on retourne la roue) : ce fichier ne fait que l'appeler.

export const SECRET_SANTA_BUDGET = "10 à 20 €";

// Liste des participants + a-t-il déjà tiré ?
export async function fetchSecretSantaStatus() {
  const { data, error } = await supabase.rpc("secret_santa_status");
  if (error) throw error;
  return (data || []).map((r) => ({
    id: r.id,
    name: r.name,
    drawsAllowed: r.draws_allowed,
    drawnCount: r.drawn_count,
    // A fait tous ses tirages (la plupart des gens en ont 1).
    hasDrawn: r.drawn_count >= r.draws_allowed,
  }));
}

// Renvoie { id, name } : la personne du tirage n°`slot` de `giverId` (même
// résultat s'il est redemandé).
export async function drawSecretSanta(giverId, slot = 1) {
  const { data, error } = await supabase.rpc("secret_santa_draw", { p_giver: giverId, p_slot: slot });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("Tirage vide");
  return { id: row.id, name: row.name };
}

export async function addSecretSantaParticipant(name) {
  const { error } = await supabase.rpc("secret_santa_add_participant", { p_name: name });
  if (error) throw error;
}

export async function removeSecretSantaParticipant(id) {
  const { error } = await supabase.rpc("secret_santa_remove_participant", { p_id: id });
  if (error) throw error;
}

export async function resetSecretSanta() {
  const { error } = await supabase.rpc("secret_santa_reset");
  if (error) throw error;
}
