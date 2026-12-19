"use client";

// Page de retour après le paiement Stripe. La commande est créée par le webhook
// (quelques secondes) : on interroge l'état de la réservation jusqu'à
// confirmation, échec ou remboursement automatique.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { describePreorder } from "@/lib/business";

const POLL_MS = 2000;
const MAX_POLLS = 45; // ~90 s

function Inner() {
  const params = useSearchParams();
  const hold = params.get("hold") || "";
  const [state, setState] = useState({ status: "pending" });
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!hold) return;
    let stopped = false;
    let polls = 0;
    async function tick() {
      if (stopped) return;
      try {
        const res = await fetch(`/api/paiement/statut?hold=${encodeURIComponent(hold)}`, { cache: "no-store" });
        const json = await res.json();
        if (res.ok) {
          setState(json);
          if (json.status === "paid" || json.status === "refunded" || json.status === "failed") return;
        }
      } catch {
        /* on réessaie */
      }
      polls += 1;
      if (polls >= MAX_POLLS) {
        setTimedOut(true);
        return;
      }
      setTimeout(tick, POLL_MS);
    }
    tick();
    return () => {
      stopped = true;
    };
  }, [hold]);

  const box = "min-h-screen flex flex-col items-center justify-center px-8 text-center";
  const style = { background: "#1a120d", color: "#f5ebdd" };

  if (!hold) {
    return (
      <div className={box} style={style}>
        <p>Lien de paiement invalide.</p>
        <a href="/commande" className="mt-6 underline">Retour à la commande</a>
      </div>
    );
  }

  if (state.status === "paid") {
    return (
      <div className={box} style={style}>
        <div className="text-6xl mb-4">✅</div>
        <h1 className="text-3xl font-bold">{state.preorder ? "Paiement reçu, précommande enregistrée !" : "Paiement reçu, commande envoyée !"}</h1>
        {state.preorder && (
          <div className="mt-6 rounded-3xl border-2 px-8 py-5" style={{ borderColor: "#C0392B", background: "#2c1c14" }}>
            <div className="text-xs font-bold uppercase tracking-wide text-[#a88f78] mb-1">Retrait</div>
            <div className="text-3xl font-extrabold capitalize" style={{ color: "#d9a94c" }}>{describePreorder(state.preorder)}</div>
          </div>
        )}
        {!state.preorder && state.takeawayNumber != null && (
          <div className="mt-6 text-7xl font-extrabold" style={{ color: "#d9a94c" }}>N°{state.takeawayNumber}</div>
        )}
        <p className="mt-4 text-[#c9b8a4]">
          {state.isDelivery
            ? "Votre commande va être préparée puis livrée."
            : state.preorder
              ? "Présentez-vous à l'heure choisie en donnant votre nom ou votre numéro de téléphone : votre commande est déjà réglée."
              : "Présentez ce numéro au retrait : votre commande est déjà réglée."}
        </p>
        {state.trackingUrl && (
          <a href={state.trackingUrl} className="mt-6 inline-block rounded-full px-6 py-3 font-bold" style={{ background: "#C0392B", color: "#fff" }}>
            Suivre ma commande
          </a>
        )}
      </div>
    );
  }

  if (state.status === "refunded" || state.status === "failed") {
    return (
      <div className={box} style={style}>
        <div className="text-6xl mb-4">😕</div>
        <h1 className="text-2xl font-bold">Commande non enregistrée</h1>
        <p className="mt-4 text-[#c9b8a4]">
          Le créneau a été pris pendant le paiement. Vous êtes remboursé automatiquement (quelques jours selon votre banque). Vous pouvez recommander sur un autre horaire.
        </p>
        <a href="/commande" className="mt-6 inline-block rounded-full px-6 py-3 font-bold" style={{ background: "#C0392B", color: "#fff" }}>
          Recommander
        </a>
      </div>
    );
  }

  return (
    <div className={box} style={style}>
      <div className="text-5xl mb-4">⏳</div>
      <h1 className="text-2xl font-bold">Confirmation du paiement…</h1>
      <p className="mt-3 text-[#c9b8a4]">
        {timedOut
          ? "Cela prend plus de temps que prévu. Ne payez pas une 2e fois : si votre carte a été débitée, votre commande sera confirmée sous peu. En cas de doute, appelez le restaurant."
          : "Quelques secondes, ne fermez pas cette page."}
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
