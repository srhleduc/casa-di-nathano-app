"use client";

import { useMemo, useRef, useSyncExternalStore } from "react";
import { supabase } from "./supabaseClient";
import { createTableStore, EMPTY_SNAPSHOT } from "./realtimeStore";

// Hook générique : charge une table Postgres et reste à jour en direct via
// Supabase Realtime (insert/update/delete), sans rafraîchissement manuel.
//
// Tous les composants qui lisent la même table (même tri, même filtre) PARTAGENT
// une seule lecture, un seul canal temps réel et un seul sondage — voir
// lib/realtimeStore.js. Chaque composant garde sa propre fonction `mapRow` :
// le cache contient les lignes brutes, converties ici.
//
// Sur tout changement on recharge la table entière plutôt que de fusionner la
// ligne modifiée : ces tables restent petites (le volume d'un service de
// pizzeria), donc la fiabilité d'une seule source de vérité l'emporte sur le
// gain d'un merge incrémental.

const stores = new Map();
let channelCounter = 0;

// Quand le compte connecté change (déconnexion, autre gérant), le cache est
// vidé : les données d'un compte ne doivent jamais s'afficher pour un autre.
if (typeof window !== "undefined") {
  let currentUserId;
  supabase.auth.onAuthStateChange((_event, session) => {
    const id = session?.user?.id ?? null;
    if (currentUserId !== undefined && id !== currentUserId) stores.forEach((s) => s.reset());
    currentUserId = id;
  });
}

function getStore({ table, orderColumn, orderAscending, eqColumn, eqValue }) {
  const key = JSON.stringify([table, orderColumn ?? null, orderAscending, eqColumn ?? null, eqValue ?? null]);
  let store = stores.get(key);
  if (!store) {
    const channelName = `realtime:${table}:${++channelCounter}`;
    store = createTableStore({
      async fetchRows() {
        let query = supabase.from(table).select("*");
        if (eqColumn) query = query.eq(eqColumn, eqValue);
        if (orderColumn) query = query.order(orderColumn, { ascending: orderAscending });
        const { data, error } = await query;
        return !error && data ? data : null;
      },
      openChannel(onChange) {
        const channel = supabase
          .channel(channelName)
          .on("postgres_changes", { event: "*", schema: "public", table }, onChange)
          .subscribe();
        return () => supabase.removeChannel(channel);
      },
    });
    stores.set(key, store);
  }
  return store;
}

export function useRealtimeTable({ table, mapRow, orderColumn, orderAscending = true, eq }) {
  const store = getStore({ table, orderColumn, orderAscending, eqColumn: eq?.column, eqValue: eq?.value });
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY_SNAPSHOT);
  const mapRowRef = useRef(mapRow);
  mapRowRef.current = mapRow;
  // Reconverti seulement quand les données ont réellement changé : les écrans
  // reçoivent le même tableau tant que rien ne bouge.
  const rows = useMemo(() => snap.rows.map((r) => mapRowRef.current(r)), [snap.rows]);
  return { rows, loading: snap.loading, reload: store.reload };
}
