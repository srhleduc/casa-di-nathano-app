"use client";

import { useState } from "react";
import { useCaisseHidEnabled, useCaisseState, sendOrderToRegister } from "@/lib/caisse";
import { isOrderPaid } from "@/lib/business";

// Bouton « € » sur une commande : l'envoie à la caisse SumUp via le boîtier.
// N'apparaît que si la caisse automatique est activée pour ce restaurant ;
// sinon le composant ne rend rien (et ne s'abonne à rien).
export default function RegisterSendButton({ order }) {
  const enabled = useCaisseHidEnabled();
  if (!enabled) return null;
  // Commandes déjà réglées : écran dédié prévu plus tard (jamais d'envoi ici,
  // pour ne pas risquer un double encaissement).
  if (isOrderPaid(order)) return null;
  return <RegisterSendButtonInner order={order} />;
}

function RegisterSendButtonInner({ order }) {
  const { lockedOrderId } = useCaisseState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const locked = Boolean(lockedOrderId) && lockedOrderId !== order.id;

  async function send() {
    if (busy || locked) return;
    setBusy(true);
    setError(null);
    const res = await sendOrderToRegister(order.id);
    setBusy(false);
    if (!res.ok) setError(res.message);
  }

  return (
    <>
      <button
        onClick={send}
        disabled={busy || locked}
        title={locked ? "Une commande est déjà en caisse : appuie d'abord sur « Encaissée »." : "Envoyer sur SumUp"}
        className="tap-scale basis-full w-full text-lg font-extrabold rounded-2xl px-4 py-4 my-1 border-4 whitespace-nowrap"
        style={
          locked
            ? { borderColor: "#3a2b1f", color: "#6b5846", background: "#1a120d", cursor: "not-allowed" }
            : { borderColor: "#E8B23D", color: "#E8B23D", background: "#2c1c14" }
        }
      >
        {busy ? "…" : "€ Envoyer sur SumUp"}
      </button>
      {error && (
        <div className="basis-full text-xs font-bold rounded-lg px-3 py-2" style={{ background: "#4a1c1c", color: "#ff9b9b" }} onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </>
  );
}
