"use client";

// Espace Direction → interrupteurs du paiement en ligne (Stripe) : un interrupteur
// GÉNÉRAL (coupe tout, les deux établissements) et un interrupteur PAR
// établissement. Le client ne voit « payer en ligne » que si les deux sont activés.
// Effet immédiat, sans redéploiement (voir supabase/migrations_manual/online_payment_settings.sql).

import { useEffect, useState } from "react";
import { useRestaurantsList } from "@/lib/restaurant";
import { fetchOnlinePaymentSettings, saveOnlinePaymentSetting } from "@/lib/data";

function Toggle({ on, disabled, onClick, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="tap-scale shrink-0 rounded-full relative"
      style={{ width: 64, height: 36, background: on ? "#2e8b57" : "#3a2b1f", opacity: disabled ? 0.5 : 1, transition: "background .15s" }}
    >
      <span
        className="absolute rounded-full"
        style={{ top: 4, left: on ? 32 : 4, width: 28, height: 28, background: "#fff5ea", transition: "left .15s" }}
      />
    </button>
  );
}

export default function OnlinePaymentAdmin() {
  const restaurants = useRestaurantsList();
  const [settings, setSettings] = useState(null); // { global: bool, [restaurantId]: bool }
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetchOnlinePaymentSettings()
      .then((s) => !cancelled && setSettings(s))
      .catch(() => !cancelled && setError("Impossible de charger les réglages (la migration online_payment_settings.sql est-elle jouée ?)."));
    return () => {
      cancelled = true;
    };
  }, []);

  async function change(scope, enabled) {
    setBusy(scope);
    setError(null);
    try {
      await saveOnlinePaymentSetting(scope, enabled);
      setSettings((prev) => ({ ...(prev || {}), [scope]: enabled }));
    } catch (err) {
      setError(err?.message || "Enregistrement impossible.");
    } finally {
      setBusy(null);
    }
  }

  const globalOn = settings?.global === true;

  return (
    <div className="px-4 pb-10 max-w-2xl">
      <h2 className="text-xl font-bold mb-1">Paiement en ligne</h2>
      <p className="text-sm text-[#a88f78] mb-5">
        Le client ne voit « payer en ligne » que si l'interrupteur général <strong>et</strong> celui de son établissement sont activés. Effet immédiat.
      </p>

      {error && <p className="mb-4 text-sm" style={{ color: "#e88a8a" }}>{error}</p>}
      {!settings && !error && <p className="text-sm text-[#8a7561]">Chargement…</p>}

      {settings && (
        <>
          <div className="rounded-2xl p-4 mb-5 flex items-center justify-between gap-4" style={{ background: "#211712", border: `2px solid ${globalOn ? "#2e8b57" : "#3a2b1f"}` }}>
            <div>
              <div className="font-bold">Général — les deux établissements</div>
              <div className="text-sm text-[#a88f78]">{globalOn ? "Activé : chaque établissement ci-dessous décide." : "Désactivé : aucun paiement en ligne nulle part."}</div>
            </div>
            <Toggle on={globalOn} disabled={busy === "global"} label="Paiement en ligne — général" onClick={() => change("global", !globalOn)} />
          </div>

          <div className="space-y-3">
            {restaurants.map((r) => {
              const on = settings[r.id] === true;
              return (
                <div key={r.id} className="rounded-2xl p-4 flex items-center justify-between gap-4" style={{ background: "#211712", border: "2px solid #3a2b1f", opacity: globalOn ? 1 : 0.6 }}>
                  <div>
                    <div className="font-bold">{r.name}{r.city ? ` — ${r.city}` : ""}</div>
                    <div className="text-sm text-[#a88f78]">
                      {!globalOn ? "Coupé par l'interrupteur général." : on ? "Paiement en ligne proposé aux clients." : "Paiement sur place uniquement."}
                    </div>
                  </div>
                  <Toggle on={on} disabled={busy === r.id} label={`Paiement en ligne — ${r.name}`} onClick={() => change(r.id, !on)} />
                </div>
              );
            })}
          </div>

          <p className="mt-5 text-xs text-[#8a7561]">
            Couper le paiement en ligne n'annule pas les paiements déjà en cours : une commande payée à l'instant sera bien enregistrée.
          </p>
        </>
      )}
    </div>
  );
}
