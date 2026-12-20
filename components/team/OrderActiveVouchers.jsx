"use client";

import { useMemo, useState } from "react";
import { eur } from "@/lib/menu";
import { markPromoCodeUsed, useOrderActiveVouchers } from "@/lib/data";

const REASON_LABEL = { palier_150: "Fidélité", anniversaire: "Anniversaire", manuel: "Geste commercial" };

function fmtDay(ts) {
  return new Date(ts).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
}

// Bons actifs du client de la commande (fidélité 5 €, anniversaire, geste
// commercial…) : même bandeau vert fluo que OrderVoucher, pour ne pas oublier
// de les déduire à l'encaissement. « Bon déduit » le passe 'utilise' (il
// disparaît ici et ne peut plus être redonné).
export default function OrderActiveVouchers({ order, readOnly = false }) {
  const [busyId, setBusyId] = useState(null);
  const orders = useMemo(() => (order && !order.isTest ? [order] : []), [order?.id, order?.isTest, order?.loyaltyCustomerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const vouchers = useOrderActiveVouchers(orders, null)[order?.id];
  if (!vouchers || vouchers.length === 0) return null;

  async function used(id) {
    setBusyId(id);
    try {
      await markPromoCodeUsed(id);
    } catch (e) {
      console.error(e);
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-2 mb-2">
      {vouchers.map((b) => (
        <div
          key={b.id}
          className="w-full rounded-lg px-3 py-2"
          style={{ background: "#12e08a", color: "#052a1a", border: "2px solid #0a9c61" }}
          role="note"
        >
          <div className="text-sm font-extrabold uppercase tracking-wide">
            🎁 Bon client −{eur(b.reduction)} · à déduire en caisse
          </div>
          <div className="text-xs font-bold">
            {REASON_LABEL[b.reason] || b.reason} · valable jusqu'au {fmtDay(b.expiresAt)}
            {b.note ? ` · ${b.note}` : ""}
          </div>
          {!readOnly && (
            <button
              onClick={() => used(b.id)}
              disabled={busyId === b.id}
              className="tap-scale mt-1 text-xs font-bold rounded-full px-3 py-1"
              style={{ background: "#052a1a", color: "#a8f0cf" }}
            >
              ✅ Bon déduit
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
