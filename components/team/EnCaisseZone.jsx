"use client";

import { useState } from "react";
import { useOrders } from "@/lib/data";
import {
  useCaisseHidEnabled, useCaisseState, useCaisseSends, lastSendStatus,
  markRegisterCashed, cancelRegisterSend, resendOrderToRegister,
} from "@/lib/caisse";
import { eur } from "@/lib/menu";

// Bandeau « En caisse » en haut des écrans équipe : la commande envoyée à la
// caisse SumUp, jusqu'à ce que l'équipe appuie sur « Encaissée ». Ne rend rien
// si la caisse automatique n'est pas activée pour ce restaurant.
export default function EnCaisseZone() {
  const enabled = useCaisseHidEnabled();
  if (!enabled) return null;
  return <EnCaisseZoneInner />;
}

function EnCaisseZoneInner() {
  const { lockedOrderId } = useCaisseState();
  const { orders } = useOrders();
  const sends = useCaisseSends();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const order = lockedOrderId ? orders.find((o) => o.id === lockedOrderId) : null;
  if (!lockedOrderId) return null;

  if (!order) {
    // Verrou posé sur une commande qui n'existe plus (supprimée) : on offre de libérer.
    return (
      <div className="mx-6 mt-4 rounded-xl border-2 p-4 flex items-center justify-between gap-3" style={{ borderColor: "#E8B23D", background: "#2c1c14" }}>
        <span className="font-bold text-sm">€ Une commande est bloquée en caisse (introuvable).</span>
        <button
          onClick={async () => {
            await cancelRegisterSend(lockedOrderId);
          }}
          className="tap-scale rounded-xl px-4 py-2 font-bold text-sm"
          style={{ background: "#3a2b1f", color: "#fff5ea" }}
        >
          Libérer la caisse
        </button>
      </div>
    );
  }

  const status = lastSendStatus(sends, order.id);
  const statusLabel =
    status === "tapee"
      ? { text: "✓ Envoyée sur SumUp", color: "#a8e8c8" }
      : status === "expiree"
        ? { text: "⚠️ Le boîtier n'a pas répondu — renvoie la commande", color: "#ff9b9b" }
        : { text: "⏳ Envoi en cours…", color: "#E8B23D" };
  const count = order.registerSendCount || 1;

  async function run(fn, confirmText) {
    if (busy) return;
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    const res = await fn();
    setBusy(false);
    if (res && res.ok === false) setMessage(res.message);
  }

  return (
    <div className="mx-6 mt-4 rounded-xl border-2 p-4" style={{ borderColor: "#E8B23D", background: "#2c1c14" }}>
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div>
          <div className="text-xs font-bold text-[#E8B23D] mb-1">€ EN CAISSE</div>
          <div className="display-font text-xl font-bold">{order.name}</div>
          <div className="text-sm text-[#c9b8a4]">
            {order.items.map((it) => `${it.qty}× ${it.name}`).join(" · ")}
          </div>
        </div>
        <div className="text-right">
          <div className="display-font font-bold text-[#E8B23D]">{eur(order.total)}</div>
          <div className="text-xs font-bold mt-1" style={{ color: statusLabel.color }}>{statusLabel.text}</div>
          {count > 1 && <div className="text-xs font-bold mt-1" style={{ color: "#ff9b9b" }}>envoyée {count} fois</div>}
        </div>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button
          disabled={busy}
          onClick={() => run(() => markRegisterCashed(order))}
          className="tap-scale rounded-xl px-5 py-3 font-bold"
          style={{ background: "#204a3a", color: "#a8e8c8" }}
        >
          ✅ Encaissée
        </button>
        <button
          disabled={busy}
          onClick={() =>
            run(
              () => resendOrderToRegister(order.id),
              "Renvoyer cette commande sur SumUp ? Les articles seront ajoutés une deuxième fois dans SumUp : pense à supprimer les lignes en trop à la main avant."
            )
          }
          className="tap-scale rounded-xl px-5 py-3 font-bold border-2"
          style={{ borderColor: "#E8B23D", color: "#E8B23D" }}
        >
          🔁 Renvoyer sur SumUp
        </button>
        <button
          disabled={busy}
          onClick={() => run(() => cancelRegisterSend(order.id), "Remettre cette commande sur les écrans équipe ? (Elle ne sera plus en caisse.)")}
          className="tap-scale rounded-xl px-5 py-3 font-bold border-2"
          style={{ borderColor: "#3a2b1f", color: "#c9b8a4" }}
        >
          ↩️ Remettre sur les écrans
        </button>
      </div>
      {message && <div className="mt-3 text-xs font-bold rounded-lg px-3 py-2" style={{ background: "#4a1c1c", color: "#ff9b9b" }}>{message}</div>}
    </div>
  );
}
