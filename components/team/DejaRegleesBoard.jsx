"use client";

import { useState } from "react";
import { useOrders } from "@/lib/data";
import { isOrderActiveToday, sortOrdersByTime } from "@/lib/business";
import { useCaisseHidEnabled, useRegleesEnLigneEnabled, useCaisseState, sendOrderToRegister, undeferPaidOrder, isDeferredOrder, markManualRegisterEntered } from "@/lib/caisse";
import { eur } from "@/lib/menu";
import GroupedItemList from "../GroupedItemList";

// Écran « Réglées en ligne » : commandes payées en ligne, mises de côté pendant le
// service avec « 💰 Réglée en ligne ». En fin de service, on les envoie à SumUp une
// par une (même verrou que d'habitude : « Encaissée » libère la caisse), pour
// que la comptabilité soit complète dans le logiciel de caisse.
export default function DejaRegleesBoard({ readOnly = false }) {
  const enabled = useRegleesEnLigneEnabled();
  if (!enabled) return null;
  return <Inner readOnly={readOnly} />;
}

function Inner({ readOnly }) {
  const box = useCaisseHidEnabled();
  // key : le nombre de hooks de Board dépend de `box`, on remonte le composant si ça change.
  return <Board key={box ? "box" : "manuel"} readOnly={readOnly} box={box} />;
}

// `box` : boîtier ESP32 actif (envoi automatique + verrou) ; sinon l'équipe
// tape la commande à la main dans SumUp puis valide ici.
function Board({ readOnly, box }) {
  const { orders } = useOrders();
  const lockedOrderId = box ? useCaisseState().lockedOrderId : null;
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null);
  const list = sortOrdersByTime(orders.filter((o) => isDeferredOrder(o) && isOrderActiveToday(o)));
  const total = list.reduce((s, o) => s + o.total, 0);
  const locked = box && Boolean(lockedOrderId);

  async function run(id, fn) {
    if (busyId) return;
    setBusyId(id);
    setMessage(null);
    const res = await fn();
    setBusyId(null);
    if (res && res.ok === false) setMessage(res.message);
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 py-4">
      <div className="rounded-xl border border-[#3a2b1f] bg-[#211712] px-5 py-4 mb-4 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Réglées en ligne ({list.length})</div>
          <div className="display-font text-2xl font-bold text-[#a8e8c8]">{eur(total)}</div>
        </div>
        {!readOnly && box && list.length > 0 && (
          <button
            disabled={locked || Boolean(busyId)}
            onClick={() => run(list[0].id, () => sendOrderToRegister(list[0].id))}
            className="tap-scale text-lg font-extrabold rounded-2xl px-6 py-4 border-4"
            style={locked ? { borderColor: "#3a2b1f", color: "#6b5846", background: "#1a120d" } : { borderColor: "#E8B23D", color: "#E8B23D", background: "#2c1c14" }}
            title={locked ? "Une commande est déjà en caisse : appuie d'abord sur « Encaissée »." : undefined}
          >
            € Envoyer la suivante sur SumUp
          </button>
        )}
      </div>
      <div className="text-xs text-[#a88f78] mb-4">
        {box
          ? "À faire en fin de service : envoie-les à SumUp une par une. Après chaque envoi, appuie sur « Encaissée » dans le bandeau en haut pour passer à la suivante."
          : "À faire en fin de service : saisis chaque commande dans SumUp à la main (elles sont déjà réglées en ligne), puis appuie sur « Saisie dans SumUp ✓ »."}
      </div>
      {message && <div className="mb-4 text-xs font-bold rounded-lg px-3 py-2" style={{ background: "#4a1c1c", color: "#ff9b9b" }}>{message}</div>}
      {list.length === 0 ? (
        <div className="text-[#a88f78] text-sm">Aucune commande réglée en ligne en attente.</div>
      ) : (
        <div className="flex flex-wrap gap-3">
          {list.map((o) => (
            <div key={o.id} className="w-72 shrink-0 rounded-xl border border-[#3a2b1f] bg-[#211712] p-4">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                {o.takeawayNumber != null && (
                  <span className="text-xs font-bold rounded-full px-3 py-1" style={{ background: "#C0392B", color: "#fff5ea" }}>N°{o.takeawayNumber}</span>
                )}
                <span className="text-xs font-bold rounded-full px-3 py-1" style={{ background: "#204a3a", color: "#a8e8c8" }}>💰 Payée en ligne</span>
                {o.isTest && <span className="text-xs font-bold rounded-full px-3 py-1" style={{ background: "#4a3a10", color: "#f0c860" }}>🧪 TEST</span>}
              </div>
              <div className="display-font text-lg font-bold mb-2">{o.name}</div>
              <GroupedItemList items={o.items} className="mb-3" />
              <div className="display-font font-bold text-[#E8B23D] text-lg mb-2">{eur(o.total)}</div>
              {!readOnly && (
                <div className="flex flex-col gap-2">
                  {box ? (
                    <button
                      disabled={locked || busyId === o.id}
                      onClick={() => run(o.id, () => sendOrderToRegister(o.id))}
                      className="tap-scale w-full text-base font-extrabold rounded-2xl px-4 py-3 border-4"
                      style={locked ? { borderColor: "#3a2b1f", color: "#6b5846", background: "#1a120d" } : { borderColor: "#E8B23D", color: "#E8B23D", background: "#2c1c14" }}
                    >
                      {busyId === o.id ? "…" : "€ Envoyer sur SumUp"}
                    </button>
                  ) : (
                    <button
                      disabled={busyId === o.id}
                      onClick={() => {
                        if (window.confirm(`Commande « ${o.name} » saisie dans SumUp ?`)) run(o.id, () => markManualRegisterEntered(o));
                      }}
                      className="tap-scale w-full text-base font-extrabold rounded-2xl px-4 py-3 border-4"
                      style={{ borderColor: "#a8e8c8", color: "#a8e8c8", background: "#204a3a" }}
                    >
                      {busyId === o.id ? "…" : "Saisie dans SumUp ✓"}
                    </button>
                  )}
                  <button
                    disabled={busyId === o.id}
                    onClick={() => run(o.id, () => undeferPaidOrder(o.id))}
                    className="tap-scale w-full text-xs font-bold rounded-full px-3 py-2 border-2 border-[#3a2b1f]"
                  >
                    ↩️ Remettre sur les écrans
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
